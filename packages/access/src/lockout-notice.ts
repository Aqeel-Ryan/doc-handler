import { withTenant, type Db } from '@spot/db';
import { ATTACK_KEY, ATTACK_MINUTES, accountFailLimit } from './signin-throttle.ts';

/**
 * The owner's rule: NO sign-in alert email (Spot sends no mail by itself). When an account is being guessed at (the attack state began, packages/access/src/signin-throttle.ts, audited as
 * auth.sign_in_attack_started) it is recorded in `account_lockout` (migration 0034; the name is older than the rule: nobody is locked out any more) and told in the app only:
 *  - to the person, at their next sign-in: "Someone tried to sign in to your account N times from n sources. They did not get in; your own sign-in was not blocked", once (takeLockoutNotice marks it seen);
 *  - to the Admin role, as an in-app alert (kind 'account_locked'): these are the Admin's (security events), not the Owner's.
 * The record holds counts and times only: no address, no password, no network address.
 */
export interface LockoutNotice { lockedAt: string; lockedUntil: string; failures: number; sources: number }

const countWords = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** The alert's line, in English, in the shape apps/web/lib/alerts.ts reads in Arabic. The person is named by display name only. */
export const lockoutAlertText = (who: string, failures: number, sources: number): string =>
  `${who}: someone made ${countWords(failures, 'attempt', 'attempts')} to sign in from ${countWords(sources, 'source', 'sources')}; none got in and nobody was locked out.`;

/** How many different network sources the wrong attempts on this account came from within the lock window (the per-source rows in signin_fail; the lock row itself is not one). */
export async function lockoutSources(db: Db, subject: string, now: Date): Promise<number> {
  const r = (await db.query(
    `SELECT count(*)::int AS n FROM signin_fail WHERE kind = 'user' AND subject = $1 AND ip_key <> $2 AND ip_key NOT LIKE 'dev:%' AND last_fail_at > $3::timestamptz - make_interval(mins => $4)`,
    [subject, ATTACK_KEY, now, 15])).rows[0];
  return Math.max(1, Number(r?.n ?? 0));
}

/** Writes the record and the Admins' alerts, once per lock (the caller calls it only for the attempt that set the lock). */
export async function recordLockout(db: Db, tenantId: string, userId: string, subject: string, now: Date): Promise<void> {
  const failures = accountFailLimit();
  const sources = await lockoutSources(db, subject, now);
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(
      `INSERT INTO account_lockout (tenant_id, user_id, locked_at, locked_until, failures, sources) VALUES (app_current_tenant(), $1, $2, $2::timestamptz + make_interval(mins => $3), $4, $5)`,
      [userId, now, ATTACK_MINUTES, failures, sources]);
    const who = (await tx.query(`SELECT display_name FROM app_user WHERE id = $1`, [userId])).rows[0]?.display_name ?? '';
    const text = lockoutAlertText(who, failures, sources);
    const admins = (await tx.query(`SELECT id FROM app_user WHERE role = 'admin' AND status = 'active'`)).rows;
    for (const o of admins) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'account_locked', NULL, $2)`, [o.id, text]);
  });
}

/** The newest lock the person has not been told about, or null. Everything unseen is marked seen in the same statement, so the notice is shown once. */
export async function takeLockoutNotice(db: Db, tenantId: string, userId: string, now: Date): Promise<LockoutNotice | null> {
  const rows = (await withTenant(db, tenantId, (tx) => tx.query(
    `UPDATE account_lockout SET seen_at = $2 WHERE user_id = $1 AND seen_at IS NULL RETURNING locked_at, locked_until, failures, sources`, [userId, now]))).rows;
  if (!rows.length) return null;
  const r = rows.reduce((a, b) => (new Date(b.locked_at) > new Date(a.locked_at) ? b : a));
  return { lockedAt: new Date(r.locked_at).toISOString(), lockedUntil: new Date(r.locked_until).toISOString(), failures: Number(r.failures), sources: Number(r.sources) };
}

/** "You signed in from a new place": true once for a session that began from a source the account did not know (the flag is cleared as it is read). */
export async function takeNewPlaceNotice(db: Db, tenantId: string, sessionId: string): Promise<boolean> {
  const r = await withTenant(db, tenantId, (tx) => tx.query(`UPDATE auth_session SET new_place = false WHERE id = $1 AND new_place RETURNING id`, [sessionId]));
  return (r.rowCount ?? 0) > 0;
}
