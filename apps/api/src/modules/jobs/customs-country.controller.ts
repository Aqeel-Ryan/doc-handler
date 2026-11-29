import { ServiceUnavailableException, Body, ConflictException, StreamableFile, Controller, ForbiddenException, HttpException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { audit, buildFilingPack, COUNTRY_NAMES, FilingNotConnected, filingAdapterFor, packCsv, REGIONS, systemFor, TEMPLATE_COUNTRIES, tariffCodeLengthOf } from '@marsa/kernel';
import { llmModels, type Deps } from '@marsa/module-consistency';
import { tariffCodeLength, filingPackPdf as pdfOfFilingPack, PdfEngineMissing, GUARANTEE_REGIMES_DEFAULT, clearGuarantee, confirmRegime, getGuarantee, recordReExported, saveGuarantee, GUARANTEE_KINDS, decideReassessment, listReassessments, noteReassessment, recordInspectionDetail, recordLane, packXlsx, sanctions, confirmArabic, setArabicDraft, addBrokerAuth, approveDeclaration, clearanceRegion, fourEyesOn, listBrokerAuth, overrideClearanceRegion, revokeBrokerAuth, setFourEyes, setNationalStatus, statusHistory, statusesInText, clearanceCountry, confirmLineCodes, customerKey, customsEvalContext, instructionTrader, raiseCustomsTasks, disableCountry, enabledCountries, enableCountry, getDeclaration, getHeader, getLines, getValuation, instructionCode, instructionHistory, instructionInsurance, latestInstruction, latestProfile, libraryHit, linesFromInvoice, listLibrary, noteSuggested, overrideClearanceCountry, profileHistory, replaceLines, rulesForJob, saveInstruction, saveProfile, setHeader, setValuation, type Rule } from '@marsa/module-workflow';
import { decideSuggestion, recordSuggestion, withAiTrace } from '@marsa/kernel';
import { TRANSLATE_GOODS_PROMPT_VERSION, translateGoods, checkCode, editionFor, estimateFor, listChecks, listEditions, lookupTariffFor, runCustomsChecks, suggestCodes, type EvalContext } from '@marsa/module-requirements';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Enable = z.object({ enabled: z.boolean() }).strict();
const Field = z.object({ value: z.union([z.string().max(500), z.number(), z.boolean(), z.array(z.string().max(200)).max(50), z.null()]), source: z.string().trim().min(1).max(300), as_of: z.string().max(10).nullable() }).strict();
const Profile = z.object({ fields: z.record(z.string().max(60), Field), note: z.string().trim().max(300).nullable().optional() }).strict();
const Line = z.object({
  description_en: z.string().max(500).nullable(), description_ar: z.string().max(500).nullable(), hs_code: z.string().max(20).nullable(), origin_country: z.string().max(2).nullable(),
  quantity: z.number().min(0).max(1e12).nullable(), unit: z.string().max(20).nullable(), value: z.number().min(0).max(1e12).nullable(), net_weight_kg: z.number().min(0).max(1e9).nullable(),
  permits: z.array(z.object({ authority: z.string().max(120), reference: z.string().max(120) }).strict()).max(20).default([]),
  duty_paid_in: z.string().max(2).nullable().optional(), duty_paid_proof: z.string().max(300).nullable().optional(),
}).strict();
const Lines = z.object({ lines: z.array(Line).max(500) }).strict();
const Money = z.number().min(0).max(1e12).nullable();
const Valuation = z.object({
  incoterm: z.string().max(3).nullable(), currency: z.string().max(3).nullable(), freight: Money, insurance: Money, other_costs: Money,
  other_note: z.string().max(300).nullable(), exchange_rate: z.number().gt(0).max(1e9).nullable(), rate_source: z.string().max(200).nullable(), rate_date: z.string().max(10).nullable(),
  origin_charges: Money, inland_place: z.boolean(), place_beyond_port: z.boolean(), post_arrival_transport: Money, included_duty_vat: Money, shown_separately: z.boolean(), separately_evidence: z.string().max(300).nullable(),
}).strict();
const Header = z.object({ manifest_no: z.string().max(60).nullable(), rotation_no: z.string().max(60).nullable(), arrival_date: z.string().max(10).nullable(), trader_no: z.string().max(60).nullable().optional(), zone_name: z.string().max(120).nullable().optional(), admission_until: z.string().max(10).nullable().optional() }).strict();
const Confirm = z.object({ items: z.array(z.object({ line_no: z.number().int().min(1), reason: z.string().max(300).nullable().optional() }).strict()).min(1).max(500) }).strict();
const Instr = z.object({ text: z.string().max(5000), rules: z.array(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('product_code'), match: z.string().trim().min(2).max(200), code: z.string().max(12) }).strict(),
  z.object({ kind: z.literal('insurance_percent'), value: z.number().min(0).max(100) }).strict(),
  z.object({ kind: z.literal('aeo'), value: z.boolean(), number: z.string().max(60).optional() }).strict(),
])).max(100) }).strict();
const Region = z.object({ region: z.string().max(40).nullable(), reason: z.string().trim().min(3).max(300) }).strict();
const Setting = z.object({ four_eyes: z.boolean() }).strict();
const Status = z.object({ status: z.string().trim().min(1).max(80), evidence: z.string().max(4000).nullable().optional(), source: z.enum(['person', 'notification', 'screenshot']).optional() }).strict();
const ReadText = z.object({ text: z.string().max(20_000) }).strict();
const Broker = z.object({ country: z.string().length(2), port: z.string().max(10).nullable().optional(), reference: z.string().trim().min(1).max(120), valid_from: z.string().max(10).nullable().optional(), expires_on: z.string().max(10) }).strict();
const GuaranteeBody = z.object({ kind: z.enum(GUARANTEE_KINDS), reference: z.string().trim().min(1).max(120), issuer: z.string().trim().max(120).nullish(), amount: z.number().finite().min(0).max(1e12), currency: z.string().trim().length(3), valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const ReExported = z.object({ on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const Lane = z.object({ lane: z.string().trim().min(1).max(40) }).strict();
const Insp = z.object({ type: z.string().max(80).nullable().optional(), at: z.string().max(40).nullable().optional(), location: z.string().max(200).nullable().optional(), outcome: z.string().max(500).nullable().optional(), authority_delay: z.boolean().optional(), referral_authority: z.string().max(120).nullable().optional(), referral_expected_at: z.string().max(40).nullable().optional(), note: z.string().max(1000).nullable().optional() }).strict();
const Reass = z.object({ kind: z.enum(['value', 'code', 'duty', 'other']), before: z.string().trim().min(1).max(300), after: z.string().trim().min(1).max(300) }).strict();
const Decide = z.object({ decision: z.enum(['accept', 'object']), reason: z.string().trim().min(3).max(500) }).strict();
const Override = z.object({ country: z.string().trim().length(2).nullable(), reason: z.string().trim().min(3).max(300) }).strict();

/**
 * Customs country profiles: which countries the company clears in (Owner), each country's rules as versioned data, the clearance country of a job (derived from its port; a
 * person with declaration rights can override it with a reason), and the tariff edition that answers for it.
 */
@InModule('customs')
@Controller()
export class CustomsCountryController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private owner(req: AuthedRequest) { if (req.session?.role !== 'owner') throw new ForbiddenException('Only an Owner chooses the countries and edits their rules.'); return req.session.userId ? `user:${req.session.userId}` : 'owner'; }
  private tx<R>(req: AuthedRequest, fn: Parameters<typeof withTenant<R>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)); }

  @Need('job.view')
  @Get('customs/countries')
  countries(@Req() req: AuthedRequest) {
    return this.tx(req, async (tx) => {
      const on = await enabledCountries(tx);
      const list = [...new Set([...TEMPLATE_COUNTRIES, ...on])];
      return Promise.all(list.map(async (c) => {
        const p = await latestProfile(tx, c);
        const ed = await editionFor(tx, c, new Date());
        return { country: c, name: COUNTRY_NAMES[c] ?? c, enabled: on.includes(c), has_template: (TEMPLATE_COUNTRIES as readonly string[]).includes(c), regions: await Promise.all(Object.entries(REGIONS[c] ?? {}).map(async ([key, name]) => { const rp = await latestProfile(tx, c, key); return { key, name, profile: rp ? { version: rp.version, fields: rp.fields } : null }; })), profile: p ? { id: p.id, version: p.version, fields: p.fields, note: p.note, created_by: p.created_by, created_at: p.created_at } : null, tariff_edition: ed };
      }));
    });
  }

  @Need('job.view')
  @Put('customs/countries/:cc')
  async setEnabled(@Req() req: AuthedRequest, @Param('cc') cc: string, @Body() body: unknown) {
    const actor = this.owner(req);
    const b = parse(Enable, body, messagesOnly);
    try { await this.tx(req, (tx) => (b.enabled ? enableCountry(tx, actor, cc) : disableCountry(tx, actor, cc))); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Get('customs/countries/:cc/profile')
  history(@Req() req: AuthedRequest, @Param('cc') cc: string, @Query('region') region = '') {
    this.owner(req);
    return this.tx(req, (tx) => profileHistory(tx, cc, region)).catch((e) => workflowHttpError(e));
  }

  @Need('job.view')
  @Post('customs/countries/:cc/profile')
  @HttpCode(200)
  async saveProfile(@Req() req: AuthedRequest, @Param('cc') cc: string, @Body() body: unknown, @Query('region') region = '') {
    const actor = this.owner(req);
    const b = parse(Profile, body, messagesOnly);
    try { return await this.tx(req, (tx) => saveProfile(tx, actor, cc, b.fields, b.note ?? null, region)); } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Get('customs/tariff-editions')
  editions(@Req() req: AuthedRequest) { return this.tx(req, (tx) => listEditions(tx)); }

  /** One job's customs country: where it came from, and the rules that apply (or "No rules configured for ..."). */
  @Need('job.view')
  @Get('jobs/:id/customs-country')
  async ofJob(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [id])).rows[0]) throw new NotFoundException('Not found.');
      const cc = await clearanceCountry(tx, id);
      const r = await rulesForJob(tx, id);
      const d = (await tx.query(`SELECT d.country, v.version FROM customs_declaration d LEFT JOIN country_profile_version v ON v.id = d.profile_version_id WHERE d.job_id = $1`, [id])).rows[0];
      const rg = REGIONS[cc.country ?? ''] ? await clearanceRegion(tx, id, cc.port) : null;
      const brokerRequired = r.status === 'ok' && (r.profile.fields.broker_authorisation_required?.value === true || r.profile.fields.broker_authorisation_required?.value === 'true');
      return { broker_required: brokerRequired, region: rg?.region ? { key: rg.region, name: REGIONS[cc.country!]![rg.region] ?? rg.region, source: rg.source, reason: rg.reason ?? null } : null, regions: cc.country ? REGIONS[cc.country] ?? null : null, declaration: d ? { country: d.country ? String(d.country).trim() : null, profile_version: d.version ?? null } : null, country: cc.country, name: cc.country ? (COUNTRY_NAMES[cc.country] ?? cc.country) : null, source: cc.source, port: cc.port, reason: cc.reason, rules: r.status === 'ok' ? { status: 'ok', version: r.profile.version, fields: r.profile.fields } : { status: 'no_rules', message: r.message } };
    });
  }

  @Need('job.work')
  @Post('jobs/:id/customs-country')
  @HttpCode(200)
  async override(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Override, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => overrideClearanceCountry(tx, actor, id, b.country?.toUpperCase() ?? null, b.reason)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  /** A code in the tariff edition of a country (by day). */
  @Need('shipment.view')
  @Get('customs/tariff/:country/:code')
  tariff(@Req() req: AuthedRequest, @Param('country') country: string, @Param('code') code: string, @Query('on') on?: string) {
    return this.tx(req, (tx) => lookupTariffFor(tx, country.toUpperCase(), code, on ? new Date(on) : new Date()));
  }

  // ── the goods lines of the declaration, its customs value, code help and the customer's standing instructions ──

  /** What the checks need to know about a job: its country, that country's profile when enabled, and the customer's insurance instruction. */
  private async context(tx: Parameters<Parameters<typeof withTenant>[2]>[0], id: string): Promise<{ ctx: EvalContext; rules: Awaited<ReturnType<typeof rulesForJob>>; job: { customer_name: string | null } }> {
    const rules = await rulesForJob(tx, id);
    const job = (await tx.query(`SELECT customer_name FROM job WHERE id = $1`, [id])).rows[0] as { customer_name: string | null } | undefined;
    if (!job) throw new NotFoundException('Not found.');
    const ins = instructionInsurance(await latestInstruction(tx, job.customer_name));
    return { rules, job, ctx: { country: rules.country, fields: rules.status === 'ok' ? rules.profile.fields : null, now: new Date(), instructionInsurancePercent: ins?.percent ?? null } };
  }

  /** The header with the importer's trader number: what was entered, else the customer's standing instruction (and which version said so). */
  private async headerView(tx: Parameters<Parameters<typeof withTenant>[2]>[0], id: string, ins: Awaited<ReturnType<typeof latestInstruction>>) {
    const h = await getHeader(tx, id);
    const t = instructionTrader(ins);
    return h.trader_no ? h : { ...h, trader_no: t?.number ?? null, trader_source: t ? `the customer's standing instructions, version ${t.version}` : null };
  }

  @Need('job.view')
  @Get('jobs/:id/declaration/lines')
  async lines(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      const { ctx, rules, job } = await this.context(tx, id);
      const lines = await getLines(tx, id);
      const v = await getValuation(tx, id);
      const decl = await getDeclaration(tx, id);
      const e = await estimateFor(tx, id, ctx, decl?.data);
      const ins = await latestInstruction(tx, job.customer_name);
      const help = await Promise.all(lines.map(async (l) => {
        const lib = await libraryHit(tx, job.customer_name, l.description_en);
        const si = instructionCode(ins, l.description_en);
        const sug = l.description_en && ctx.country ? await suggestCodes(tx, ctx.country, l.description_en) : null;
        const chk = l.hs_code ? await checkCode(tx, ctx.country, l.hs_code, new Date(), tariffCodeLengthOf(ctx.fields)) : null;
        const ti = lines.indexOf(l);
        // the tariff's Arabic names a category (often just "other"): shown for reference, never put into the description
        const tariff_reference = e.tariffs[ti]?.line?.description_ar ?? null;
        const arabic = { status: l.arabic_status, source: l.arabic_source, library: lib?.description_ar ?? null, tariff_reference };
        return { line_no: l.line_no, arabic, library: lib, instruction: si, suggestions: sug?.suggestions ?? [], needs_specialist: sug?.needs_specialist ?? false, specialist_reason: sug?.reason ?? null, suggestion_note: sug?.note ?? null, code_check: chk && chk.status !== 'ok' ? chk : null };
      }));
      return {
        lines, shipment_id: (await tx.query(`SELECT shipment_id FROM job WHERE id = $1`, [id])).rows[0]?.shipment_id ?? null, header: await this.headerView(tx, id, ins), instruction: ins ? { version: ins.version, text: ins.text } : null, help,
        valuation: v ? { ...v, incoterm: e.incoterm, currency: e.currency } : { incoterm: e.incoterm, currency: e.currency, freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null, origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null },
        estimate: e.estimate, checks: await listChecks(tx, id),
        tariff: e.tariffs.map((t, i) => ({ line_no: lines[i]!.line_no, status: t?.status ?? null, edition: t?.edition?.name ?? null, legacy: t?.edition?.legacy ?? false, rate_note: t?.rate_note ?? null, description: t?.line?.description_en ?? null, prohibited: t?.line?.is_prohibited ?? false, unit: t?.line?.unit ?? null, permit_authority: t?.line?.permit_authority ?? null, notes: t?.line?.notes ?? null })),
        rules: rules.status === 'ok' ? { status: 'ok' } : { status: 'no_rules', message: rules.message },
      };
    });
  }

  /** What the invoice's reading found as goods lines, to confirm and save. Nothing is saved. */
  @Need('job.view')
  @Get('jobs/:id/declaration/lines/from-invoice')
  fromInvoice(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.tx(req, (tx) => linesFromInvoice(tx, id)); }

  /** Is this code the length the country's profile gives, and in the loaded tariff? A shorter code is flagged, with the full codes under it. */
  @Need('job.view')
  @Get('jobs/:id/declaration/code-check')
  codeCheck(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Query('code') code = '') {
    return this.tx(req, async (tx) => checkCode(tx, (await clearanceCountry(tx, id)).country, code, new Date(), await tariffCodeLength(tx, id)));
  }

  /** The AI decision trail for a line's suggested code: the customer's standing instruction or confirmed history when one names it, else the tariff match's top three (one record per distinct answer). */
  private async recordCodeSuggestion(tx: Parameters<Parameters<typeof withTenant>[2]>[0], jobId: string, l: { id: string; line_no: number; description_en: string | null }, instruction: string | null, library: string | null) {
    const { ctx } = await this.context(tx, jobId);
    let output: unknown = null, certainty: string | null = null, source: 'rules' | 'library' = 'rules', version = 'tariff-match-1';
    if (instruction || library) { output = { code12: instruction ?? library, from: instruction ? 'the customer\'s standing instruction' : 'the customer\'s confirmed history' }; certainty = 'high'; source = 'library'; version = 'customer-history-1'; }
    else if (l.description_en && ctx.country) { const sug = await suggestCodes(tx, ctx.country, l.description_en); if (sug.suggestions.length) { output = { top: sug.suggestions.slice(0, 3).map((x) => ({ code12: x.code12, certainty: x.certainty, why: x.why })), needs_specialist: sug.needs_specialist }; certainty = sug.suggestions[0]!.certainty; } }
    if (!output) return;
    await recordSuggestion(tx, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: `${jobId}:${l.line_no}`, dedupe: true, jobId, source, promptVersion: version, model: null, inputRefs: { job_id: jobId, line_no: l.line_no, country: ctx.country, tariff_edition: 'the edition in force on the job date' }, output, certainty });
  }

  private async recheck(tx: Parameters<Parameters<typeof withTenant>[2]>[0], id: string) {
    const out = await runCustomsChecks(tx, id, await customsEvalContext(tx, id), (await getDeclaration(tx, id))?.data);
    await raiseCustomsTasks(tx, id, out.tasks);
  }

  /** Preparing the lines is customs work (job rights). Confirming a code is the declarant's, below. */
  @Need('job.work')
  @Put('jobs/:id/declaration/lines')
  async saveLines(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Lines, body, messagesOnly);
    const actor = workflowActor(req);
    try {
      return await this.tx(req, async (tx) => {
        const r = await replaceLines(tx, actor, id, b.lines);
        // remember what each line's code was suggested to be, so a different confirmed code is an override with a reason
        const { job } = await this.context(tx, id);
        const ins = await latestInstruction(tx, job.customer_name);
        for (const l of r) {
          const lib = await libraryHit(tx, job.customer_name, l.description_en);
          const si = instructionCode(ins, l.description_en);
          await noteSuggested(tx, id, l.line_no, si?.code12 ?? lib?.code12 ?? null);
          await this.recordCodeSuggestion(tx, id, l, si?.code12 ?? null, lib?.code12 ?? null);
        }
        await this.recheck(tx, id);
        return r;
      });
    } catch (e) { return workflowHttpError(e); }
  }

  /** The declarant confirms the code on lines (or overrides what was suggested, with a reason); each confirmation updates the customer's product library. */
  @Need('job.work')
  @Post('jobs/:id/declaration/lines/confirm')
  @HttpCode(200)
  async confirm(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(Confirm, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { await confirmLineCodes(tx, actor, id, b.items.map((x) => ({ line_no: x.line_no, reason: x.reason ?? null }))); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Put('jobs/:id/declaration/valuation')
  async saveValuation(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Valuation, body, messagesOnly);
    const actor = workflowActor(req);
    try { return await this.tx(req, async (tx) => { const r = await setValuation(tx, actor, id, b); await this.recheck(tx, id); return r; }); } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Put('jobs/:id/declaration/header')
  async saveHeader(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Header, body, messagesOnly);
    const actor = workflowActor(req);
    try { return await this.tx(req, async (tx) => { const r = await setHeader(tx, actor, id, b); await this.recheck(tx, id); return r; }); } catch (e) { return workflowHttpError(e); }
  }

  // ── the customer's product library and standing instructions (Owner, Manager or declarant) ──
  private mayInstruct(req: AuthedRequest) { return ['owner', 'manager'].includes(req.session?.role ?? '') || can(req.principal, 'declaration.file'); }

  @Need('job.view')
  @Get('jobs/:id/customer-customs')
  async customerCustoms(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      const { job } = await this.context(tx, id);
      return { customer: job.customer_name, key: customerKey(job.customer_name), products: await listLibrary(tx, job.customer_name), instruction: await latestInstruction(tx, job.customer_name), history: await instructionHistory(tx, job.customer_name), may_edit: this.mayInstruct(req) };
    });
  }

  @Need('job.work')
  @Put('jobs/:id/customer-customs/instructions')
  async saveInstructions(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    if (!this.mayInstruct(req)) throw new ForbiddenException('Owners, Managers and declarants edit a customer’s standing instructions.');
    const b = parse(Instr, body, messagesOnly);
    const actor = workflowActor(req);
    try { return await this.tx(req, async (tx) => { const { job } = await this.context(tx, id); return saveInstruction(tx, actor, job.customer_name ?? '', b.text, b.rules as Rule[]); }); } catch (e) { return workflowHttpError(e); }
  }

  // ── settings, four-eyes, the national status, authorisations, the region ──
  @Need('job.view')
  @Get('customs/settings')
  async settings(@Req() req: AuthedRequest) { this.owner(req); return this.tx(req, async (tx) => ({ four_eyes: await fourEyesOn(tx) })); }

  @Need('job.view')
  @Put('customs/settings')
  async setSettings(@Req() req: AuthedRequest, @Body() body: unknown) { const actor = this.owner(req); const b = parse(Setting, body, messagesOnly); await this.tx(req, (tx) => setFourEyes(tx, actor, b.four_eyes)); return { four_eyes: b.four_eyes }; }

  /** A declarant who did not prepare the worksheet approves it for filing (with four-eyes on); both names are recorded. */
  @Need('job.work')
  @Post('jobs/:id/declaration/approve')
  @HttpCode(200)
  async approve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await requireCan(this.deps, req, 'declaration.file');
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => approveDeclaration(tx, actor, id)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.view')
  @Get('jobs/:id/declaration/national-status')
  async nationalStatus(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      const { rules } = await this.context(tx, id);
      const f = rules.status === 'ok' ? rules.profile.fields : {};
      const known = Array.isArray(f.declaration_statuses?.value) ? (f.declaration_statuses!.value as string[]) : [];
      const guide = (Array.isArray(f.declaration_status_guide?.value) ? (f.declaration_status_guide!.value as string[]) : []).map((x) => { const [status, meaning, action, escalate] = x.split('|').map((y) => y.trim()); return { status, meaning, action, escalate }; });
      const d = (await tx.query(`SELECT national_status, national_status_at, prepared_by, approved_by, approved_at, submitted_by FROM customs_declaration WHERE job_id = $1`, [id])).rows[0];
      return { system: typeof f.system_name?.value === 'string' ? f.system_name.value : null, statuses: known, guide, current: d?.national_status ?? null, history: await statusHistory(tx, id),
        four_eyes: await fourEyesOn(tx), prepared_by: d?.prepared_by ?? [], approved_by: d?.approved_by ?? null, approved_at: d?.approved_at ?? null, submitted_by: d?.submitted_by ?? null };
    });
  }

  /** The declarant records what the customs system shows now (there is no API to read it). */
  @Need('job.work')
  @Post('jobs/:id/declaration/national-status')
  @HttpCode(200)
  async setStatus(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(Status, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { const { rules } = await this.context(tx, id); const f = rules.status === 'ok' ? rules.profile.fields : {}; await setNationalStatus(tx, actor, id, b.status, Array.isArray(f.declaration_statuses?.value) ? (f.declaration_statuses!.value as string[]) : [], b.source ?? 'person', b.evidence ?? null); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  /** A forwarded notification (or pasted text) is read for the statuses of the system; the declarant confirms one by recording it. Nothing is recorded here. */
  @Need('job.work')
  @Post('jobs/:id/declaration/national-status/read')
  @HttpCode(200)
  async readStatus(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(ReadText, body, messagesOnly);
    return this.tx(req, async (tx) => { const { rules } = await this.context(tx, id); const f = rules.status === 'ok' ? rules.profile.fields : {}; const known = Array.isArray(f.declaration_statuses?.value) ? (f.declaration_statuses!.value as string[]) : []; const found = statusesInText(b.text, known); return { found, newest: found[found.length - 1] ?? null, evidence: b.text.slice(0, 4000) }; });
  }

  @Need('job.view')
  @Get('jobs/:id/customer-customs/broker')
  async brokerList(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.tx(req, async (tx) => listBrokerAuth(tx, (await this.context(tx, id)).job.customer_name)); }

  @Need('job.work')
  @Post('jobs/:id/customer-customs/broker')
  @HttpCode(200)
  async brokerAdd(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    if (!this.mayInstruct(req)) throw new ForbiddenException('Owners, Managers and declarants record authorisations.');
    const b = parse(Broker, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { await addBrokerAuth(tx, actor.label, (await this.context(tx, id)).job.customer_name, { country: b.country, port: b.port, reference: b.reference, validFrom: b.valid_from, expiresOn: b.expires_on }); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/customer-customs/broker/:authId/end')
  @HttpCode(200)
  async brokerEnd(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('authId', ParseUUIDPipe) authId: string) {
    if (!this.mayInstruct(req)) throw new ForbiddenException('Owners, Managers and declarants record authorisations.');
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { await revokeBrokerAuth(tx, actor.label, authId); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/customs-region')
  @HttpCode(200)
  async regionOverride(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Region, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => overrideClearanceRegion(tx, actor, id, b.region, b.reason)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  /**
   * Drafts the Arabic description of a line: first the customer's library (a declarant confirmed it before: it counts as confirmed), else a model's translation of the invoice line,
   * which stays a draft until a declarant confirms it. The tariff's Arabic text is never used as the description.
   */
  @Need('job.work')
  @Post('jobs/:id/declaration/lines/:n/arabic-draft')
  @HttpCode(200)
  async arabicDraft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('n') n: string) {
    const lineNo = Number(n);
    const actor = workflowActor(req);
    try {
      return await this.tx(req, async (tx) => {
        const { job } = await this.context(tx, id);
        const l = (await getLines(tx, id)).find((x) => x.line_no === lineNo);
        if (!l) throw new NotFoundException('Not found.');
        const lib = await libraryHit(tx, job.customer_name, l.description_en);
        if (lib?.description_ar) {
          await setArabicDraft(tx, actor, id, lineNo, lib.description_ar, 'library');
          // the trail: the customer's own confirmed text was used, not a model's; it counts as confirmed because a declarant confirmed it on an earlier job
          await recordSuggestion(tx, { kind: 'arabic_translation', subjectType: 'declaration_line', subjectId: `${id}:${lineNo}`, jobId: id, source: 'library', model: null, promptVersion: 'customer-history-1', inputRefs: { job_id: id, line_no: lineNo }, output: { arabic: lib.description_ar }, certainty: 'confirmed on an earlier job' });
          await decideSuggestion(tx, { kind: 'arabic_translation', subjectType: 'declaration_line', subjectId: `${id}:${lineNo}`, decision: 'accepted', by: 'system:library', reason: 'confirmed by a declarant on an earlier job', output: { arabic: lib.description_ar } });
          return { text: lib.description_ar, from: 'library', status: 'confirmed' };
        }
        const { result: t, calls } = await withAiTrace(() => translateGoods(this.deps.llm, llmModels().classify, l.description_en ?? ''));
        if (t.status !== 'ok') throw new ConflictException(t.reason);
        await setArabicDraft(tx, actor, id, lineNo, t.text, 'model');
        await recordSuggestion(tx, { kind: 'arabic_translation', subjectType: 'declaration_line', subjectId: `${id}:${lineNo}`, jobId: id, source: 'model', calls, promptVersion: TRANSLATE_GOODS_PROMPT_VERSION, inputRefs: { job_id: id, line_no: lineNo, description_en: 'the invoice line (not copied here)' }, output: { arabic: t.text }, certainty: 'draft: a declarant confirms it' });
        return { text: t.text, from: 'model', status: 'draft' };
      });
    } catch (e) { if (e instanceof HttpException) throw e; return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/lines/:n/arabic-confirm')
  @HttpCode(200)
  async arabicConfirm(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('n') n: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(z.object({ text: z.string().max(500).nullable().optional() }).strict(), body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { await confirmArabic(tx, actor, id, Number(n), b.text ?? null); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  // ── the filing pack: what a declarant keys into the national system ──
  private async packOf(tx: Parameters<Parameters<typeof withTenant>[2]>[0], id: string) {
    const { ctx, rules, job } = await this.context(tx, id);
    const j = (await tx.query(`SELECT reference, shipment_id FROM job WHERE id = $1`, [id])).rows[0] as { reference: string; shipment_id: string | null };
    const decl = await getDeclaration(tx, id);
    if (!decl) throw new ConflictException('The worksheet is not prepared yet.');
    if (j.shipment_id) { const block = await sanctions.shipmentBlock(tx, j.shipment_id); if (block) throw new ConflictException(`The pack was not produced. ${block}`); }
    const lines = await getLines(tx, id);
    const e = await estimateFor(tx, id, ctx, decl.data);
    const v = await getValuation(tx, id);
    const f = rules.status === 'ok' ? rules.profile.fields : {};
    const kind = (await tx.query(`SELECT kind FROM customs_declaration WHERE job_id = $1`, [id])).rows[0]?.kind as string | null;
    const header = await this.headerView(tx, id, await latestInstruction(tx, job.customer_name));
    return buildFilingPack({
      system: systemFor(rules.country, rules.status === 'ok' ? (rules.region ?? null) : null), reference: j.reference, now: new Date(), kind: kind ?? 'import',
      customsCurrency: typeof f.customs_currency?.value === 'string' ? f.customs_currency.value : null, data: decl.data as unknown as Record<string, unknown>, header,
      valuation: v ? { incoterm: e.incoterm, currency: e.currency, freight: v.freight, insurance: v.insurance, exchange_rate: v.exchange_rate, rate_source: v.rate_source, rate_date: v.rate_date } : null,
      lines, estimate: e.estimate, arabicRequired: f.arabic_description_required?.value === true || f.arabic_description_required?.value === 'true',
    });
  }

  @Need('job.view')
  @Get('jobs/:id/declaration/filing-pack')
  async filingPack(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.tx(req, (tx) => this.packOf(tx, id));
    await this.tx(req, (tx) => audit(tx, { actor: req.actor, action: 'customs.filing_pack_viewed', entity: 'job', entityId: id, data: { system: p.system.key } }));
    return p;
  }

  @Need('job.view')
  @Get('jobs/:id/declaration/filing-pack.csv')
  async filingPackCsv(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.tx(req, (tx) => this.packOf(tx, id));
    await this.tx(req, (tx) => audit(tx, { actor: req.actor, action: 'customs.filing_pack_exported', entity: 'job', entityId: id, data: { system: p.system.key, format: 'csv' } }));
    return new StreamableFile(Buffer.from(`\uFEFF${packCsv(p)}`, 'utf8'), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="filing-pack-${p.reference}.csv"` });
  }

  /** The same summary as a bilingual PDF, drawn by the headless Chromium that draws the quotation. */
  @Need('job.view')
  @Get('jobs/:id/declaration/filing-pack.pdf')
  async filingPackPdf(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.tx(req, (tx) => this.packOf(tx, id));
    let bytes: Buffer;
    try { bytes = await pdfOfFilingPack(p); } catch (e) { if (e instanceof PdfEngineMissing) throw new ServiceUnavailableException('The PDF engine is not installed on this server. Use the printable page, or ask for it to be installed.'); throw e; }
    await this.tx(req, (tx) => audit(tx, { actor: req.actor, action: 'customs.filing_pack_exported', entity: 'job', entityId: id, data: { system: p.system.key, format: 'pdf' } }));
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: `attachment; filename="filing-pack-${p.reference}.pdf"` });
  }

  @Need('job.view')
  @Get('jobs/:id/declaration/filing-pack.xlsx')
  async filingPackXlsx(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.tx(req, (tx) => this.packOf(tx, id));
    await this.tx(req, (tx) => audit(tx, { actor: req.actor, action: 'customs.filing_pack_exported', entity: 'job', entityId: id, data: { system: p.system.key, format: 'xlsx' } }));
    return new StreamableFile(await packXlsx(p), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: `attachment; filename="filing-pack-${p.reference}.xlsx"` });
  }

  /** Direct filing: no national system is connected. This refuses, naming the system, until credentials and an official API are confirmed. */
  @Need('job.work')
  @Post('jobs/:id/declaration/file-direct')
  @HttpCode(200)
  async fileDirect(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await requireCan(this.deps, req, 'declaration.file');
    const p = await this.tx(req, (tx) => this.packOf(tx, id));
    try { return await filingAdapterFor({ key: p.system.key, name: p.system.name, country: '', extras: [] }).file(p); } catch (e) { if (e instanceof FilingNotConnected) throw new ConflictException(e.message); throw e; }
  }

  // ── the regime: suggested until a declarant confirms it; its guarantee; the day the goods left ──
  @Need('job.view')
  @Get('jobs/:id/declaration/regime')
  regime(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      const d = (await tx.query(`SELECT kind, kind_manual, regime_confirmed_by, regime_confirmed_at FROM customs_declaration WHERE job_id = $1`, [id])).rows[0];
      const h = (await tx.query(`SELECT admission_until, reexported_on FROM declaration_header WHERE job_id = $1`, [id])).rows[0];
      const ymd = (x: unknown) => (x ? `${(x as Date).getFullYear()}-${String((x as Date).getMonth() + 1).padStart(2, '0')}-${String((x as Date).getDate()).padStart(2, '0')}` : null);
      const { rules } = await this.context(tx, id);
      const pf = rules.status === 'ok' ? rules.profile.fields : {};
      const gr = Array.isArray(pf.guarantee_regimes?.value) && (pf.guarantee_regimes!.value as unknown[]).length ? (pf.guarantee_regimes!.value as string[]).map((x) => String(x).trim()) : [...GUARANTEE_REGIMES_DEFAULT];
      // Information only: what duty and VAT would be due if these goods were released into the country, from the loaded tariff, beside what the guarantee covers. No tariff, no figure.
      const g = await getGuarantee(tx, id);
      let secured: { duty: number; vat: number | null; total: number; currency: string; guarantee_amount: number; guarantee_currency: string; covered_percent: number | null } | null = null;
      if (g && d && gr.includes(d.kind)) {
        const { ctx } = await this.context(tx, id);
        const hyp = (await estimateFor(tx, id, ctx, (await getDeclaration(tx, id))?.data, 'import')).estimate;
        if (hyp.duty != null && hyp.customsCurrency) {
          const total = Math.round((hyp.duty + (hyp.vat ?? 0)) * 100) / 100;
          secured = { duty: hyp.duty, vat: hyp.vat, total, currency: hyp.customsCurrency, guarantee_amount: g.amount, guarantee_currency: g.currency, covered_percent: g.currency === hyp.customsCurrency && total > 0 ? Math.round((g.amount / total) * 1000) / 10 : null };
        }
      }
      return { duty_secured: secured, guarantee_required: !!d && gr.includes(d.kind), kind: d?.kind ?? null, suggested: !!d && d.kind !== 'import' && !d.regime_confirmed_by, confirmed_by: d?.regime_confirmed_by ?? null, confirmed_at: d?.regime_confirmed_at ?? null, guarantee: g, admission_until: ymd(h?.admission_until), reexported_on: ymd(h?.reexported_on) };
    });
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/regime/confirm')
  @HttpCode(200)
  async confirmTheRegime(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await requireCan(this.deps, req, 'declaration.file');
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { await confirmRegime(tx, actor, id); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Put('jobs/:id/declaration/guarantee')
  async putGuarantee(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(GuaranteeBody, body, messagesOnly);
    const actor = workflowActor(req);
    try { return await this.tx(req, async (tx) => { const g = await saveGuarantee(tx, actor, id, { kind: b.kind, reference: b.reference, issuer: b.issuer, amount: b.amount, currency: b.currency, validUntil: b.valid_until }); await this.recheck(tx, id); return g; }); } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/guarantee/clear')
  @HttpCode(200)
  async removeGuarantee(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { await clearGuarantee(tx, actor, id); await this.recheck(tx, id); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/reexported')
  @HttpCode(200)
  async reExported(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(ReExported, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => recordReExported(tx, actor, id, b.on)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  // ── the result: lane, inspection, what customs changed ──
  @Need('job.view')
  @Get('jobs/:id/declaration/result')
  async result(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      const { rules } = await this.context(tx, id);
      const f = rules.status === 'ok' ? rules.profile.fields : {};
      const d = (await tx.query(`SELECT lane, inspection_type, inspection_at, inspection_location, inspection_outcome, authority_delay, referral_authority, referral_expected_at, vat_amount, duty_amount, duty_currency FROM customs_declaration WHERE job_id = $1`, [id])).rows[0] ?? null;
      return { lanes: Array.isArray(f.inspection_lanes?.value) ? f.inspection_lanes!.value : [], result: d, reassessments: await listReassessments(tx, id) };
    });
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/lane')
  @HttpCode(200)
  async lane(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(Lane, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, async (tx) => { const { rules } = await this.context(tx, id); const f = rules.status === 'ok' ? rules.profile.fields : {}; await recordLane(tx, actor, id, b.lane, Array.isArray(f.inspection_lanes?.value) ? (f.inspection_lanes!.value as string[]) : []); }); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/inspection-detail')
  @HttpCode(200)
  async inspection(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(Insp, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => recordInspectionDetail(tx, actor, id, { type: b.type, at: b.at, location: b.location, outcome: b.outcome, authorityDelay: b.authority_delay, referralAuthority: b.referral_authority, referralExpectedAt: b.referral_expected_at, note: b.note })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/reassessment')
  @HttpCode(200)
  async reassessment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(Reass, body, messagesOnly);
    const actor = workflowActor(req);
    try { return { id: await this.tx(req, (tx) => noteReassessment(tx, actor, id, b)) }; } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Post('jobs/:id/declaration/reassessment/:rid/decide')
  @HttpCode(200)
  async decide(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('rid', ParseUUIDPipe) rid: string, @Body() body: unknown) {
    await requireCan(this.deps, req, 'declaration.file');
    const b = parse(Decide, body, messagesOnly);
    const actor = workflowActor(req);
    try { await this.tx(req, (tx) => decideReassessment(tx, actor, id, rid, b.decision, b.reason)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }
}
