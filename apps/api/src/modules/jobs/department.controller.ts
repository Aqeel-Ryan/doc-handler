import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { visibleDepartments } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { queries, type Deps } from '@marsa/module-consistency';
import { lookupTariffLine, runCustomsChecks, type TariffLookupResult } from '@marsa/module-requirements';
import {
  customsEvalContext, raiseCustomsTasks, customsTick, dutyEstimate, flagHs, lateAmendmentView, setCutoffs, followUp, getDeclaration, getJob, jobMessages, OPS_AUTOMATION, OPS_KINDS, operationsTick, recordDutyPaid, setDutyPaidAt, recordInspection, recordReleased, recordSubmitted,
  declarationPack, DECLARATION_KINDS, NO_RULE, REGIMES, rulesFor, sanctions, setDeclarationKind, setRegime,
  setHsCode, tariffInfoOf, worksheetText, WorkflowError, jobFileMismatches, loadPortIndex, type FileSignalsLike, type JobDetail,
} from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { sendingInfo } from './mailbox-info.ts';
import { jobMessageView } from './message-view.ts';
import { InModule } from '../../common/module.guard.ts';

const Hs = z.object({
  code: z.string().trim().min(1).max(30),
  cargo_value: z.number().positive().max(1e12).nullable().optional(),
  cargo_currency: z.string().trim().length(3).nullable().optional(),
}).strict();
const Flag = z.object({ note: z.string().trim().min(1).max(500) }).strict();
const Cutoffs = z.object({ si: z.string().max(20).nullable().optional(), vgm: z.string().max(20).nullable().optional(), cargo: z.string().max(20).nullable().optional() }).strict();
const Regime = z.object({ regime: z.enum(REGIMES).nullable(), bonded_warehouse: z.string().trim().max(200).nullable().optional(), bonded_until: z.string().max(10).nullable().optional(), through_country: z.boolean().optional() }).strict();
const Kind = z.object({ kind: z.enum(DECLARATION_KINDS) }).strict();
const Filed = z.object({ declaration_no: z.string().trim().min(1).max(60), acknowledge_missing: z.boolean().optional() }).strict();
const Inspection = z.object({ note: z.string().trim().min(1).max(1000) }).strict();
const Duty = z.object({ amount: z.number().min(0).max(1e12), currency: z.string().trim().length(3), receipt_ref: z.string().trim().max(80).nullable().optional(), vat_amount: z.number().min(0).max(1e12).nullable().optional() }).strict();

/** The tariff is a data file that may not be installed on every server; its absence is an answer, not a crash. */
export function safeLookup(code: string): TariffLookupResult | { status: 'unavailable'; message: string } {
  try {
    return lookupTariffLine(code);
  } catch {
    return { status: 'unavailable', message: 'The tariff database is not installed on this server.' };
  }
}

const lookupLine = (r: ReturnType<typeof safeLookup>): string | null =>
  r.status === 'found'
    ? `${r.description_en ?? 'tariff line'}, duty ${r.duty_printed ?? 'not printed'}${r.is_prohibited ? ', PROHIBITED' : ''}${r.is_special_goods ? ', special goods' : ''}`
    : r.status === 'not_found' ? 'not found in this tariff edition, check the code' : null;

/**
 * What the departments do with a job beyond Sales:
 *   - the shipment file (documents, validation, follow-up): Operations owns it, Customs works on it too, Sales sees only whether the customer relationship is at risk;
 *   - the HS code and duty: Customs owns it; Sales may enter a provisional code; Operations flags a doubtful description; Accounts reads the duty.
 * Everything is the existing consistency engine and tariff lookup, placed in the department that owns it.
 */
@InModule('ops_docs')
@Controller()
export class DepartmentController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async signalsOf(req: AuthedRequest, shipmentId: string | null): Promise<FileSignalsLike | null> {
    if (!shipmentId) return null;
    // The file is read tenant-wide: who may see this view was decided from the person's departments, not the shipment scope.
    return withoutViewer(() => queries.fileSignals(this.deps.db, req.tenantId, shipmentId, this.deps.rules));
  }

  @Need('job.view')
  @Get('jobs/:id/file')
  async file(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const seen = visibleDepartments({ role: actor.role, functions: actor.functions });
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    const full = seen.includes('documentation') || seen.includes('operations') || seen.includes('customs');
    if (!full && !seen.includes('sales')) throw new NotFoundException('Not found.'); // Transport and Accounts work from their own jobs
    const signals = await this.signalsOf(req, job.shipment_id);
    const f = await withTenant(this.deps.db, req.tenantId, (tx) => followUp(tx, job, signals, this.deps.now()));
    if (!full) {
      // Sales: is the customer at risk? Counts and reasons only: no document names, no problem text.
      return { level: 'summary' as const, shipment_id: null, has_file: !!job.shipment_id, at_risk: f.at_risk, risk_reasons: f.risk_reasons, chases: f.chases,
        missing: signals?.missing.length ?? 0, open_problems: signals?.problems.length ?? 0, received: signals?.received ?? 0, total: signals?.total ?? 0 };
    }
    const messages = (await withTenant(this.deps.db, req.tenantId, (tx) => jobMessages(tx, id))).filter((m) => (OPS_KINDS as readonly string[]).includes(m.kind));
    const sending = await sendingInfo(this.deps.db, req.tenantId, actor.userId);
    // The documents against the job itself (the engine only compares documents with each other).
    const mismatches = jobFileMismatches(job, signals, await withTenant(this.deps.db, req.tenantId, (tx) => loadPortIndex(tx)));
    return { level: 'full' as const, mismatches, shipment_id: job.shipment_id, can_work: job.access === 'work' && (job.current_department === 'documentation' || job.current_department === 'operations'), ...f, signals, messages: messages.map(jobMessageView), ...sending };
  }

  /** "Check now": the same look the timer takes, on this job, when a person asks. */
  @Need('job.work')
  @Post('jobs/:id/file/check')
  @HttpCode(200)
  async check(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    try {
      const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
      if (!job) throw new NotFoundException('Not found.');
      if (job.access !== 'work') throw new WorkflowError('forbidden', 'This job is not in your department.');
      if ((job.current_department !== 'documentation' && job.current_department !== 'operations') || !job.shipment_id) throw new WorkflowError('conflict', 'The file is checked while the job is in Documentation or Operations.');
      const signals = await this.signalsOf(req, job.shipment_id);
      if (!signals) throw new NotFoundException('Not found.');
      const did = await withTenant(this.deps.db, req.tenantId, (tx) => operationsTick(tx, id, signals, this.deps.now()));
      return { did, by: OPS_AUTOMATION.label };
    } catch (e) {
      workflowHttpError(e);
    }
  }

  // ── a change the customer asks for after the job has left Sales ──

  /** What the change touches at this point (level, documents, cut-offs) and the drafted message to the carrier. Null when there is nothing proposed. */
  @Need('job.view')
  @Get('jobs/:id/late-amendment')
  async lateAmendment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    try {
      const v = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => lateAmendmentView(tx, actor, id, this.deps.now())));
      if (!v) return { proposal: null };
      const messages = (await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => jobMessages(tx, id)))).filter((m) => m.kind === 'amendment_request');
      const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
      return { proposal: v, messages: messages.map(jobMessageView), can_work: job?.access === 'work' && job.status === 'open', ...(await sendingInfo(this.deps.db, req.tenantId, actor.userId)) };
    } catch (e) {
      workflowHttpError(e);
    }
  }

  /** The carrier's cut-offs, when the booking confirmation was not read: local times at the port of loading. */
  @Need('job.work')
  @Post('jobs/:id/cutoffs')
  @HttpCode(200)
  async cutoffs(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Cutoffs, body, messagesOnly);
    try {
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => setCutoffs(tx, actor, id, b)));
      return { ok: true };
    } catch (e) {
      workflowHttpError(e);
    }
  }

  // ── HS code and duty ──

  private async customsView(req: AuthedRequest, job: JobDetail) {
    const lookup = job.hs_code ? safeLookup(job.hs_code) : null;
    const estimate = lookup?.status === 'found' ? dutyEstimate({ dutyPercent: lookup.duty_percent, cargoValue: job.cargo_value, currency: job.cargo_currency, prohibited: lookup.is_prohibited }) : null;
    const work = job.access === 'work';
    const extra = await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`SELECT customs_regime, bonded_warehouse, to_char(bonded_until, 'YYYY-MM-DD') AS bonded_until, direction, duty_paid_at, (SELECT s.transit_through_country FROM shipment s WHERE s.id = job.shipment_id) AS through_country FROM job WHERE id = $1`, [job.id])).then((r) => r.rows[0] ?? {});
    const rules = await withTenant(this.deps.db, req.tenantId, (tx) => rulesFor(tx, { hs: job.hs_code, direction: extra.direction ?? null, regime: extra.customs_regime ?? 'clearance' }));
    return {
      hs_code: job.hs_code, hs_status: job.hs_status, hs_set_by: job.hs_set_by, hs_flag: job.hs_flag, cargo_value: job.cargo_value, cargo_currency: job.cargo_currency,
      lookup, estimate, commodity: job.commodity,
      // Tariff, duty and required documents come only from the company's tariff database and uploaded rules. Where there is nothing, the words are NO_RULE: never a guess.
      duty_message: lookup?.status === 'found' ? null : NO_RULE, rules,
      // The cargo passes THROUGH this country (a hub here), separate from an import into it. MARSA applies no rule for it: rules come only from the company's own upload.
      through_country: !!extra.through_country,
      duty_paid_at: extra.duty_paid_at ?? null,
      regime: extra.customs_regime ?? null, bonded_warehouse: extra.bonded_warehouse ?? null, bonded_until: extra.bonded_until ?? null,
      can_set: work && job.status === 'open' ? (job.current_department === 'customs' ? 'confirmed' : job.current_department === 'sales' && job.hs_status !== 'confirmed' ? 'provisional' : null) : null,
      can_flag: work && job.status === 'open' && (job.current_department === 'documentation' || job.current_department === 'operations'),
      can_regime: work && job.status === 'open' && job.current_department === 'customs',
    };
  }

  @InModule('customs')
  @Need('job.view')
  @Get('jobs/:id/customs')
  async customs(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    return this.customsView(req, job);
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/hs-code')
  @HttpCode(200)
  async hs(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Hs, body, messagesOnly);
    // Sales may enter a provisional code; confirming it in Customs is the declarant's alone (the Owner too, unless they hold the declarant role).
    const where = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (where?.current_department === 'customs') await requireCan(this.deps, req, 'declaration.file');
    const look = safeLookup(b.code.replace(/[\s.-]/g, ''));
    await withTenant(this.deps.db, req.tenantId, (tx) => setHsCode(tx, actor, id, { code: b.code, cargoValue: b.cargo_value, cargoCurrency: b.cargo_currency }, lookupLine(look))).catch(workflowHttpError);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    return this.customsView(req, job!);
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/hs-flag')
  @HttpCode(200)
  async flag(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Flag, body, messagesOnly);
    await withTenant(this.deps.db, req.tenantId, (tx) => flagHs(tx, actor, id, b.note)).catch(workflowHttpError);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    return this.customsView(req, job!);
  }

  // ── the customs declaration worksheet (Customs prepares and records; MARSA files nothing) ──

  /** After a step that changes the result, the checks are worked out again (the paid duty against the estimate, the release document). */
  private async recheck(tx: Parameters<Parameters<typeof withTenant>[2]>[0], id: string) {
    const out = await runCustomsChecks(tx, id, await customsEvalContext(tx, id), (await getDeclaration(tx, id))?.data);
    await raiseCustomsTasks(tx, id, out.tasks);
  }

  private async declarationView(req: AuthedRequest, id: string) {
    const actor = workflowActor(req);
    const seen = visibleDepartments({ role: actor.role, functions: actor.functions });
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job || !(seen.includes('customs') || seen.includes('documentation') || seen.includes('operations'))) throw new NotFoundException('Not found.');
    const declaration = await withTenant(this.deps.db, req.tenantId, (tx) => getDeclaration(tx, id));
    return { job, declaration, worksheet: declaration ? worksheetText(job.reference, declaration.data) : null, can_work: job.access === 'work' && job.current_department === 'customs' && job.status === 'open', stage: job.stage };
  }

  @InModule('customs')
  @Need('job.view')
  @Get('jobs/:id/declaration')
  async declaration(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const { job: _job, ...v } = await this.declarationView(req, id);
    return v;
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/declaration/check')
  @HttpCode(200)
  async declarationCheck(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      const v = await this.declarationView(req, id);
      if (!v.can_work) throw new WorkflowError('forbidden', 'This job is not in Customs.');
      if (!v.job.shipment_id) throw new WorkflowError('conflict', 'There is no shipment file for this job.');
      const signals = await this.signalsOf(req, v.job.shipment_id);
      if (!signals) throw new NotFoundException('Not found.');
      const tariff = v.job.hs_code ? tariffInfoOf(safeLookup(v.job.hs_code)) : null;
      return { did: await withTenant(this.deps.db, req.tenantId, (tx) => customsTick(tx, id, signals, tariff, this.deps.now())) };
    } catch (e) {
      workflowHttpError(e);
    }
  }

  private async step<T>(req: AuthedRequest, id: string, fn: (tx: Parameters<Parameters<typeof withTenant<T>>[2]>[0], actor: ReturnType<typeof workflowActor>) => Promise<T>) {
    const actor = workflowActor(req);
    try {
      await withTenant(this.deps.db, req.tenantId, (tx) => fn(tx, actor));
    } catch (e) {
      workflowHttpError(e);
    }
    const { job: _job, ...v } = await this.declarationView(req, id);
    return v;
  }

  @InModule('customs')
  @Need('declaration.file')
  @Post('jobs/:id/declaration/filed')
  @HttpCode(200)
  filed(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Filed, body, messagesOnly);
    return this.step(req, id, (tx, actor) => recordSubmitted(tx, actor, id, { declarationNo: b.declaration_no, acknowledgeMissing: b.acknowledge_missing }));
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/declaration/inspection')
  @HttpCode(200)
  inspection(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Inspection, body, messagesOnly);
    return this.step(req, id, (tx, actor) => recordInspection(tx, actor, id, b.note));
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/declaration/duty-paid')
  @HttpCode(200)
  dutyPaid(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Duty, body, messagesOnly);
    return this.step(req, id, async (tx, actor) => { await recordDutyPaid(tx, actor, id, { amount: b.amount, currency: b.currency, receiptRef: b.receipt_ref, vatAmount: b.vat_amount }); await this.recheck(tx, id); });
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/declaration/released')
  @HttpCode(200)
  released(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.step(req, id, (tx, actor) => recordReleased(tx, actor, id));
  }

  /** Where the duty is paid: first entry or destination, set by Customs, never defaulted. An import declaration is not ready without it. */
  @InModule('customs')
  @Need('job.work')
  @Put('jobs/:id/duty-paid-at')
  @HttpCode(200)
  async dutyPaidAt(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(z.object({ value: z.enum(['first_gcc_entry', 'destination']).nullable() }).strict(), body, messagesOnly);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    if (job.access !== 'work') throw new WorkflowError('forbidden', 'You cannot work on that job.');
    await withTenant(this.deps.db, req.tenantId, (tx) => setDutyPaidAt(tx, actor, id, b.value)).catch(workflowHttpError);
    return { duty_paid_at: b.value };
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/regime')
  @HttpCode(200)
  async regime(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Regime, body, messagesOnly);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    if (job.access !== 'work' || job.current_department !== 'customs') throw new WorkflowError('forbidden', 'The procedure is recorded while the job is in Customs.');
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await setRegime(tx, actor, id, { regime: b.regime, bondedWarehouse: b.bonded_warehouse, bondedUntil: b.bonded_until });
      if (b.through_country !== undefined) {
        await tx.query(`UPDATE shipment SET transit_through_country = $2 WHERE id = (SELECT shipment_id FROM job WHERE id = $1)`, [id, b.through_country]);
        await audit(tx, { actor: actor.label, action: 'customs.through_country', entity: 'job', entityId: id, data: { through_country: b.through_country } });
      }
    }).catch(workflowHttpError);
    return this.customsView(req, (await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id)))!);
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/declaration/kind')
  @HttpCode(200)
  kind(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Kind, body, messagesOnly);
    return this.step(req, id, async (tx, actor) => { await setDeclarationKind(tx, actor, id, b.kind); await this.recheck(tx, id); });
  }

  /**
   * The declaration pack for the declarant to enter by hand. MARSA submits nothing. Refused while an open sanctions hit blocks the shipment (it is outbound in effect).
   * Every export is audited.
   */
  @InModule('customs')
  @Need('job.view')
  @Get('jobs/:id/declaration/pack')
  async pack(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const v = await this.declarationView(req, id);
    if (!v.declaration) throw new WorkflowError('conflict', 'The worksheet is not prepared yet.');
    const c = await this.customsView(req, v.job);
    const shipmentId = v.job.shipment_id;
    const [block, last] = shipmentId ? await withTenant(this.deps.db, req.tenantId, async (tx) => [await sanctions.shipmentBlock(tx, shipmentId), await sanctions.lastScreening(tx, shipmentId)] as const) : [null, null] as const;
    if (block) throw new ConflictException(`The pack was not produced. ${block}`);
    const kind = await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`SELECT kind FROM customs_declaration WHERE job_id = $1`, [id])).then((r) => r.rows[0]?.kind as (typeof DECLARATION_KINDS)[number]);
    const lists = last ? (last.lists as Array<{ list: string; version: string; list_date: string }>).map((l) => `${l.list} ${l.version} (${l.list_date})`).join('; ') : '';
    const sanctionsText = !shipmentId ? 'no shipment file' : !last ? 'NOT SCREENED yet' : last.result === 'no_lists' ? 'NOT SCREENED: no sanctions list has been imported' : `${last.result === 'clear' ? 'clear' : 'hits were decided by a named person'} against ${lists}, on ${new Date(last.screened_at).toISOString().slice(0, 10)}`;
    const pack = declarationPack({ reference: v.job.reference, data: v.declaration.data, kind: kind ?? 'import', regime: c.regime, bondedWarehouse: c.bonded_warehouse, bondedUntil: c.bonded_until, missing: v.declaration.missing, warnings: v.declaration.warnings, rules: c.rules, sanctions: sanctionsText, generatedAt: this.deps.now() });
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'customs.pack_exported', entity: 'job', entityId: id, data: { kind } }));
    return pack;
  }
}
