import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res, ServiceUnavailableException, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { getJob, PdfEngineMissing, quotePdfData, rates, renderQuotePdf, WorkflowError } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { mayViewMargin } from '../../common/margin.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

const UPLOAD = { limits: { fileSize: 12 * 1024 * 1024 } };
type Upload = { buffer: Buffer; originalname: string } | undefined;
const Json = <T,>(v: unknown, schema: z.ZodType<T>, what: string): T => {
  try { return schema.parse(typeof v === 'string' ? JSON.parse(v) : v ?? {}); } catch { throw new BadRequestException(`${what} is not valid.`); }
};
const Mapping = z.record(z.string(), z.number().int().min(0).max(59));
const Defaults = z.object({ mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullish(), currency: z.string().max(3).nullish(), basis: z.string().max(30).nullish(), section: z.string().max(20).nullish() }).strict();
const Meta = z.object({ partner_id: z.string().uuid(), name: z.string().max(120), label: z.string().max(60), kind: z.enum(['contract', 'spot']).default('contract'), source_note: z.string().max(300).nullish(), valid_from: z.string().max(10).nullish(), valid_to: z.string().max(10).nullish(), currency: z.string().max(3).nullish() }).strict();
const RuleBody = z.object({ client_id: z.string().uuid().nullish(), partner_id: z.string().uuid().nullish(), mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullish(), origin_country: z.string().max(2).nullish(), origin_port: z.string().max(100).nullish(), destination_country: z.string().max(2).nullish(), destination_port: z.string().max(100).nullish(), margin_pct: z.number().min(0).lt(100), note: z.string().max(300).nullish() }).strict();
const Branding = z.object({ brand_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullish(), brand_name_ar: z.string().max(160).nullish(), brand_contact: z.string().max(300).nullish(), quote_terms_en: z.string().max(2000).nullish(), quote_terms_ar: z.string().max(2000).nullish() }).strict();

/**
 * Quotes: the company's own rate sheets (import wizard), the quotes built from them, margin rules (for people who may see margins), the archive and win rate, the branded PDF,
 * and the branding that PDF uses. Nothing here sends a message; follow-up drafts and the quotation itself go out only through a person's Send (the ApprovalGate).
 */
@InModule('quotes')
@Controller()
export class RatesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private run<T>(req: AuthedRequest, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.deps.db, req.tenantId, fn).catch(workflowHttpError); }
  private async salesOnly(req: AuthedRequest, perm = 'rates.import') {
    const s = req.session;
    if (!s || !(s.functions.includes('sales') || ['owner', 'manager', 'sales_manager', 'sales_coordinator'].includes(s.role))) { await recordDenial(this.deps, req, perm, { reason: 'not_sales' }); throw new ForbiddenException('Rates are managed by Sales.'); }
  }
  private file(f: Upload) { if (!f) throw new BadRequestException('Choose a file.'); return f; }

  // ── the import wizard ──
  @Need('rates.import')
  @Post('rates/import/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  async preview(@Req() req: AuthedRequest, @UploadedFile() file: Upload, @Body() body: Record<string, string>) {
    await this.salesOnly(req);
    const f = this.file(file);
    const dataset = body.dataset === 'surcharges' ? 'surcharges' : 'rates';
    try {
      const sheets = await rates.sheetNames(f.buffer, f.originalname);
      const t = await rates.parseRateTable(f.buffer, f.originalname, body.sheet || null);
      return { sheets, sheet: t.sheet, headers: t.headers, sample: t.rows.slice(0, 5), rows: t.rows.length, suggested: rates.suggestMapping(dataset, t.headers), fields: rates.FIELDS[dataset] };
    } catch (e) { return workflowHttpError(e); }
  }

  private async report(f: NonNullable<Upload>, body: Record<string, string>, now: Date, req?: AuthedRequest) {
    const ports = req ? await withTenant(this.deps.db, req.tenantId, (tx) => rates.loadPortResolver(tx)) : undefined;
    const dataset = body.dataset === 'surcharges' ? 'surcharges' : 'rates';
    const t = await rates.parseRateTable(f.buffer, f.originalname, body.sheet || null);
    const mapping = Json(body.mapping, Mapping, 'The column choices');
    const defaults = Json(body.defaults, Defaults, 'The sheet defaults') as rates.Defaults;
    const today = now.toISOString().slice(0, 10);
    return dataset === 'rates' ? { dataset, r: rates.validateRates(t, mapping, defaults, today, ports) } : { dataset, r: rates.validateSurcharges(t, mapping, defaults, today, ports) };
  }

  /** The validation report for every row, before anything is saved. */
  @Need('rates.import')
  @Post('rates/import/validate')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  async validate(@Req() req: AuthedRequest, @UploadedFile() file: Upload, @Body() body: Record<string, string>) {
    await this.salesOnly(req);
    try {
      const { r } = await this.report(this.file(file), body, this.deps.now(), req);
      return { ports: r.ports, dataset: r.dataset, total: r.total, ok: r.ok, warn: r.warn, skip: r.skip, problems: r.problems, rows: r.rows.filter((x) => x.status !== 'ok').slice(0, 300), sample: r.accepted.slice(0, 5) };
    } catch (e) { return workflowHttpError(e); }
  }

  @Need('rates.import')
  @Post('rates/import/commit')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD))
  async commit(@Req() req: AuthedRequest, @UploadedFile() file: Upload, @Body() body: Record<string, string>) {
    await this.salesOnly(req);
    const f = this.file(file);
    try {
      const { dataset, r } = await this.report(f, body, this.deps.now(), req);
      if (dataset === 'surcharges') {
        const sheetId = z.string().uuid().parse(body.sheet_id);
        return { dataset, ...(await rates.commitSurcharges(this.deps.db, req.tenantId, sheetId, r as rates.Report<rates.SurchargeRow>, req.actor)), skipped: r.skip };
      }
      const m = Json(body.meta, Meta, 'The sheet details');
      return { dataset, ...(await rates.commitRates(this.deps.db, req.tenantId, { partnerId: m.partner_id, name: m.name, label: m.label, kind: m.kind ?? 'contract', sourceNote: m.source_note, validFrom: m.valid_from, validTo: m.valid_to, currency: m.currency }, r as rates.Report<rates.RateRow>, f.buffer, req.actor)), skipped: r.skip };
    } catch (e) { return workflowHttpError(e); }
  }

  @Need('rates.import')
  @Get('rates/sheets')
  async sheets(@Req() req: AuthedRequest) {
    await this.salesOnly(req);
    return this.run(req, async (tx) => (await tx.query(
      `SELECT s.id, s.name, s.label, s.kind, s.status, p.name AS partner, s.partner_id, to_char(s.valid_from, 'YYYY-MM-DD') AS valid_from, COALESCE(to_char(s.valid_to, 'YYYY-MM-DD'), (SELECT to_char(max(valid_to), 'YYYY-MM-DD') FROM rate_line l WHERE l.sheet_id = s.id)) AS ends,
              s.rate_rows, s.surcharge_rows, s.uploaded_by, s.uploaded_at, (SELECT count(DISTINCT (origin_key, destination_key)) FROM rate_line l WHERE l.sheet_id = s.id)::int AS lanes
       FROM rate_sheet s JOIN freight_partner p ON p.id = s.partner_id ORDER BY s.status, s.uploaded_at DESC`)).rows);
  }

  /** The company's rate settings, with the defaults shown when none was ever set (the air rounding step 0.5 kg, the break comparison on, the divisor 6000, the expiry warning). */
  @Need('rates.import')
  @Get('rates/settings')
  async getSettings(@Req() req: AuthedRequest) {
    await this.salesOnly(req);
    return this.run(req, async (tx) => {
      const r = (await tx.query(`SELECT rate_expiry_warn_days, volumetric_divisor, air_round_up_kg::float8 AS air_round_up_kg, air_compare_next_break FROM company_setting`)).rows[0];
      return { rate_expiry_warn_days: r?.rate_expiry_warn_days ?? null, volumetric_divisor: r?.volumetric_divisor ?? 6000, air_round_up_kg: r?.air_round_up_kg ?? 0.5, air_compare_next_break: r?.air_compare_next_break ?? true };
    });
  }

  @Need('rates.import')
  @Post('rates/settings')
  @HttpCode(200)
  async settings(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.salesOnly(req);
    // rate_expiry_warn_days: how early an expiring contract rate is flagged. volumetric_divisor: cm3 per kg for air volumetric weight (default 6000).
    // air_round_up_kg: the air chargeable weight is rounded UP to a multiple of this (default 0.5; 0 is off). air_compare_next_break: charge at a higher break when it costs less (default on). Any of them.
    const b = parse(z.object({
      rate_expiry_warn_days: z.number().int().min(0).max(365).optional(), volumetric_divisor: z.number().int().min(1000).max(20000).optional(),
      air_round_up_kg: z.number().min(0).max(100).multipleOf(0.001).optional(), air_compare_next_break: z.boolean().optional(),
    }).strict().refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Give rate_expiry_warn_days, volumetric_divisor, air_round_up_kg or air_compare_next_break.' }), body, messagesOnly);
    await this.run(req, async (tx) => {
      for (const col of ['rate_expiry_warn_days', 'volumetric_divisor', 'air_round_up_kg', 'air_compare_next_break'] as const) {
        if (b[col] === undefined) continue;
        await tx.query(`INSERT INTO company_setting (tenant_id, ${col}, updated_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id) DO UPDATE SET ${col} = EXCLUDED.${col}, updated_at = now(), updated_by = EXCLUDED.updated_by`, [b[col], req.actor]);
        await audit(tx, { actor: req.actor, action: `settings.${col}`, entity: 'settings', entityId: null, data: { [col]: b[col] } });
      }
    });
    return b;
  }

  // ── building a quote from the sheets ──
  @Need('job.work')
  @Post('jobs/:id/quotes/build-from-sheets')
  @HttpCode(200)
  async build(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return this.run(req, async (tx) => {
      const job = (await tx.query(`SELECT * FROM job WHERE id = $1`, [id])).rows[0];
      if (!job) throw new NotFoundException('Not found.');
      if (job.current_department !== 'sales' || job.status !== 'open') throw new WorkflowError('conflict', 'This job is not in Sales.');
      const r = await rates.buildQuotesFromSheets(tx, actor, job, this.deps.now());
      return { created: r.created, notes: r.notes, ports: r.ports, skipped: r.skipped, options: r.options.map((o) => ({ partner: o.partnerName, air: o.air ?? null, sheet: `${o.sheetName} (${o.sheetLabel})`, carrier: o.carrier, currency: o.currency, total: o.freightAllIn, valid_until: o.validUntil, transit_days: o.transitDays, lines: o.lines, warnings: o.warnings })) };
    });
  }

  // ── ports: UN/LOCODE, and the company's own aliases (a person confirms each) ──
  @Need('job.view')
  @Get('ports/resolve')
  async resolvePort(@Req() req: AuthedRequest, @Query('q') q?: string, @Query('country') country?: string) {
    return this.run(req, async (tx) => (await rates.loadPortResolver(tx)).resolve(q ?? '', country ?? null));
  }
  @Need('job.view')
  @Get('ports/aliases')
  aliases(@Req() req: AuthedRequest) { return this.run(req, (tx) => rates.listPortAliases(tx)); }

  /** A person says what a name means: it is saved as the company's alias, and matches automatically from then on. Sales, Operations and the Owner/Managers. */
  @Need('job.work')
  @Post('ports/aliases')
  @HttpCode(200)
  async addAlias(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new ForbiddenException('Only a person can confirm a port.');
    const b = parse(z.object({ alias: z.string().trim().min(2).max(120), code: z.string().trim().max(5) }).strict(), body, messagesOnly);
    return this.run(req, (tx) => rates.savePortAlias(tx, req.actor, b.alias, b.code));
  }
  @Need('job.work')
  @Post('ports/aliases/remove')
  @HttpCode(200)
  async removeAlias(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ alias: z.string().trim().min(1).max(120) }).strict(), body, messagesOnly);
    await this.run(req, (tx) => rates.deletePortAlias(tx, req.actor, b.alias));
    return { ok: true };
  }

  // ── margin rules (only for people who may see margins) ──
  private async needMargin(req: AuthedRequest) { if (!(await mayViewMargin(this.deps, req))) { await recordDenial(this.deps, req, 'margin.view', { reason: 'margin_rules' }); throw new NotFoundException('Not found.'); } }

  @Need('margin.view')
  @Get('margin-rules')
  async marginRules(@Req() req: AuthedRequest) { await this.needMargin(req); return this.run(req, (tx) => rates.listMarginRules(tx)); }

  @Need('margin.manage')
  @Post('margin-rules')
  @HttpCode(200)
  async addRule(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.needMargin(req);
    const b = parse(RuleBody, body, messagesOnly);
    return { id: await this.run(req, (tx) => rates.addMarginRule(tx, req.actor, { clientId: b.client_id, partnerId: b.partner_id, mode: b.mode, originCountry: b.origin_country, originPort: b.origin_port, destinationCountry: b.destination_country, destinationPort: b.destination_port, marginPct: b.margin_pct, note: b.note })) };
  }

  @Need('margin.manage')
  @Post('margin-rules/:id/active')
  @HttpCode(200)
  async ruleActive(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.needMargin(req);
    const b = parse(z.object({ active: z.boolean() }).strict(), body, messagesOnly);
    await this.run(req, (tx) => rates.setMarginRuleActive(tx, req.actor, id, b.active));
    return { ok: true };
  }

  // ── the archive and the win rate ──
  @Need('job.view')
  @Get('quotes/archive')
  async archive(@Req() req: AuthedRequest, @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string) {
    const s = req.session;
    if (!s || !(s.functions.includes('sales') || ['owner', 'manager', 'sales_manager', 'sales_coordinator', 'finance', 'viewer'].includes(s.role))) throw new NotFoundException('Not found.');
    const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const withMargin = await mayViewMargin(this.deps, req);
    return this.run(req, (tx) => rates.archive(tx, { from: day(from), to: day(to), status: ['accepted', 'rejected', 'expired'].includes(status ?? '') ? status : undefined, withMargin }));
  }

  // ── the quotation as a PDF, and the branding it uses ──
  @Need('job.view')
  @Get('jobs/:id/quote.pdf')
  async pdf(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const actor = workflowActor(req);
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job) throw new NotFoundException('Not found.');
    const data = await this.run(req, (tx) => quotePdfData(tx, id, this.deps.now()));
    let bytes: Buffer;
    try { bytes = await renderQuotePdf(data); } catch (e) { if (e instanceof PdfEngineMissing) throw new ServiceUnavailableException(e.message); throw e; }
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'quote.pdf_made', entity: 'job', entityId: id, data: { version: data.quote.version } }));
    res.set({ 'content-type': 'application/pdf', 'content-disposition': `inline; filename="quotation-${data.quote.reference}-v${data.quote.version}.pdf"`, 'cache-control': 'no-store' });
    return new StreamableFile(bytes);
  }

  @Need('team.manage')
  @Get('settings/branding')
  async getBranding(@Req() req: AuthedRequest) {
    return this.run(req, async (tx) => { const r = (await tx.query(`SELECT brand_color, brand_name_ar, brand_contact, quote_terms_en, quote_terms_ar, brand_logo_type, brand_logo IS NOT NULL AS has_logo FROM company_setting`)).rows[0] ?? {}; return r; });
  }

  @Need('team.manage')
  @Post('settings/branding')
  @HttpCode(200)
  async setBranding(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Branding, body, messagesOnly);
    await this.run(req, async (tx) => {
      await tx.query(`INSERT INTO company_setting (tenant_id, brand_color, brand_name_ar, brand_contact, quote_terms_en, quote_terms_ar, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)
        ON CONFLICT (tenant_id) DO UPDATE SET brand_color = EXCLUDED.brand_color, brand_name_ar = EXCLUDED.brand_name_ar, brand_contact = EXCLUDED.brand_contact, quote_terms_en = EXCLUDED.quote_terms_en, quote_terms_ar = EXCLUDED.quote_terms_ar, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [b.brand_color ?? null, b.brand_name_ar?.trim() || null, b.brand_contact?.trim() || null, b.quote_terms_en?.trim() || null, b.quote_terms_ar?.trim() || null, req.actor]);
      await audit(tx, { actor: req.actor, action: 'settings.branding', entity: 'settings', entityId: null, data: { color: b.brand_color ?? null } });
    });
    return { ok: true };
  }

  @Need('team.manage')
  @Post('settings/branding/logo')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 205_000 } }))
  async logo(@Req() req: AuthedRequest, @UploadedFile() file: Upload) {
    const f = this.file(file);
    const png = f.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), jpg = f.buffer[0] === 0xff && f.buffer[1] === 0xd8;
    if (!png && !jpg) throw new BadRequestException('The logo must be a PNG or JPEG image.');
    if (f.buffer.length > 204_800) throw new BadRequestException('The logo is over 200 KB. Use a smaller image.');
    await this.run(req, async (tx) => {
      await tx.query(`INSERT INTO company_setting (tenant_id, brand_logo, brand_logo_type, updated_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id) DO UPDATE SET brand_logo = EXCLUDED.brand_logo, brand_logo_type = EXCLUDED.brand_logo_type, updated_at = now(), updated_by = EXCLUDED.updated_by`, [f.buffer, png ? 'image/png' : 'image/jpeg', req.actor]);
      await audit(tx, { actor: req.actor, action: 'settings.brand_logo', entity: 'settings', entityId: null, data: { bytes: f.buffer.length } });
    });
    return { ok: true };
  }
}
