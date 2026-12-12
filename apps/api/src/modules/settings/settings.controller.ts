import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { isCountryCode, normaliseCountry, withTenant } from '@spot/db';
import { audit, listCompanyAliases, saveCompanyAlias, ONBOARDING_FIELDS, onboardingPatch, onboardingSets, onboardingWhoFor, type OnboardingWho } from '@spot/kernel';
import { can } from '@spot/access';
import { reconcileApprovals } from '@spot/quoting/approval';
import { assignmentProposals } from '@spot/intake/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

// Webmail providers: never a "company domain" (a stranger on the same provider is not inside the company).
export const PUBLIC_WEBMAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'zoho.com', 'yandex.com', 'qq.com', '163.com', 'hotmail.co.uk', 'outlook.sa', 'yahoo.co.uk']);

/**
 * The company's settings are split by who owns them (docs/plans/ROLES.md section 8). Two lists with no field in common; each route refuses a field that belongs to the other (400, never silently dropped).
 *   POLICY (the Owner, policy.company): markup, when approval is needed, payment terms, quotation currency, the working calendar, waiting times, the blocked-country list.
 *   SYSTEM (the Admin, settings.system): the common mailbox address, security, caps, Aqeel on or off, the Managers switch, the partner-protection switches, the sanctions-list age.
 */
const POLICY_FIELDS = {
  unclaimedAlertHours: { col: 'unclaimed_alert_hours', schema: z.number().int().min(1).max(240) },
  workingDays: { col: 'working_days', schema: z.array(z.number().int().min(0).max(6)).max(7) },
  workingStart: { col: 'working_start', schema: z.string().regex(/^\d{2}:\d{2}$/) },
  workingEnd: { col: 'working_end', schema: z.string().regex(/^\d{2}:\d{2}$/) },
  timezone: { col: 'timezone', schema: z.string().min(3).max(60).refine((v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(v); } catch { return false; } }, 'That is not a time zone name (for example Asia/Qatar).') },
  defaultMarginPct: { col: 'default_margin_pct', schema: z.number().min(0).lt(100).nullable() },   // null clears it: no default markup (MARSA supplies none)
  rfqWaitHours: { col: 'rfq_wait_hours', schema: z.number().int().min(1).max(720) },
  minMarginPct: { col: 'min_margin_pct', schema: z.object(Object.fromEntries(['FCL', 'LCL', 'AIR', 'FTL', 'LTL'].map((m) => [m, z.number().min(0).lt(100).nullable().optional()]))).strict() },
  approvalMarkupPolicy: { col: 'approval_markup_policy', schema: z.enum(['none', 'below_minimum', 'always']) },
  approvalWaitHours: { col: 'approval_wait_hours', schema: z.number().int().min(1).max(240) },
  quoteCurrency: { col: 'quote_currency', schema: z.string().regex(/^[A-Z]{3}$/) },
  fxMaxAgeDays: { col: 'fx_max_age_days', schema: z.number().int().min(1).max(365) },
  volumetricDivisor: { col: 'volumetric_divisor', schema: z.number().int().min(1000).max(20000) },
  blockedCountries: { col: 'blocked_countries', schema: z.array(z.string().regex(/^[A-Z]{2}$/).refine((c) => isCountryCode(c), 'That is not a country code (two letters, for example IR).')).max(300).transform((a) => [...new Set(a)].sort()) },   // the Owner's own list (decision 21); the product ships none
  // payment terms: OPTIONAL, off by default (the policy fields are the company's; a customer's own terms are on the customer record)
  paymentTermsEnabled: { col: 'payment_terms_enabled', schema: z.boolean() },
  paymentTermsStandardDays: { col: 'payment_terms_standard_days', schema: z.array(z.number().int().min(0).max(365)).min(1).max(40).transform((a) => [...new Set(a)].sort((x, y) => x - y)) },
  paymentTermsMaxDays: { col: 'payment_terms_max_days', schema: z.number().int().min(0).max(365) },
  // round 4.4 (decision 67; the owner's order): "Prices on WhatsApp", off by default. On, a Manager may approve or decline by button on the staff line and money figures may appear in an answer there.
  whatsappPricesEnabled: { col: 'whatsapp_prices_enabled', schema: z.boolean() },
} as const;
const SYSTEM_FIELDS = {
  commonMailboxAddress: { col: 'common_mailbox_address', schema: z.string().trim().toLowerCase().email().nullable() },
  imageReadsPerDay: { col: 'image_reads_per_day', schema: z.number().int().min(0).max(1000) },
  sendHourlyCap: { col: 'send_hourly_cap', schema: z.number().int().min(1).max(500) },
  sanctionsMaxAgeDays: { col: 'sanctions_max_age_days', schema: z.number().int().min(1).max(365) },
  mfaRequired: { col: 'mfa_required', schema: z.boolean() },
  mailViaGateway: { col: 'mail_via_gateway', schema: z.boolean() },
  // Aqeel (the assistant): on (the default) or off, the daily caps per person, and how long conversations are kept. The counts are the Admin's too.
  aqeelEnabled: { col: 'aqeel_enabled', schema: z.boolean() },
  aqeelDailyQuestions: { col: 'aqeel_daily_questions', schema: z.number().int().min(0).max(1000) },
  aqeelDailyUsd: { col: 'aqeel_daily_usd', schema: z.number().min(0).max(100) },
  aqeelRetentionDays: { col: 'aqeel_retention_days', schema: z.number().int().min(1).max(365) },
  managersEnabled: { col: 'managers_enabled', schema: z.boolean() },
  partnerProtectionEnabled: { col: 'partner_protection_enabled', schema: z.boolean() },
  protectionCaseNewCustomer: { col: 'protection_case_new_customer', schema: z.boolean() },
  protectionCaseNewPartner: { col: 'protection_case_new_partner', schema: z.boolean() },
} as const;
type Fields = Record<string, { col: string; schema: z.ZodTypeAny }>;
const schemaOf = (f: Fields) => z.object(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.schema.optional()]))).strict();
const policySchema = schemaOf(POLICY_FIELDS);
const systemSchema = schemaOf(SYSTEM_FIELDS);

/**
 * What a person gets back: the company name and working calendar for everyone; the Owner's policy group for the Owner and for coordinators (they work with it: read only);
 * the Admin's system group for the Admin only. The Admin never receives a markup, a payment-terms or a margin field. `owner`: the payment-terms policy is always sent to the
 * Owner (to edit it while the switch is off); others get it only while the switch is on.
 */
export async function readSettings(db: Deps['db'], tenantId: string, o: { policy?: boolean; policyEdit?: boolean; system?: boolean } = {}) {
  return withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(`SELECT s.*, c.name AS company_name, c.country AS company_country FROM company_setting s JOIN company c ON c.id = s.tenant_id`)).rows[0];
    if (!s) throw notFound();
    const holidays = (await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, note FROM company_holiday ORDER BY day`)).rows;
    const policy = o.policy ? {
      defaultMarginPct: s.default_margin_pct == null ? null : Number(s.default_margin_pct), minMarginPct: s.min_margin_pct ?? {}, approvalMarkupPolicy: s.approval_markup_policy, approvalWaitHours: s.approval_wait_hours,
      unclaimedAlertHours: s.unclaimed_alert_hours, rfqWaitHours: s.rfq_wait_hours, quoteCurrency: s.quote_currency,
      fxMaxAgeDays: s.fx_max_age_days, volumetricDivisor: s.volumetric_divisor, paymentTermsEnabled: s.payment_terms_enabled, blockedCountries: s.blocked_countries,
      ...(s.payment_terms_enabled || o.policyEdit ? { paymentTermsStandardDays: s.payment_terms_standard_days, paymentTermsMaxDays: s.payment_terms_max_days } : {}),
      whatsappPricesEnabled: s.whatsapp_prices_enabled === true,
      holidays, canEditPolicy: !!o.policyEdit,
    } : {};
    const system = o.system ? {
      commonMailboxAddress: s.common_mailbox_address, imageReadsPerDay: s.image_reads_per_day, sendHourlyCap: s.send_hourly_cap, sanctionsMaxAgeDays: s.sanctions_max_age_days,
      mfaRequired: s.mfa_required, mailViaGateway: s.mail_via_gateway,
      aqeelEnabled: s.aqeel_enabled, aqeelDailyQuestions: s.aqeel_daily_questions, aqeelDailyUsd: Number(s.aqeel_daily_usd), aqeelRetentionDays: s.aqeel_retention_days,
      managersEnabled: s.managers_enabled, partnerProtectionEnabled: s.partner_protection_enabled, protectionCaseNewCustomer: s.protection_case_new_customer, protectionCaseNewPartner: s.protection_case_new_partner,
      domains: (await tx.query(`SELECT id, domain FROM company_domain ORDER BY domain`)).rows, canEditSystem: true,
    } : {};
    return {
      company: { name: s.company_name, country: s.company_country },
      workingDays: s.working_days, workingStart: String(s.working_start).slice(0, 5), workingEnd: String(s.working_end).slice(0, 5), timezone: s.timezone,
      ...policy, ...system,
    };
  });
}

@Controller('settings')
export class SettingsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private read(req: AuthedRequest) {
    const policyEdit = can(req.session, 'policy.company');
    return readSettings(this.deps.db, req.tenantId, { policy: policyEdit || can(req.session, 'rfq.work'), policyEdit, system: can(req.session, 'settings.system') });
  }

  @Get()
  get(@Req() req: AuthedRequest) { return this.read(req); }

  /** One PATCH for one group of fields: the fields are checked against that group's list, and each change is audited with its before and after. */
  private async patchFields(req: AuthedRequest, body: unknown, fields: Fields, schema: z.ZodTypeAny, action: string, other: Fields) {
    const stray = Object.keys((body ?? {}) as Record<string, unknown>).filter((k) => k in other);
    if (stray.length) throw new Coded(400, 'wrong_group', `${stray.join(', ')} ${stray.length === 1 ? 'is' : 'are'} set elsewhere, not here.`);
    const p = parse(schema, body) as Record<string, unknown>;
    const keys = Object.keys(p);
    if (!keys.length) return;
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (typeof p.quoteCurrency === 'string' && !(await tx.query(`SELECT 1 FROM ref_currency WHERE code = $1`, [p.quoteCurrency])).rowCount) throw new Coded(400, 'invalid', 'That is not a currency code (three letters, for example USD).');
      const before = (await tx.query(`SELECT * FROM company_setting`)).rows[0];
      const sets = keys.map((k, i) => `${fields[k]!.col} = $${i + 1}`);
      await tx.query(`UPDATE company_setting SET ${sets.join(', ')}, updated_at = now(), updated_by = $${keys.length + 1}`, [...keys.map((k) => p[k]), req.actor]);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of keys) changes[k] = { from: before[fields[k]!.col], to: p[k] };
      await audit(tx, { actor: req.actor, action, entity: 'settings', data: changes });
      // Managers switched off: every request waiting for a manager is cancelled, and the coordinators go on under the no-manager rules
      if ('managersEnabled' in p) await reconcileApprovals(tx, { actor: req.actor, now: this.deps.now() });
    });
  }

  /** The Owner's policy. */
  @Patch('policy')
  async patchPolicy(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'policy.company')) throw forbidden('Only the Owner can change company policy.');
    await this.patchFields(req, body, POLICY_FIELDS, policySchema, 'settings.policy_changed', SYSTEM_FIELDS);
    return this.read(req);
  }

  /** The Admin's system settings. */
  @Patch('system')
  async patchSystem(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'settings.system')) throw forbidden('Only the Admin can change system settings.');
    await this.patchFields(req, body, SYSTEM_FIELDS, systemSchema, 'settings.system_changed', POLICY_FIELDS);
    return this.read(req);
  }

  /** Which interview this person runs: the Admin's (technical set-up), the Owner's (policy), or both when the person holds both permissions (round 7.3). Nobody else has one. */
  private onboardingRole(req: AuthedRequest): OnboardingWho {
    const who = onboardingWhoFor({ system: can(req.session, 'settings.system'), policy: can(req.session, 'policy.company') });
    if (!who) throw forbidden('Only the Admin and the Owner have the set-up questions.');
    return who;
  }

  /** The state of the interview for this role: done or skipped (read from the audit log; no setting is added for it), and the current value of each setting it can set (for the confirm card). For a person with both sets: null until each set is done or skipped; done only when both are. */
  @Get('onboarding')
  async onboarding(@Req() req: AuthedRequest) {
    const role = this.onboardingRole(req);
    const sets = onboardingSets(role);
    const now = await this.read(req) as Record<string, unknown>;
    const { state, aqeel } = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const states: ('done' | 'skipped' | null)[] = [];
      for (const s of sets) {
        const r = (await tx.query(`SELECT action FROM audit_entry WHERE action = ANY($1) ORDER BY at DESC LIMIT 1`, [[`settings.onboarding_${s}_done`, `settings.onboarding_${s}_skipped`]])).rows[0];
        states.push(r ? (String(r.action).endsWith('_done') ? 'done' : 'skipped') : null);
      }
      const on = (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled === true;
      return { state: states.includes(null) ? null : states.every((x) => x === 'done') ? 'done' : 'skipped', aqeel: on };
    });
    // `aqeel`: whether the company has Aqeel switched on (the page is voiced by Aqeel when it is, a plain set-up page when it is not; the questions are the same)
    return { role, state, aqeel, current: Object.fromEntries(sets.flatMap((s) => ONBOARDING_FIELDS[s]).map((f) => [f, now[f] ?? null])) };
  }

  /**
   * The interview's answers. Without `confirmed: true` nothing is saved: the reply is the confirm card (what each answer would set, with the value it replaces). With it, the settings change is built HERE from the
   * answers (never taken from the browser), sent through the same field checks and audit as the existing Policy and System pages, and the interview is marked done. `skip: true` marks it skipped and saves nothing.
   * A person with both sets: the Admin's fields go through the System route and the Owner's through the Policy route, each set is marked on its own.
   */
  @Post('onboarding') @HttpCode(200)
  async answerOnboarding(@Req() req: AuthedRequest, @Body() body: unknown) {
    const role = this.onboardingRole(req);
    const sets = onboardingSets(role);
    const b = parse(z.object({ answers: z.record(z.string(), z.string().max(200)).optional(), confirmed: z.boolean().optional(), skip: z.boolean().optional() }).strict(), body);
    const mark = (set: string, kind: 'done' | 'skipped', data: Record<string, unknown>) => withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: `settings.onboarding_${set}_${kind}`, entity: 'settings', data }));
    if (b.skip) { for (const s of sets) await mark(s, 'skipped', {}); return { state: 'skipped' }; }
    const result = onboardingPatch(role, b.answers ?? {});
    if (result.problems.length) throw new Coded(400, 'invalid', result.problems.join('; '));
    const now = await this.read(req) as Record<string, unknown>;
    const card = result.set.map((s) => ({ ...s, from: now[s.field] ?? null }));
    if (!b.confirmed) return { state: 'preview', card };
    for (const s of sets) {
      const own = Object.fromEntries(Object.entries(result.patch).filter(([f]) => ONBOARDING_FIELDS[s].includes(f)));
      if (Object.keys(own).length) {
        if (s === 'admin') await this.patchFields(req, own, SYSTEM_FIELDS, systemSchema, 'settings.system_changed', POLICY_FIELDS);
        else await this.patchFields(req, own, POLICY_FIELDS, policySchema, 'settings.policy_changed', SYSTEM_FIELDS);
      }
    }
    for (const s of sets) await mark(s, 'done', { answered: Object.fromEntries(result.set.filter((x) => x.question.startsWith(`${s}.`)).map((x) => [x.question, x.answer])) });
    return { state: 'done', card };
  }

  @Post('domains')
  async addDomain(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'settings.system')) throw forbidden('Only the Admin can change company domains.');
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
    if (!can(req.session, 'settings.system')) throw forbidden('Only the Admin can change company domains.');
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
    if (!can(req.session, 'policy.company')) throw forbidden('Only the Owner can change holidays.');
    const list = parse(z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note: z.string().max(200).optional() })).max(400), body);
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await tx.query(`DELETE FROM company_holiday`);
      for (const h of list) await tx.query(`INSERT INTO company_holiday (tenant_id, day, note) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [h.day, h.note ?? null]);
      await audit(tx, { actor: req.actor, action: 'settings.holidays_replaced', entity: 'settings', data: { count: list.length } });
    });
    return this.read(req);
  }

  /** The company's place aliases: what people write for a place, and the place it means. Coordinators read and edit them (alias.manage); nobody else. */
  @Get('aliases')
  async aliases(@Req() req: AuthedRequest) {
    if (!can(req.session, 'alias.manage')) throw forbidden('You cannot see place aliases.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ aliases: await listCompanyAliases(tx) }));
  }

  @Post('aliases')
  async addAlias(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'alias.manage')) throw forbidden('Only a coordinator can change place aliases.');
    const b = parse(z.object({ written: z.string().trim().min(2).max(120), locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/, 'A place code is two letters then three, for example QAHMD.') }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await saveCompanyAlias(tx, b.written, b.locode, req.actor, 'manual').catch((e: unknown) => { throw new Coded(422, 'unknown_place', e instanceof Error ? e.message : 'Unknown place.'); });
      await audit(tx, { actor: req.actor, action: 'settings.alias_saved', entity: 'company_port_alias', data: { alias: r.aliasNorm, locode: r.locode } });
      return r;
    });
  }

  @Delete('aliases/:id')
  async removeAlias(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!can(req.session, 'alias.manage')) throw forbidden('Only a coordinator can change place aliases.');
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
  mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullable().optional(), originCountry: z.preprocess(normaliseCountry, z.string().refine(isCountryCode, 'That is not a country code (two letters, for example QA).')).nullable().optional(), destCountry: z.preprocess(normaliseCountry, z.string().refine(isCountryCode, 'That is not a country code (two letters, for example QA).')).nullable().optional(),
  cargoType: z.enum(['dangerous_goods', 'reefer', 'out_of_gauge']).nullable().optional(), assigneeId: z.string().uuid(), enabled: z.boolean().optional(),
})).max(100);

/** Lane rules: optional, the Owner sets them; the first match by position decides who gets a new RFQ. */
@Controller('settings/assignment-rules')
export class AssignmentRulesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async list(@Req() req: AuthedRequest) {
    if (!can(req.session, 'policy.company')) throw forbidden('Only the Owner sees assignment rules.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({
      rules: (await tx.query(`SELECT r.position, r.mode, r.origin_country AS "originCountry", r.dest_country AS "destCountry", r.cargo_type AS "cargoType", r.assignee_id AS "assigneeId", r.enabled, u.display_name AS "assigneeName"
                              FROM assignment_rule r LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id ORDER BY r.position`)).rows,
      // the one proposed rule (LEARNING.md 3.10, R7): shown to the Owner, who owns these rules; never applied: "Add to the rules" only adds an unsaved row
      proposals: await assignmentProposals(tx),
    }));
  }

  @Put()
  async replace(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'policy.company')) throw forbidden('Only the Owner can change assignment rules.');
    const rules = parse(ruleSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      for (const r of rules) if (!(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`, [r.assigneeId])).rowCount) throw new Coded(422, 'unknown_user', 'Choose an active coordinator for every rule.');
      await tx.query(`DELETE FROM assignment_rule`);
      let i = 0;
      for (const r of rules) await tx.query(`INSERT INTO assignment_rule (tenant_id, position, mode, origin_country, dest_country, cargo_type, assignee_id, enabled, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)`, [++i, r.mode ?? null, r.originCountry ?? null, r.destCountry ?? null, r.cargoType ?? null, r.assigneeId, r.enabled ?? true, req.actor]);
      await audit(tx, { actor: req.actor, action: 'settings.assignment_rules_replaced', entity: 'settings', data: { count: rules.length } });
      return { ok: true, count: rules.length };
    });
  }
}
