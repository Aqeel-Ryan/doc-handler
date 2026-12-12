import { randomUUID } from 'node:crypto';
import { rateLimit, withoutTenant, withTenant, type Db } from '@spot/db';
import { accessEndMail, audit, linkMail, type MailLanguage, type SystemMailer } from '@spot/kernel';
import { AuthError, checkPassword, hashPassword, newToken, normaliseEmail, sha256, signOutEverywhere } from './auth.ts';
import { accessState, CLOSED_TEXT, dayOf, readAccessPeriod } from './access-period.ts';
import { sourceKey } from './known.ts';
import { subjectOf } from './signin-throttle.ts';

/**
 * ACCOUNT MAIL (round 7.2, decision 75): what the system sender (@spot/kernel SystemMailer; the real one is '@spot/mail/system') is used for. Three mails only, each ONE plain sentence with a link or a date:
 * the sign-up link of an invitation, the password-reset link, and the access-end reminder. Nothing here is company data and nothing here is RFQ or quotation mail.
 */

/** This installation's public web address (the links point at it). */
export { webOrigin } from '@spot/kernel';
export const RESET_MINUTES = 30;
/** "Forgot password" asks per address and per source; both count every ask, registered or not, so the counts say nothing about who has an account. Over a limit the answer is the same and nothing is sent. */
export const RESET_ASKS_PER_ADDRESS_PER_HOUR = 3;
export const RESET_ASKS_PER_SOURCE_PER_HOUR = 20;
/** The answer to "Forgot password" never comes faster than this (the work for a registered address is a little longer than for an unknown one; the floor hides the difference). */
export const FORGOT_FLOOR_MS = 400;

/** The words the person is told after asking, the same for every address (the web shows it in Arabic too). */
export const FORGOT_ANSWER = 'If that address has an account, we have sent a link to it. It works once and expires in 30 minutes.';
export const RESET_LINK_BAD = 'This link does not work. It may have been used or it has run out. Ask for a new one on the sign-in page.';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Emails the sign-up link of an invitation (to the address the invitation was made for). Throws when the mail server refuses. */
export async function sendInviteMail(mailer: SystemMailer, origin: string, to: string, token: string, lang: MailLanguage = 'en'): Promise<void> {
  const m = linkMail('invite', lang, `${origin}/invite/${token}`);
  await mailer.send(to, m.subject, m.text);
}

export interface ForgotOptions { mailer: SystemMailer; origin: string; ip?: string | null; now?: Date; floorMs?: number }

/**
 * "Forgot password". It does the same work and gives the same answer whether or not the address has an account: it looks the address up, and only a person who is active, in a company that is not
 * closed, gets a link (one at a time: an earlier unused link is cancelled). The mail is handed to the sender in the background, so the sender's speed shows nothing, and the answer never comes sooner
 * than FORGOT_FLOOR_MS. `delivery` resolves when the background send is over (tests wait for it; the route ignores it). Rate limited per address and per source; over a limit it does nothing, silently.
 * The operator's own account is not in auth_credential and so is not covered (it has its own server-side reset).
 */
export async function requestPasswordReset(db: Db, emailIn: string, o: ForgotOptions): Promise<{ delivery: Promise<void> }> {
  const started = Date.now();
  const now = o.now ?? new Date();
  const email = normaliseEmail(emailIn);
  let delivery: Promise<void> = Promise.resolve();
  const perAddress = (await rateLimit.hit(db, `forgot:addr:${subjectOf(email)}`, 3_600_000, now)) <= RESET_ASKS_PER_ADDRESS_PER_HOUR;
  const perSource = (await rateLimit.hit(db, `forgot:src:${sourceKey(o.ip ?? 'unknown')}`, 3_600_000, now)) <= RESET_ASKS_PER_SOURCE_PER_HOUR;
  const c = (await db.query(`SELECT user_id, tenant_id FROM auth_credential WHERE email = $1`, [email])).rows[0];
  // the same lookup for an unknown address (a company id nobody has: it finds nothing), so both cases do the same reads
  const u = await withTenant(db, c?.tenant_id ?? randomUUID(), async (tx) => ({
    user: (await tx.query(`SELECT status, language FROM app_user WHERE id = $1`, [c?.user_id ?? randomUUID()])).rows[0],
    period: await readAccessPeriod(tx),
  }));
  const eligible = !!c && u.user?.status === 'active' && accessState(u.period, dayOf(now)) !== 'closed';
  const token = newToken();
  if (eligible && perAddress && perSource) {
    await withTenant(db, c.tenant_id, async (tx) => {
      await tx.query(`UPDATE password_reset SET revoked_at = $2 WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [c.user_id, now]);
      await tx.query(`INSERT INTO password_reset (token_hash, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, $4)`, [sha256(token), c.user_id, c.tenant_id, new Date(now.getTime() + RESET_MINUTES * 60_000)]);
      await audit(tx, { actor: 'system:auth', action: 'auth.password_reset_requested', entity: 'user', entityId: c.user_id, data: { ip: o.ip ?? null } });
    });
    const m = linkMail('reset', u.user.language === 'ar' ? 'ar' : 'en', `${o.origin}/reset-password/${token}`);
    delivery = o.mailer.send(email, m.subject, m.text).catch(() => { console.error('[auth] a password-reset mail could not be sent'); });
  }
  const wait = (o.floorMs ?? FORGOT_FLOOR_MS) - (Date.now() - started);
  if (wait > 0) await sleep(wait);
  return { delivery };
}

/**
 * The reset page: a new password with the one-time link. The link is single use, valid 30 minutes and bound to the person it was made for. The new password follows the usual rules (checked BEFORE the
 * link is spent, so a too-short one can be corrected). Every session of the person ends and their known devices are forgotten. TWO-STEP SIGN-IN IS NEVER TOUCHED: a person who switched it on is still asked
 * for the code at the next sign-in. The sign-in delays are not touched either. A closed company's people get the same plain sentence as at sign-in; an ended or suspended company's people may still reset (they can sign in read-only).
 */
export async function resetPassword(db: Db, token: string, password: string, meta: { now?: Date } = {}): Promise<void> {
  const now = meta.now ?? new Date();
  checkPassword(password);
  const r = (await db.query(`SELECT user_id, tenant_id, expires_at, used_at, revoked_at FROM password_reset WHERE token_hash = $1`, [sha256(token)])).rows[0];
  if (!r || r.revoked_at) throw new AuthError('not_found', RESET_LINK_BAD);
  if (r.used_at) throw new AuthError('used', RESET_LINK_BAD);
  if (new Date(r.expires_at) <= now) throw new AuthError('expired', RESET_LINK_BAD);
  const hashed = await hashPassword(password);
  await withTenant(db, r.tenant_id, async (tx) => {
    const u = (await tx.query(`SELECT status FROM app_user WHERE id = $1`, [r.user_id])).rows[0];
    if (!u || u.status !== 'active') throw new AuthError('not_found', RESET_LINK_BAD);
    if (accessState(await readAccessPeriod(tx), dayOf(now)) === 'closed') throw new AuthError('forbidden', CLOSED_TEXT);
    const used = await tx.query(`UPDATE password_reset SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2`, [sha256(token), now]);
    if (!used.rowCount) throw new AuthError('used', RESET_LINK_BAD);
    await tx.query(`UPDATE auth_credential SET password_hash = $2, password_changed_at = now() WHERE user_id = $1`, [r.user_id, hashed]);
    await tx.query(`UPDATE password_reset SET revoked_at = $2 WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [r.user_id, now]);
    await tx.query(`DELETE FROM signin_known WHERE user_id = $1`, [r.user_id]);
    await signOutEverywhere(tx, r.user_id);
    await audit(tx, { actor: `user:${r.user_id}`, action: 'auth.password_reset', entity: 'user', entityId: r.user_id, data: {} });
  });
}

/**
 * The access-end reminders by email (decision 74's rows, delivered here): for each reminder row of a company whose end date is still the one the row was made for and has not passed, ONE plain sentence
 * to each active Owner and Admin of that company, in their own language. A row is claimed by marking it before anything is sent, so it is never sent twice (even by two workers at once); when no mail at all could be
 * sent the mark is taken off again so the next pass tries once more. Returns the number of rows delivered.
 */
export async function deliverAccessReminderEmails(db: Db, mailer: SystemMailer, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let delivered = 0;
  for (const t of tenants) {
    try {
      const today = dayOf(now);
      const rows = await withTenant(db, t, async (tx) => (await tx.query(
        `UPDATE company_access_reminder r SET email_sent_at = $1 FROM company_access a
         WHERE r.tenant_id = a.tenant_id AND r.access_end = a.access_end AND r.email_sent_at IS NULL AND a.access_end >= $2::date AND NOT a.suspended
         RETURNING r.access_end::text AS access_end, r.days_before`, [now, today])).rows);
      // several unsent rows for one company (a worker that was down): only the latest (the fewest days left) is sent; the older ones count as delivered
      rows.sort((a, b) => a.days_before - b.days_before);
      rows.splice(1);
      for (const row of rows) {
        const people = await withTenant(db, t, async (tx) => (await tx.query(`SELECT email, language FROM app_user WHERE role IN ('owner', 'admin') AND status = 'active'`)).rows);
        let ok = 0;
        for (const p of people) {
          const m = accessEndMail(p.language === 'ar' ? 'ar' : 'en', row.access_end, row.days_before);
          try { await mailer.send(p.email, m.subject, m.text); ok++; } catch { /* the next person still gets theirs */ }
        }
        await withTenant(db, t, async (tx) => {
          if (ok === 0 && people.length > 0) await tx.query(`UPDATE company_access_reminder SET email_sent_at = NULL WHERE access_end = $1 AND days_before = $2`, [row.access_end, row.days_before]);
          else await audit(tx, { actor: 'system:access', action: 'access.reminder_emailed', entity: 'company', entityId: null, data: { access_end: row.access_end, days_before: row.days_before, emailed: ok } });
        });
        if (ok > 0 || people.length === 0) delivered++;
      }
    } catch (e) { console.error(`[worker] access reminder mail for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return delivered;
}

/** The worker's sweep: used and expired password-reset links (a day after they ended) and the "Forgot password" counters (two hours old) are deleted. */
export async function purgeAccountTokens(db: Db, now = new Date()): Promise<void> {
  await db.query(`DELETE FROM password_reset WHERE (used_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at < $1) AND created_at < $1::timestamptz - interval '1 day'`, [now]);
  await db.query(`DELETE FROM rate_hit WHERE key LIKE 'forgot:%' AND window_start < $1::timestamptz - interval '2 hours'`, [now]);
}
