import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { visibleDepartments } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { queries, type Deps } from '@marsa/module-consistency';
import { lookupTariffLine, type TariffLookupResult } from '@marsa/module-requirements';
import {
  customsTick, dutyEstimate, flagHs, lateAmendmentView, setCutoffs, followUp, getDeclaration, getJob, jobMessages, OPS_AUTOMATION, OPS_KINDS, operationsTick, recordDutyPaid, recordInspection, recordReleased, recordSubmitted,
  setHsCode, tariffInfoOf, worksheetText, WorkflowError, type FileSignalsLike, type JobDetail,
} from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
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
const Filed = z.object({ declaration_no: z.string().trim().min(1).max(60), acknowledge_missing: z.boolean().optional() }).strict();
const Inspection = z.object({ note: z.string().trim().min(1).max(1000) }).strict();
const Duty = z.object({ amount: z.number().min(0).max(1e12), currency: z.string().trim().length(3), receipt_ref: z.string().trim().max(80).nullable().optional() }).strict();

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
@InModule('documents')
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
    return { level: 'full' as const, shipment_id: job.shipment_id, can_work: job.access === 'work' && (job.current_department === 'documentation' || job.current_department === 'operations'), ...f, signals, messages: messages.map(jobMessageView), ...sending };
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

  private customsView(job: JobDetail) {
    const lookup = job.hs_code ? safeLookup(job.hs_code) : null;
    const estimate = lookup?.status === 'found' ? dutyEstimate({ dutyPercent: lookup.duty_percent, cargoValue: job.cargo_value, currency: job.cargo_currency, prohibited: lookup.is_prohibited }) : null;
    const work = job.access === 'work';
    return {
      hs_code: job.hs_code, hs_status: job.hs_status, hs_set_by: job.hs_set_by, hs_flag: job.hs_flag, cargo_value: job.cargo_value, cargo_currency: job.cargo_currency,
      lookup, estimate, commodity: job.commodity,
      can_set: work && job.status === 'open' ? (job.current_department === 'customs' ? 'confirmed' : job.current_department === 'sales' && job.hs_status !== 'confirmed' ? 'provisional' : null) : null,
      can_flag: work && job.status === 'open' && (job.current_department === 'documentation' || job.current_department === 'operations'),
    };
  }

  @InModule('customs')
  @Need('job.view')
  @Get('jobs/:id/customs')
  async customs(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    return this.customsView(job);
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/hs-code')
  @HttpCode(200)
  async hs(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Hs, body, messagesOnly);
    const look = safeLookup(b.code.replace(/[\s.-]/g, ''));
    await withTenant(this.deps.db, req.tenantId, (tx) => setHsCode(tx, actor, id, { code: b.code, cargoValue: b.cargo_value, cargoCurrency: b.cargo_currency }, lookupLine(look))).catch(workflowHttpError);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    return this.customsView(job!);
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
    return this.customsView(job!);
  }

  // ── the customs declaration worksheet (Customs prepares and records; MARSA files nothing) ──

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
    return this.step(req, id, (tx, actor) => recordDutyPaid(tx, actor, id, { amount: b.amount, currency: b.currency, receiptRef: b.receipt_ref }));
  }

  @InModule('customs')
  @Need('job.work')
  @Post('jobs/:id/declaration/released')
  @HttpCode(200)
  released(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.step(req, id, (tx, actor) => recordReleased(tx, actor, id));
  }
}
