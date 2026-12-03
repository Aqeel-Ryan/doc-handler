import { createHash } from 'node:crypto';
import { rateLimit, type Db } from '@spot/db';

/**
 * Sign-in delays that grow with failures. Keyed on the account AND the network address the attempt comes from:
 *  - the first three tries from an address are free; from the fourth the wait doubles each time (4 s, 8 s, 16 s ... up to 15 minutes);
 *  - the real person from a different address is not held up by someone else's guesses (the old hard lock did exactly that);
 *  - an address that fails a lot across all accounts is stopped for a while (a limit per address, counted in the database so every instance agrees);
 *  - after 10 failures on an account (from anywhere, within an hour) its owner is emailed, at most once in six hours. No CAPTCHA, no third party.
 * An attempt is TAKEN before the slow password check, in one atomic statement, so a burst of parallel guesses cannot all be checked: at most four are, and the rest wait.
 * The key for an email address is a hash of it, so an address with no account behaves exactly like one with an account.
 */
export type Kind = 'user';
export const FREE_TRIES = 3;
export const MAX_WAIT_SECONDS = 900;
export const IP_FAILS_PER_10_MIN = 30;
/** Failed sign-ins from one address, across all accounts, per 10 minutes; SIGNIN_IP_FAILS_PER_10_MIN changes it (a large office behind one address may need more). */
export const ipFailLimit = (env: NodeJS.ProcessEnv = process.env): number => { const v = Number(env.SIGNIN_IP_FAILS_PER_10_MIN); return Number.isFinite(v) && v > 0 ? v : IP_FAILS_PER_10_MIN; };
export const ALERT_AFTER = 10;
export const subjectOf = (value: string): string => createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
export const delaySeconds = (fails: number): number => (fails <= FREE_TRIES ? 0 : Math.min(MAX_WAIT_SECONDS, 2 ** (fails - 2)));

export class Throttled extends Error { constructor(readonly waitSeconds: number, message: string) { super(message); } }
const waitText = (s: number) => (s < 60 ? `Wait ${s} second${s === 1 ? '' : 's'}, then try again.` : `Wait ${Math.ceil(s / 60)} minutes, then try again.`);

/** Takes one attempt for (kind, subject, address). Throws Throttled when the address is blocked or the pair has to wait; otherwise returns how many attempts this makes. */
export async function takeSignIn(db: Db, kind: Kind, subject: string, ip: string, now: Date): Promise<{ fails: number }> {
  if ((await rateLimit.used(db, `signin-fail:ip:${ip}`, 600_000, now)) >= ipFailLimit()) throw new Throttled(600, 'Too many attempts from here. Wait a few minutes and try again.');
  // One atomic statement. In READ COMMITTED a second parallel statement waits for the first and then sees its next_allowed_at, so the WHERE refuses it.
  const r = (await db.query(
    `INSERT INTO signin_fail AS s (kind, subject, ip_key, fails, last_fail_at, next_allowed_at) VALUES ($1, $2, $3, 1, $4::timestamptz, $4::timestamptz + make_interval(secs => $5::double precision))
     ON CONFLICT (kind, subject, ip_key) DO UPDATE SET fails = s.fails + 1, last_fail_at = $4::timestamptz,
       next_allowed_at = $4::timestamptz + make_interval(secs => CASE WHEN s.fails + 1 <= $6::int THEN 0 ELSE LEAST($7::double precision, power(2, s.fails + 1 - 2)) END)
     WHERE s.next_allowed_at IS NULL OR s.next_allowed_at <= $4::timestamptz
     RETURNING fails`, [kind, subject, ip, now, delaySeconds(1), FREE_TRIES, MAX_WAIT_SECONDS])).rows[0];
  if (!r) {
    const w = (await db.query(`SELECT next_allowed_at FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3`, [kind, subject, ip])).rows[0]?.next_allowed_at as Date | undefined;
    throw new Throttled(Math.max(1, Math.ceil(((w ? new Date(w).getTime() : now.getTime()) - now.getTime()) / 1000)), 'wait');
  }
  return { fails: Number(r.fails) };
}
export const throttleMessage = (e: Throttled): string => (e.message === 'wait' ? waitText(e.waitSeconds) : e.message);

/** The attempt failed: count it against the address too, and say how many failures the account has had in the last hour from anywhere. */
export async function noteFailure(db: Db, kind: Kind, subject: string, ip: string, now: Date, o: { perAddress?: boolean } = {}): Promise<{ accountFailsLastHour: number }> {
  if (o.perAddress !== false) await rateLimit.hit(db, `signin-fail:ip:${ip}`, 600_000, now);
  const r = (await db.query(`SELECT coalesce(sum(fails), 0) AS n FROM signin_fail WHERE kind = $1 AND subject = $2 AND last_fail_at > $3::timestamptz - interval '1 hour'`, [kind, subject, now])).rows[0];
  return { accountFailsLastHour: Number(r.n) };
}

/** The right password: this address starts again at zero. Other addresses keep their own delays. */
export async function clearSignIn(db: Db, kind: Kind, subject: string, ip: string): Promise<void> {
  await db.query(`DELETE FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3`, [kind, subject, ip]);
}
