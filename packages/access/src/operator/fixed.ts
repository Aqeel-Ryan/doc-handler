import { rateLimit, withTenant, type Db } from '@spot/db';
import { audit, type SystemMailer } from '@spot/kernel';
import { createInvite, EMAIL_RE, normaliseEmail } from '../auth.ts';
import { sendInviteMail } from '../account-mail.ts';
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
  /** Round 7.5: a sample company (made-up data, nothing leaves it). The flag only: the operator sees nothing else new. */
  isSample: boolean;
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
  const rows = (await db.query(`SELECT company_id, name, country, admin_email, to_char(access_start, 'YYYY-MM-DD') AS s, to_char(access_end, 'YYYY-MM-DD') AS e, suspended, users, mailboxes_connected, rfq_open, rfq_paused, rfq_won, rfq_lost, rfq_expired, rfq_cancelled, last_activity, spend_30d, spend_total, is_sample FROM operator_health()`)).rows;
  const today = dayOf(now);
  return rows.map((r) => {
    const period = r.s && r.e ? { start: r.s as string, end: r.e as string, suspended: !!r.suspended } : null;
    return {
      companyId: r.company_id, name: r.name, country: String(r.country).trim(), adminEmail: r.admin_email ?? null,
      accessStart: period?.start ?? null, accessEnd: period?.end ?? null, suspended: !!r.suspended, state: accessState(period, today), closesOn: period ? addDays(period.end, READ_ONLY_DAYS) : null,
      users: Number(r.users), mailboxesConnected: Number(r.mailboxes_connected), isSample: !!r.is_sample,
      rfqs: { open: Number(r.rfq_open), paused: Number(r.rfq_paused), won: Number(r.rfq_won), lost: Number(r.rfq_lost), expired: Number(r.rfq_expired), cancelled: Number(r.rfq_cancelled) },
      lastActivity: r.last_activity ? new Date(r.last_activity).toISOString() : null, spend30d: Number(r.spend_30d), spendTotal: Number(r.spend_total),
    };
  });
}

export interface NewCompanyInput { name: string; country: string; adminEmail: string; accessStart: string; accessEnd: string }

/** What the system sender needs to send the Admin's link: the sender (null when none is set up on this server) and this installation's web address. */
export interface LinkSender { mailer: SystemMailer | null; origin: string }

/** One line of the operator's log (the same table the fixed SQL functions write; the operator's role may insert into it). */
async function logOperatorAction(db: OperatorDb, operatorId: string, action: string, companyId: string, detail: Record<string, unknown>): Promise<void> {
  await db.query(
    `INSERT INTO operator_action (operator_id, operator_email, action, company_id, company_name, detail)
     SELECT a.id, a.email, $2, $3, (SELECT c.name FROM operator_company c WHERE c.company_id = $3), $4::jsonb FROM operator_account a WHERE a.id = $1`, [operatorId, action, companyId, JSON.stringify(detail)]);
}

/**
 * Adds a company: the company and its Admin invitation are made by the existing createCompany service (with the app's pool: that is the one place the operator's code touches the app's database, and only to
 * create), the access period and the log line by the operator's function. The Admin's one-time link is NEVER returned or shown to the operator: when the system sender is set up it is emailed to the Admin's address at
 * once (valid 7 days, one plain sentence and the link; round 7.2) and `emailSent` is true. Without a sender, or when the mail server refuses, `emailSent` is false, nothing is hidden or faked, and the link can be sent
 * later ("send a fresh sign-up link") or printed on the server (`pnpm admin:invite`).
 */
export async function operatorAddCompany(db: OperatorDb, appDb: Db, operatorId: string, input: NewCompanyInput, now = new Date(), send: LinkSender = { mailer: null, origin: '' }): Promise<{ companyId: string; emailSent: boolean }> {
  return addCompanyCore(db, appDb, operatorId, input, now, send, null);
}

/** Round 7.5: fills a sample company with its made-up data (the service of @spot/quoting/sample, given by the server's start-up so this package needs no import of it). */
export type SampleSeeder = (appDb: Db, tenantId: string) => Promise<unknown>;

/**
 * "Add a sample company" (round 7.5): the same as adding a company, plus the sample flag (only this function can set it: migration 0079) and the made-up data (the injected seeder), before the Admin's link is emailed.
 * The prospect signs up through the same one-time link (as an Owner who is also a coordinator: an Admin sees no RFQ) and gets a built-in sample mailbox; no real mailbox can ever be connected to the company.
 * If the flag or the data fail, the invitation is revoked and the operator is told to add it again, as for a failed registration.
 */
export async function operatorAddSampleCompany(db: OperatorDb, appDb: Db, operatorId: string, input: NewCompanyInput, seed: SampleSeeder | null, now = new Date(), send: LinkSender = { mailer: null, origin: '' }): Promise<{ companyId: string; emailSent: boolean }> {
  if (!seed) fail('Sample companies cannot be made on this server: the sample data service is not set up.');
  return addCompanyCore(db, appDb, operatorId, input, now, send, seed!);
}

async function addCompanyCore(db: OperatorDb, appDb: Db, operatorId: string, input: NewCompanyInput, now: Date, send: LinkSender, seed: SampleSeeder | null): Promise<{ companyId: string; emailSent: boolean }> {
  if (!isDay(input.accessStart) || !isDay(input.accessEnd)) fail('Enter the start and end dates.');
  if (input.accessEnd < input.accessStart) fail('The end date must not be before the start date.');
  if (input.accessEnd <= dayOf(now)) fail('The end date must be after today.');
  const email = normaliseEmail(input.adminEmail);
  if (!EMAIL_RE.test(email)) fail('That does not look like an email address.');
  if ((await db.query(`SELECT 1 FROM operator_company WHERE admin_email = $1`, [email])).rows[0]) fail('A company with that Admin address already exists.');
  const actor = `operator:${operatorId}`;
  const c = await createCompany(appDb, { name: input.name, country: input.country, adminEmail: email, sample: !!seed }, actor, now);   // the link in `c` goes only into the email below, never back to the caller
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
  if (seed) {
    try {
      await db.query(`SELECT operator_mark_sample($1, $2)`, [operatorId, c.tenantId]);
      await seed(appDb, c.tenantId);
    } catch (e) {
      console.error(`[sample] the sample company could not be made: ${(e as Error).message}`);   // the reason for the server's log (never company content)
      await withTenant(appDb, c.tenantId, async (tx) => {
        await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL`);
        await audit(tx, { actor, action: 'company.registration_failed', entity: 'company', entityId: c.tenantId, data: { reason: 'the sample data could not be made; the invitation was revoked' } });
      }).catch(() => undefined);
      throw new OperatorInputError('The sample company could not be filled with its made-up data, so it was left unusable (no one can sign up to it). Add it again.');
    }
  }
  let emailSent = false;
  if (send.mailer) {
    try { await sendInviteMail(send.mailer, send.origin, email, c.inviteToken); emailSent = true; await logOperatorAction(db, operatorId, 'admin_link.sent', c.tenantId, { to: email, how: 'new company' }); }
    catch { /* the company stands; the operator is told the link was not sent */ }
  }
  return { companyId: c.tenantId, emailSent };
}

/**
 * "Send a fresh sign-up link to this company's Admin": to the address the operator registered when the company was added, and only to it (the request names no address). The Admin's earlier unused link stops working
 * (createInvite cancels it). The operator never sees the link and sets no password: the link goes only into the email. Refused, with a plain sentence, when no system sender is set up, when the company has no Admin
 * address on record, or when the Admin has already signed up (they use "Forgot password"). If the mail server refuses, nothing changes (the new link is not kept, the earlier one still works). Logged in the operator's log.
 */
export async function operatorSendAdminLink(db: OperatorDb, appDb: Db, operatorId: string, companyId: string, send: LinkSender, now = new Date()): Promise<void> {
  if ((await rateLimit.hit(db, `operator-admin-link:${operatorId}`, 10 * 60_000, now)) > 20) fail('Too many links asked for in a short time. Wait a few minutes, then try again.');
  if (!send.mailer) fail('The system email is not set up on this server, so no link can be sent. The owner of the server can print one with pnpm admin:invite.');
  const c = (await db.query(`SELECT admin_email, is_sample FROM operator_company WHERE company_id = $1`, [companyId])).rows[0];
  if (!c) fail('That could not be found.');
  if (!c.admin_email) fail('This company has no Admin address on record.');
  const to = String(c.admin_email);
  try {
    await withTenant(appDb, companyId, async (tx) => {
      const inv = c.is_sample ? await createInvite(tx, to, 'owner', `operator:${operatorId}`, now, { alsoCoordinator: true }) : await createInvite(tx, to, 'admin', `operator:${operatorId}`, now);   // a sample company's first person is an Owner who is also a coordinator
      await sendInviteMail(send.mailer!, send.origin, to, inv.token);   // a refused mail rolls the new link back
    });
  } catch (e) {
    if (e instanceof OperatorInputError) throw e;
    if ((e as { code?: string }).code === 'exists') fail('The Admin has already signed up. They can use "Forgot password" on the sign-in page.');
    throw new OperatorInputError('The email could not be sent, so nothing was changed. Check the system email settings on the server.');
  }
  await logOperatorAction(db, operatorId, 'admin_link.sent', companyId, { to, how: 'fresh link' });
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
