import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { computeCustoms, COUNTRY_NAMES, TEMPLATE_COUNTRIES, VALUE_FIELDS } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { clearanceCountry, disableCountry, enabledCountries, enableCountry, getDeclaration, getLines, getValuation, latestProfile, linesFromInvoice, overrideClearanceCountry, profileHistory, replaceLines, rulesForJob, saveProfile, setValuation } from '@marsa/module-workflow';
import { editionFor, listEditions, lookupTariffFor } from '@marsa/module-requirements';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const Enable = z.object({ enabled: z.boolean() }).strict();
const Field = z.object({ value: z.union([z.string().max(500), z.number(), z.boolean(), z.array(z.string().max(200)).max(50), z.null()]), source: z.string().trim().min(1).max(300), as_of: z.string().max(10).nullable() }).strict();
const Profile = z.object({ fields: z.record(z.string().max(60), Field), note: z.string().trim().max(300).nullable().optional() }).strict();
const Line = z.object({
  description_en: z.string().max(500).nullable(), description_ar: z.string().max(500).nullable(), hs_code: z.string().max(20).nullable(), origin_country: z.string().max(2).nullable(),
  quantity: z.number().min(0).max(1e12).nullable(), unit: z.string().max(20).nullable(), value: z.number().min(0).max(1e12).nullable(), net_weight_kg: z.number().min(0).max(1e9).nullable(),
}).strict();
const Lines = z.object({ lines: z.array(Line).max(500) }).strict();
const Valuation = z.object({
  incoterm: z.string().max(3).nullable(), currency: z.string().max(3).nullable(), freight: z.number().min(0).max(1e12).nullable(), insurance: z.number().min(0).max(1e12).nullable(), other_costs: z.number().min(0).max(1e12).nullable(),
  other_note: z.string().max(300).nullable(), exchange_rate: z.number().gt(0).max(1e9).nullable(), rate_source: z.string().max(200).nullable(), rate_date: z.string().max(10).nullable(),
}).strict();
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
        return { country: c, name: COUNTRY_NAMES[c] ?? c, enabled: on.includes(c), has_template: (TEMPLATE_COUNTRIES as readonly string[]).includes(c), profile: p ? { id: p.id, version: p.version, fields: p.fields, note: p.note, created_by: p.created_by, created_at: p.created_at } : null, tariff_edition: ed };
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
  history(@Req() req: AuthedRequest, @Param('cc') cc: string) {
    this.owner(req);
    return this.tx(req, (tx) => profileHistory(tx, cc)).catch((e) => workflowHttpError(e));
  }

  @Need('job.view')
  @Post('customs/countries/:cc/profile')
  @HttpCode(200)
  async saveProfile(@Req() req: AuthedRequest, @Param('cc') cc: string, @Body() body: unknown) {
    const actor = this.owner(req);
    const b = parse(Profile, body, messagesOnly);
    try { return await this.tx(req, (tx) => saveProfile(tx, actor, cc, b.fields, b.note ?? null)); } catch (e) { return workflowHttpError(e); }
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
      return { declaration: d ? { country: d.country ? String(d.country).trim() : null, profile_version: d.version ?? null } : null, country: cc.country, name: cc.country ? (COUNTRY_NAMES[cc.country] ?? cc.country) : null, source: cc.source, port: cc.port, reason: cc.reason, rules: r.status === 'ok' ? { status: 'ok', version: r.profile.version, fields: r.profile.fields } : { status: 'no_rules', message: r.message } };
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

  // ── the goods lines of the declaration and its customs value ──

  /** Lines, the inputs of the customs value, and the estimate worked out from them with the job's country rules and tariff edition. */
  @Need('job.view')
  @Get('jobs/:id/declaration/lines')
  async lines(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.tx(req, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [id])).rows[0]) throw new NotFoundException('Not found.');
      const lines = await getLines(tx, id);
      const v = await getValuation(tx, id);
      const decl = await getDeclaration(tx, id);
      const rules = await rulesForJob(tx, id);
      const country = rules.country;
      const f = rules.status === 'ok' ? rules.profile.fields : {};
      const field = (k: string) => f[k]?.value;
      const num = (x: unknown) => (typeof x === 'number' ? x : x == null || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
      const incoterm = v?.incoterm ?? decl?.data.incoterm?.trim().toUpperCase().slice(0, 3) ?? null;
      const currency = v?.currency ?? decl?.data.invoice_currency ?? null;
      const tariffs = await Promise.all(lines.map(async (l) => (l.hs_code ? lookupTariffFor(tx, country, l.hs_code, new Date()) : null)));
      const result = computeCustoms({
        incoterm, currency, freight: v?.freight ?? null, insurance: v?.insurance ?? null, other: v?.other_costs ?? null,
        customsCurrency: typeof field(VALUE_FIELDS.customsCurrency) === 'string' ? (field(VALUE_FIELDS.customsCurrency) as string) : null,
        rate: v?.exchange_rate != null && v.rate_source && v.rate_date ? { value: v.exchange_rate, source: v.rate_source, date: v.rate_date } : null,
        vatPercent: num(field(VALUE_FIELDS.importVatPercent)), insurancePercent: num(field(VALUE_FIELDS.insurancePercentOfGoods)),
        lines: lines.map((l, i) => { const t = tariffs[i]; return { lineNo: l.line_no, value: l.value, hs: l.hs_code, dutyPercent: t?.status === 'found' ? (t.line?.duty_percent ?? null) : null, specificDuty: !!t?.line?.duty_specific }; }),
      });
      return { lines, valuation: { incoterm, currency, freight: v?.freight ?? null, insurance: v?.insurance ?? null, other_costs: v?.other_costs ?? null, other_note: v?.other_note ?? null, exchange_rate: v?.exchange_rate ?? null, rate_source: v?.rate_source ?? null, rate_date: v?.rate_date ?? null }, estimate: result,
        tariff: tariffs.map((t, i) => ({ line_no: lines[i]!.line_no, status: t?.status ?? null, edition: t?.edition?.name ?? null, legacy: t?.edition?.legacy ?? false, rate_note: t?.rate_note ?? null, description: t?.line?.description_en ?? null, prohibited: t?.line?.is_prohibited ?? false })), rules: rules.status === 'ok' ? { status: 'ok' } : { status: 'no_rules', message: rules.message } };
    });
  }

  /** What the invoice's reading found as goods lines, to confirm and save. Nothing is saved. */
  @Need('job.view')
  @Get('jobs/:id/declaration/lines/from-invoice')
  fromInvoice(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.tx(req, (tx) => linesFromInvoice(tx, id)); }

  @Need('job.work')
  @Put('jobs/:id/declaration/lines')
  async saveLines(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Lines, body, messagesOnly);
    const actor = workflowActor(req);
    try { return await this.tx(req, (tx) => replaceLines(tx, actor, id, b.lines)); } catch (e) { return workflowHttpError(e); }
  }

  @Need('job.work')
  @Put('jobs/:id/declaration/valuation')
  async saveValuation(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Valuation, body, messagesOnly);
    const actor = workflowActor(req);
    try { return await this.tx(req, (tx) => setValuation(tx, actor, id, b)); } catch (e) { return workflowHttpError(e); }
  }
}
