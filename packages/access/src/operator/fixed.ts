import { withTenant, type Db } from '@spot/db';
import { audit } from '@spot/kernel';
import { EMAIL_RE, normaliseEmail } from '../auth.ts';
import { createCompany } from '../company.ts';
import { accessState, addDays, dayOf, isDay, READ_ONLY_DAYS, type AccessState } from '../access-period.ts';
import type { OperatorDb } from './db.ts';

/**
 * THE FIXED FUNCTIONS: the ONLY code in the product that reads a company on the operator's behalf (decision 73). Everything here goes through five SQL functions of migration 0076
 * (operator_health, operator_register_company, operator_change_access) and the operator's own tables. They return COUNTS, DATES, and the company's name and country, never a row of a
 * company table; and the operator's database role has no grant on any company table, so nothing else can be added by a slip (packages/db/test/operator.db.test.ts; apps/api/test/operator-structure.unit.test.ts).
 * Do not add a function here that returns anything but counts, dates, names of companies and countries.
 */
export interface CompanyHealth {
  companyId: string; name: string; country: string; adminEmail: string | null;
  accessStart: string | null; accessEnd: string | null; suspended: boolean; state: AccessState; closesOn: string | null;
  users: number; mailboxesConnected: number;
  rfqs: { open: number; paused: number; won: number; lost: number; expired: number; cancelled: number };
  lastActivity: string | null; spend30d: number; spendTotal: number;
}
export type ActionRow = { id: number; at: string; operator: string; action: string; companyName: string | null; detail: Record<string, unknown> };

/** A value the operator typed that cannot be used: the API answers 422 with this sentence. */
export class OperatorInputError extends Error {}
const fail = (m: string): never => { throw new OperatorInputError(m); };

/** Health figures for every company, with each one's access state today. */
export async function operatorCompanies(db: OperatorDb, now = new Date()): Promise<CompanyHealth[]> {
  // the dates come back as text so no time zone can move them
  const rows = (await db.query(`SELECT company_id, name, country, admin_email, to_char(access_start, 'YYYY-MM-DD') AS s, to_char(access_end, 'YYYY-MM-DD') AS e, suspended, users, mailboxes_connected, rfq_open, rfq_paused, rfq_won, rfq_lost, rfq_expired, rfq_cancelled, last_activity, spend_30d, spend_total FROM operator_health()`)).rows;
  const today = dayOf(now);
  return rows.map((r) => {
    const period = r.s && r.e ? { start: r.s as string, end: r.e as string, suspended: !!r.suspended } : null;
    return {
      companyId: r.company_id, name: r.name, country: String(r.country).trim(), adminEmail: r.admin_email ?? null,
      accessStart: period?.start ?? null, accessEnd: period?.end ?? null, suspended: !!r.suspended, state: accessState(period, today), closesOn: period ? addDays(period.end, READ_ONLY_DAYS) : null,
      users: Number(r.users), mailboxesConnected: Number(r.mailboxes_connected),
      rfqs: { open: Number(r.rfq_open), paused: Number(r.rfq_paused), won: Number(r.rfq_won), lost: Number(r.rfq_lost), expired: Number(r.rfq_expired), cancelled: Number(r.rfq_cancelled) },
      lastActivity: r.last_activity ? new Date(r.last_activity).toISOString() : null, spend30d: Number(r.spend_30d), spendTotal: Number(r.spend_total),
    };
  });
}

export interface NewCompanyInput { name: string; country: string; adminEmail: string; accessStart: string; accessEnd: string }

/**
 * Adds a company: the company and its Admin invitation are made by the existing createCompany service (with the app's pool: that is the one place the operator's code touches the app's database, and only to
 * create), the access period and the log line by the operator's function. The Admin's one-time link is NOT returned: it is not shown to the operator (round 7.2 emails it to the Admin; until then
 * `pnpm admin:invite` prints a fresh one on the server).
 */
export async function operatorAddCompany(db: OperatorDb, appDb: Db, operatorId: string, input: NewCompanyInput, now = new Date()): Promise<{ companyId: string }> {
  if (!isDay(input.accessStart) || !isDay(input.accessEnd)) fail('Enter the start and end dates.');
  if (input.accessEnd < input.accessStart) fail('The end date must not be before the start date.');
  if (input.accessEnd <= dayOf(now)) fail('The end date must be after today.');
  const email = normaliseEmail(input.adminEmail);
  if (!EMAIL_RE.test(email)) fail('That does not look like an email address.');
  if ((await db.query(`SELECT 1 FROM operator_company WHERE admin_email = $1`, [email])).rows[0]) fail('A company with that Admin address already exists.');
  const actor = `operator:${operatorId}`;
  const c = await createCompany(appDb, { name: input.name, country: input.country, adminEmail: email }, actor, now);   // the link in `c` is dropped here, on purpose
  try {
    await db.query(`SELECT operator_register_company($1, $2, $3, $4::date, $5::date)`, [operatorId, c.tenantId, email, input.accessStart, input.accessEnd]);
  } catch (e) {
    // The two steps use two database roles and cannot share one transaction. If the second fails, the company must not stay behind without an access period: its Admin invitation is revoked (nobody can ever
    // register into it, so it has no person and no mailbox) and the audit log says so. The operator is told and can add it again.
    await withTenant(appDb, c.tenantId, async (tx) => {
      await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL`);
      await audit(tx, { actor, action: 'company.registration_failed', entity: 'company', entityId: c.tenantId, data: { reason: 'the operator\'s record could not be made; the Admin invitation was revoked' } });
    }).catch(() => undefined);
    throw new OperatorInputError('The company could not be recorded, so it was left unusable (no one can sign up to it). Add it again.');
  }
  return { companyId: c.tenantId };
}

export type AccessChange = 'extend' | 'suspend' | 'lift' | 'end';
export async function operatorChangeAccess(db: OperatorDb, operatorId: string, companyId: string, change: AccessChange, o: { newEnd?: string } = {}, now = new Date()): Promise<void> {
  if (change === 'extend' && !isDay(o.newEnd)) fail('Enter the new end date.');
  if (change === 'extend' && o.newEnd! <= dayOf(now)) fail('The new end date must be after today.');
  try {
    await db.query(`SELECT * FROM operator_change_access($1, $2, $3, $4::date, $5::date)`, [operatorId, companyId, change, change === 'extend' ? o.newEnd : null, dayOf(now)]);
  } catch (e) {
    const m = (e as { message?: string; code?: string });
    if (m.code === 'P0001' && m.message) throw new OperatorInputError(m.message);   // the function's own plain sentence
    throw e;
  }
}

/** The operator's history: who, what, when, which company (name and action only; dates of the change in `detail`). Newest first. */
export async function operatorActions(db: OperatorDb, limit = 200): Promise<ActionRow[]> {
  const rows = (await db.query(`SELECT id, at, operator_email, action, company_name, detail FROM operator_action ORDER BY at DESC, id DESC LIMIT $1`, [Math.min(Math.max(limit, 1), 500)])).rows;
  return rows.map((r) => ({ id: Number(r.id), at: new Date(r.at).toISOString(), operator: r.operator_email, action: r.action, companyName: r.company_name ?? null, detail: r.detail ?? {} }));
}
