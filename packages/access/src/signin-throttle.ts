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
/**
 * The account-wide lock: failed sign-ins on one account from ANY address within 15 minutes; past it, every attempt on that account is refused for 15 minutes, from everywhere.
 * It stops a guesser who spreads over many addresses (each address alone stays under its own delays). The price: such a guesser can keep the real person out for 15 minutes at a
 * time, so the limit is well above what a person mistyping reaches; SIGNIN_ACCOUNT_FAILS_PER_15_MIN changes it. Keyed on the hash of the address typed, so an address with no
 * account is locked exactly like one with an account (no enumeration).
 */
export const ACCOUNT_FAILS_PER_15_MIN = 10;
export const ACCOUNT_LOCK_MINUTES = 15;
export const accountFailLimit = (env: NodeJS.ProcessEnv = process.env): number => { const v = Number(env.SIGNIN_ACCOUNT_FAILS_PER_15_MIN); return Number.isFinite(v) && v > 0 ? v : ACCOUNT_FAILS_PER_15_MIN; };
/** The row in signin_fail that holds the account-wide lock (no real address looks like this). */
export const ACCOUNT_LOCK_KEY = '*account-lock*';
export const ACCOUNT_LOCKED = 'Too many wrong attempts on this account. It is locked for 15 minutes. Wait, then try again, or ask your Owner to help.';
export const subjectOf = (value: string): string => createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
export const delaySeconds = (fails: number): number => (fails <= FREE_TRIES ? 0 : Math.min(MAX_WAIT_SECONDS, 2 ** (fails - 2)));

export class Throttled extends Error { constructor(readonly waitSeconds: number, message: string) { super(message); } }
/** The wait in words, with its number as a parameter so the web can show it in Arabic too (apps/web/lib/server-strings.ts). */
export const WAIT_SECONDS = 'Wait {seconds} seconds, then try again.';
export const WAIT_MINUTES = 'Wait {minutes} minutes, then try again.';
export const waitParams = (s: number): { text: string; params: Record<string, number> } => (s < 60 ? { text: WAIT_SECONDS, params: { seconds: s } } : { text: WAIT_MINUTES, params: { minutes: Math.ceil(s / 60) } });
const fill = (t: { text: string; params: Record<string, number> }) => t.text.replace(/\{(\w+)\}/g, (_m, k: string) => String(t.params[k]));

/** Takes one attempt for (kind, subject, address). Throws Throttled when the address is blocked or the pair has to wait; otherwise returns how many attempts this makes. */
export async function takeSignIn(db: Db, kind: Kind, subject: string, ip: string, now: Date): Promise<{ fails: number }> {
  if ((await rateLimit.used(db, `signin-fail:ip:${ip}`, 600_000, now)) >= ipFailLimit()) throw new Throttled(600, 'Too many attempts from here. Wait a few minutes and try again.');
  const lock = (await db.query(`SELECT next_allowed_at FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3 AND next_allowed_at > $4::timestamptz`, [kind, subject, ACCOUNT_LOCK_KEY, now])).rows[0];
  if (lock) throw new Throttled(Math.max(1, Math.ceil((new Date(lock.next_allowed_at).getTime() - now.getTime()) / 1000)), ACCOUNT_LOCKED);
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
export const throttleMessage = (e: Throttled): string => (e.message === 'wait' ? fill(waitParams(e.waitSeconds)) : e.message);
/** The same, as a template and its parameters (what the API sends, so the web can translate it). */
export const throttleText = (e: Throttled): { text: string; params: Record<string, number> } => (e.message === 'wait' ? waitParams(e.waitSeconds) : { text: e.message, params: {} });

/** The attempt failed: count it against the address too, and say how many failures the account has had in the last hour from anywhere. */
export async function noteFailure(db: Db, kind: Kind, subject: string, ip: string, now: Date, o: { perAddress?: boolean } = {}): Promise<{ accountFailsLastHour: number; lockedNow: boolean }> {
  let lockedNow = false;
  if (o.perAddress !== false) {
    await rateLimit.hit(db, `signin-fail:ip:${ip}`, 600_000, now);
    // the account-wide count: 15-minute windows; reaching the limit sets the lock row (only one attempt sets it: the one whose count equals the limit)
    if ((await rateLimit.hit(db, `signin-fail:acct:${subject}`, ACCOUNT_LOCK_MINUTES * 60_000, now)) === accountFailLimit()) {
      await db.query(
        `INSERT INTO signin_fail AS s (kind, subject, ip_key, fails, last_fail_at, next_allowed_at) VALUES ($1, $2, $3, 0, $4::timestamptz, $4::timestamptz + make_interval(mins => $5))
         ON CONFLICT (kind, subject, ip_key) DO UPDATE SET next_allowed_at = EXCLUDED.next_allowed_at, last_fail_at = EXCLUDED.last_fail_at`, [kind, subject, ACCOUNT_LOCK_KEY, now, ACCOUNT_LOCK_MINUTES]);
      lockedNow = true;
    }
  }
  const r = (await db.query(`SELECT coalesce(sum(fails), 0) AS n FROM signin_fail WHERE kind = $1 AND subject = $2 AND last_fail_at > $3::timestamptz - interval '1 hour'`, [kind, subject, now])).rows[0];
  return { accountFailsLastHour: Number(r.n), lockedNow };
}

/** The right password: this address starts again at zero. Other addresses keep their own delays. */
export async function clearSignIn(db: Db, kind: Kind, subject: string, ip: string): Promise<void> {
  await db.query(`DELETE FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3`, [kind, subject, ip]);
}
