import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { audit, listCompanyAliases, saveCompanyAlias } from '@spot/kernel';
import { can } from '@spot/access';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

// Webmail providers: never a "company domain" (a stranger on the same provider is not inside the company).
export const PUBLIC_WEBMAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'zoho.com', 'yandex.com', 'qq.com', '163.com', 'hotmail.co.uk', 'outlook.sa', 'yahoo.co.uk']);

const FIELDS = {
  rfqVisibility: { col: 'rfq_visibility', schema: z.enum(['own_and_unassigned', 'all']) },
  commonMailboxAddress: { col: 'common_mailbox_address', schema: z.string().trim().toLowerCase().email().nullable() },
  unclaimedAlertHours: { col: 'unclaimed_alert_hours', schema: z.number().int().min(1).max(240) },
  workingDays: { col: 'working_days', schema: z.array(z.number().int().min(0).max(6)).max(7) },
  workingStart: { col: 'working_start', schema: z.string().regex(/^\d{2}:\d{2}$/) },
  workingEnd: { col: 'working_end', schema: z.string().regex(/^\d{2}:\d{2}$/) },
  timezone: { col: 'timezone', schema: z.string().min(3).max(60) },
  defaultMarginPct: { col: 'default_margin_pct', schema: z.number().min(0).lt(100) },
  rfqWaitHours: { col: 'rfq_wait_hours', schema: z.number().int().min(1).max(720) },
  minMarginPct: { col: 'min_margin_pct', schema: z.object(Object.fromEntries(['FCL', 'LCL', 'AIR', 'FTL', 'LTL'].map((m) => [m, z.number().min(0).lt(100).nullable().optional()]))).strict() },
  quoteCurrency: { col: 'quote_currency', schema: z.string().regex(/^[A-Z]{3}$/) },
  quoteValidDays: { col: 'quote_valid_days', schema: z.number().int().min(1).max(365) },
  fxMaxAgeDays: { col: 'fx_max_age_days', schema: z.number().int().min(1).max(365) },
  volumetricDivisor: { col: 'volumetric_divisor', schema: z.number().int().min(1000).max(20000) },
  imageReadsPerDay: { col: 'image_reads_per_day', schema: z.number().int().min(0).max(1000) },
  sanctionsMaxAgeDays: { col: 'sanctions_max_age_days', schema: z.number().int().min(1).max(365) },
  coordinatorsMayClear: { col: 'coordinators_may_clear', schema: z.boolean() },
  blockedCountries: { col: 'blocked_countries', schema: z.array(z.string().regex(/^[A-Z]{2}$/)).max(300) },
  mfaRequired: { col: 'mfa_required', schema: z.boolean() },
  mailViaGateway: { col: 'mail_via_gateway', schema: z.boolean() },
  // payment terms: OPTIONAL, off by default (the policy fields are the company's; a customer's own terms are on the customer record)
  // Aqeel (the assistant): on or off, the daily caps per person, and how long conversations are kept
  aqeelEnabled: { col: 'aqeel_enabled', schema: z.boolean() },
  aqeelDailyQuestions: { col: 'aqeel_daily_questions', schema: z.number().int().min(0).max(1000) },
  aqeelDailyUsd: { col: 'aqeel_daily_usd', schema: z.number().min(0).max(100) },
  aqeelRetentionDays: { col: 'aqeel_retention_days', schema: z.number().int().min(1).max(365) },
  paymentTermsEnabled: { col: 'payment_terms_enabled', schema: z.boolean() },
  paymentTermsStandardDays: { col: 'payment_terms_standard_days', schema: z.array(z.number().int().min(0).max(365)).min(1).max(40).transform((a) => [...new Set(a)].sort((x, y) => x - y)) },
  paymentTermsNewCustomer: { col: 'payment_terms_new_customer', schema: z.enum(['advance', 'on_delivery', 'credit']) },
  paymentTermsMaxDays: { col: 'payment_terms_max_days', schema: z.number().int().min(0).max(365) },
  creditCostPctPer30: { col: 'credit_cost_pct_per_30', schema: z.number().gt(0).max(100).nullable() },
} as const;
type Field = keyof typeof FIELDS;

const patchSchema = z.object(Object.fromEntries(Object.entries(FIELDS).map(([k, v]) => [k, (v.schema as z.ZodTypeAny).optional()]))).strict();

/** `owner`: the Owner always gets the payment-terms policy (to edit it while the switch is off); everyone else gets it only while the switch is on. */
export async function readSettings(db: Deps['db'], tenantId: string, o: { owner?: boolean } = {}) {
  return withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(`SELECT s.*, c.name AS company_name, c.country AS company_country FROM company_setting s JOIN company c ON c.id = s.tenant_id`)).rows[0];
    if (!s) throw notFound();
    const domains = (await tx.query(`SELECT id, domain FROM company_domain ORDER BY domain`)).rows;
    const holidays = (await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, note FROM company_holiday ORDER BY day`)).rows;
    return {
      company: { name: s.company_name, country: s.company_country },
      rfqVisibility: s.rfq_visibility, commonMailboxAddress: s.common_mailbox_address, unclaimedAlertHours: s.unclaimed_alert_hours,
      workingDays: s.working_days, workingStart: String(s.working_start).slice(0, 5), workingEnd: String(s.working_end).slice(0, 5), timezone: s.timezone,
      defaultMarginPct: s.default_margin_pct, minMarginPct: s.min_margin_pct ?? {}, rfqWaitHours: s.rfq_wait_hours, quoteCurrency: s.quote_currency, quoteValidDays: s.quote_valid_days,
      fxMaxAgeDays: s.fx_max_age_days, volumetricDivisor: s.volumetric_divisor, imageReadsPerDay: s.image_reads_per_day, paymentTermsEnabled: s.payment_terms_enabled,
      ...(s.payment_terms_enabled || o.owner ? { paymentTermsStandardDays: s.payment_terms_standard_days, paymentTermsNewCustomer: s.payment_terms_new_customer, paymentTermsMaxDays: s.payment_terms_max_days, creditCostPctPer30: s.credit_cost_pct_per_30 != null ? Number(s.credit_cost_pct_per_30) : null } : {}),
      aqeelEnabled: s.aqeel_enabled, aqeelDailyQuestions: s.aqeel_daily_questions, aqeelDailyUsd: Number(s.aqeel_daily_usd), aqeelRetentionDays: s.aqeel_retention_days,
      sanctionsMaxAgeDays: s.sanctions_max_age_days, coordinatorsMayClear: s.coordinators_may_clear,
      blockedCountries: s.blocked_countries, mfaRequired: s.mfa_required, mailViaGateway: s.mail_via_gateway, domains, holidays,
    };
  });
}

@Controller('settings')
export class SettingsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  get(@Req() req: AuthedRequest) { return readSettings(this.deps.db, req.tenantId, { owner: req.session.role === 'owner' }); }

  @Patch()
  async patch(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (req.session.role !== 'owner') throw forbidden('Only the Owner can change settings.');
    const p = parse(patchSchema, body) as Partial<Record<Field, unknown>>;
    const keys = Object.keys(p) as Field[];
    if (!keys.length) return readSettings(this.deps.db, req.tenantId, { owner: true });
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const before = (await tx.query(`SELECT * FROM company_setting`)).rows[0];
      const sets = keys.map((k, i) => `${FIELDS[k].col} = $${i + 1}`);
      await tx.query(`UPDATE company_setting SET ${sets.join(', ')}, updated_at = now(), updated_by = $${keys.length + 1}`, [...keys.map((k) => p[k]), req.actor]);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of keys) changes[k] = { from: before[FIELDS[k].col], to: p[k] };
      await audit(tx, { actor: req.actor, action: 'settings.changed', entity: 'settings', data: changes });
    });
    return readSettings(this.deps.db, req.tenantId, { owner: true });
  }

  @Post('domains')
  async addDomain(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (req.session.role !== 'owner') throw forbidden('Only the Owner can change company domains.');
    const { domain } = parse(z.object({ domain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a domain such as company.com.') }), body);
    if (PUBLIC_WEBMAIL.has(domain)) throw new Coded(422, 'public_domain', `${domain} is a public mail provider. Anyone can have an address there, so it cannot count as inside your company.`);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1) ON CONFLICT DO NOTHING RETURNING id`, [domain]);
      if (!r.rowCount) throw new Coded(409, 'exists', 'That domain is already listed.');
      await audit(tx, { actor: req.actor, action: 'settings.domain_added', entity: 'company_domain', entityId: r.rows[0].id, data: { domain } });
      return { id: r.rows[0].id, domain };
    });
  }

  @Delete('domains/:id')
  async removeDomain(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (req.session.role !== 'owner') throw forbidden('Only the Owner can change company domains.');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`DELETE FROM company_domain WHERE id = $1 RETURNING domain`, [id]);
      if (!r.rowCount) throw notFound();
      await audit(tx, { actor: req.actor, action: 'settings.domain_removed', entity: 'company_domain', entityId: id, data: { domain: r.rows[0].domain } });
      return { ok: true };
    });
  }

  @Put('holidays')
  async holidays(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (req.session.role !== 'owner') throw forbidden('Only the Owner can change holidays.');
    const list = parse(z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().max(200).optional() })).max(400), body);
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`DELETE FROM company_holiday`);
      for (const h of list) await tx.query(`INSERT INTO company_holiday (tenant_id, day, note) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [h.day, h.note ?? null]);
      await audit(tx, { actor: req.actor, action: 'settings.holidays_replaced', entity: 'settings', data: { count: list.length } });
    });
    return readSettings(this.deps.db, req.tenantId);
  }

  /** The company's place aliases: what people write for a place, and the place it means. Everyone signed in may read; the Owner edits. */
  @Get('aliases')
  async aliases(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ aliases: await listCompanyAliases(tx) }));
  }

  @Post('aliases')
  async addAlias(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'alias.manage')) throw forbidden('Only the Owner can change place aliases.');
    const b = parse(z.object({ written: z.string().trim().min(2).max(120), locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/, 'A place code is two letters then three, for example QAHMD.') }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await saveCompanyAlias(tx, b.written, b.locode, req.actor, 'manual').catch((e: unknown) => { throw new Coded(422, 'unknown_place', e instanceof Error ? e.message : 'Unknown place.'); });
      await audit(tx, { actor: req.actor, action: 'settings.alias_saved', entity: 'company_port_alias', data: { alias: r.aliasNorm, locode: r.locode } });
      return r;
    });
  }

  @Delete('aliases/:id')
  async removeAlias(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!can(req.session, 'alias.manage')) throw forbidden('Only the Owner can change place aliases.');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`DELETE FROM company_port_alias WHERE id = $1 RETURNING alias_norm, locode, source`, [id]);
      if (!r.rowCount) throw notFound();
      await audit(tx, { actor: req.actor, action: 'settings.alias_removed', entity: 'company_port_alias', entityId: id, data: r.rows[0] });
      return { ok: true };
    });
  }
}

const ruleSchema = z.array(z.object({
  mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullable().optional(), originCountry: z.string().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(), destCountry: z.string().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(),
  cargoType: z.enum(['dangerous_goods', 'reefer', 'out_of_gauge']).nullable().optional(), assigneeId: z.string().uuid(), enabled: z.boolean().optional(),
})).max(100);

/** Lane rules: optional, the Owner sets them; the first match by position decides who gets a new RFQ. */
@Controller('settings/assignment-rules')
export class AssignmentRulesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async list(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({
      rules: (await tx.query(`SELECT r.position, r.mode, r.origin_country AS "originCountry", r.dest_country AS "destCountry", r.cargo_type AS "cargoType", r.assignee_id AS "assigneeId", r.enabled, u.display_name AS "assigneeName"
                              FROM assignment_rule r LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id ORDER BY r.position`)).rows,
    }));
  }

  @Put()
  async replace(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'settings.manage')) throw forbidden('Only the Owner can change assignment rules.');
    const rules = parse(ruleSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      for (const r of rules) if (!(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active'`, [r.assigneeId])).rowCount) throw new Coded(422, 'unknown_user', 'Choose an active person for every rule.');
      await tx.query(`DELETE FROM assignment_rule`);
      let i = 0;
      for (const r of rules) await tx.query(`INSERT INTO assignment_rule (tenant_id, position, mode, origin_country, dest_country, cargo_type, assignee_id, enabled) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)`, [++i, r.mode ?? null, r.originCountry ?? null, r.destCountry ?? null, r.cargoType ?? null, r.assigneeId, r.enabled ?? true]);
      await audit(tx, { actor: req.actor, action: 'settings.assignment_rules_replaced', entity: 'settings', data: { count: rules.length } });
      return { ok: true, count: rules.length };
    });
  }
}
