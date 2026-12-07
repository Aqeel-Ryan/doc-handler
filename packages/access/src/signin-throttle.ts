import { createHash } from 'node:crypto';
import { rateLimit, type Db } from '@spot/db';
import type { Standing } from './known.ts';

/**
 * Sign-in delays and the attack state (docs/records/LOCKOUT-PROPOSAL.md, built in round 2.1). NOBODY IS LOCKED OUT BY A STRANGER: a wrong password from one source writes only to that source's own pair row.
 *  - Pair = (address typed as a hash, source): the first three tries are free; from the fourth the wait doubles (4 s, 8 s ... up to 15 minutes). The right password clears that pair.
 *  - Source: 30 failures per 10 minutes across all addresses stops that source only.
 *  - A KNOWN DEVICE (a cookie issued after a full sign-in, ./known.ts) has its own pair counter on the device; it is not slowed by anyone else's guesses and the source limit does not apply to it.
 *  - Account: failures from sources that are not known (10 in 15 minutes) start the ATTACK STATE for 30 minutes, renewed by each such failure. The attack state refuses nobody by itself: it only changes what an
 *    unknown source on an account WITHOUT a second factor may do: it takes a turn from one shared budget (10 password checks per hour, 240 per day, for all unknown sources together). When the budget is used
 *    up the attempt is refused unchecked, with one sentence, the same for an address with no account. An account WITH a second factor is not capped at the password step (a right password alone opens nothing).
 *    A known device or a known source is never held by the attack state.
 * An attempt is TAKEN before the slow password check, in one atomic statement, so a burst of parallel guesses cannot all be checked. The key for an email address is a hash of it, so an address with no
 * account behaves exactly like one with an account.
 */
export type Kind = 'user';
export const FREE_TRIES = 3;
export const MAX_WAIT_SECONDS = 900;
export const IP_FAILS_PER_10_MIN = 30;
/** Failed sign-ins from one address, across all accounts, per 10 minutes; SIGNIN_IP_FAILS_PER_10_MIN changes it (a large office behind one address may need more). */
export const ipFailLimit = (env: NodeJS.ProcessEnv = process.env): number => { const v = Number(env.SIGNIN_IP_FAILS_PER_10_MIN); return Number.isFinite(v) && v > 0 ? v : IP_FAILS_PER_10_MIN; };
export const ALERT_AFTER = 10;
/** The attack state: this many failures from unknown sources on one account within 15 minutes start it; it lasts 30 minutes from the last such failure. SIGNIN_ACCOUNT_FAILS_PER_15_MIN changes the number. */
export const ATTACK_MINUTES = 30;
export const ATTACK_KEY = '*attack*';
/** The shared budget of password checks for all unknown sources together on an account with no second factor, while the attack state lasts. */
export const BUDGET_PER_HOUR = 10;
export const BUDGET_PER_DAY = 240;
export const NEW_PLACES_REFUSED = 'Too many tries on this account from new places. Sign in from a device you have used before, or try again later.';
/** Failures from unknown sources on one account per 15 minutes that start the attack state (it locks nobody). */
export const ACCOUNT_FAILS_PER_15_MIN = 10;
export const accountFailLimit = (env: NodeJS.ProcessEnv = process.env): number => { const v = Number(env.SIGNIN_ACCOUNT_FAILS_PER_15_MIN); return Number.isFinite(v) && v > 0 ? v : ACCOUNT_FAILS_PER_15_MIN; };
export const subjectOf = (value: string): string => createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
export const delaySeconds = (fails: number): number => (fails <= FREE_TRIES ? 0 : Math.min(MAX_WAIT_SECONDS, 2 ** (fails - 2)));

export class Throttled extends Error { constructor(readonly waitSeconds: number, message: string, readonly budget = false) { super(message); } }
/** The wait in words, with its number as a parameter so the web can show it in Arabic too (apps/web/lib/server-strings.ts). */
export const WAIT_SECONDS = 'Wait {seconds} seconds, then try again.';
export const WAIT_MINUTES = 'Wait {minutes} minutes, then try again.';
export const waitParams = (s: number): { text: string; params: Record<string, number> } => (s < 60 ? { text: WAIT_SECONDS, params: { seconds: s } } : { text: WAIT_MINUTES, params: { minutes: Math.ceil(s / 60) } });
const fill = (t: { text: string; params: Record<string, number> }) => t.text.replace(/\{(\w+)\}/g, (_m, k: string) => String(t.params[k]));

/** Takes one attempt for (kind, subject, source). Throws Throttled when the source is blocked, the pair has to wait, or the shared budget of the attack state is used up; otherwise returns how many attempts this makes. */
export async function takeSignIn(db: Db, kind: Kind, subject: string, ip: string, now: Date, st?: Standing): Promise<{ fails: number }> {
  // a known device is counted on the device itself: neither the source limit nor the source's pair delay applies to it
  const key = st?.deviceKey ? `dev:${st.deviceKey.slice(0, 32)}` : ip;
  if (!st?.deviceKey && (await rateLimit.used(db, `signin-fail:ip:${ip}`, 600_000, now)) >= ipFailLimit()) throw new Throttled(600, 'Too many attempts from here. Wait a few minutes and try again.');
  // One atomic statement. In READ COMMITTED a second parallel statement waits for the first and then sees its next_allowed_at, so the WHERE refuses it.
  const r = (await db.query(
    `INSERT INTO signin_fail AS s (kind, subject, ip_key, fails, last_fail_at, next_allowed_at) VALUES ($1, $2, $3, 1, $4::timestamptz, $4::timestamptz + make_interval(secs => $5::double precision))
     ON CONFLICT (kind, subject, ip_key) DO UPDATE SET fails = s.fails + 1, last_fail_at = $4::timestamptz,
       next_allowed_at = $4::timestamptz + make_interval(secs => CASE WHEN s.fails + 1 <= $6::int THEN 0 ELSE LEAST($7::double precision, power(2, s.fails + 1 - 2)) END)
     WHERE s.next_allowed_at IS NULL OR s.next_allowed_at <= $4::timestamptz
     RETURNING fails`, [kind, subject, key, now, delaySeconds(1), FREE_TRIES, MAX_WAIT_SECONDS])).rows[0];
  if (!r) {
    const w = (await db.query(`SELECT next_allowed_at FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3`, [kind, subject, key])).rows[0]?.next_allowed_at as Date | undefined;
    throw new Throttled(Math.max(1, Math.ceil(((w ? new Date(w).getTime() : now.getTime()) - now.getTime()) / 1000)), 'wait');
  }
  // the attack state: only an unknown source, on an account (or an address with no account) with no second factor, takes a turn from the shared budget
  if (st && !st.deviceKey && !st.knownSource && !st.hasMfa && (await attackActive(db, kind, subject, now))) {
    const h = await rateLimit.hit(db, `signin-budget-h:${subject}`, 3_600_000, now);
    const d = await rateLimit.hit(db, `signin-budget-d:${subject}`, 86_400_000, now);
    if (h > BUDGET_PER_HOUR || d > BUDGET_PER_DAY) {
      const untilNext = h > BUDGET_PER_HOUR ? 3600 - Math.floor((now.getTime() % 3_600_000) / 1000) : 86_400 - Math.floor((now.getTime() % 86_400_000) / 1000);
      throw new Throttled(untilNext, NEW_PLACES_REFUSED, true);
    }
  }
  return { fails: Number(r.fails) };
}

/** Is the attack state on for this account (or address) now? */
export async function attackActive(db: Db, kind: Kind, subject: string, now: Date): Promise<boolean> {
  return !!(await db.query(`SELECT 1 FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3 AND next_allowed_at > $4::timestamptz`, [kind, subject, ATTACK_KEY, now])).rows[0];
}
export const throttleMessage = (e: Throttled): string => (e.message === 'wait' ? fill(waitParams(e.waitSeconds)) : e.message);
/** The same, as a template and its parameters (what the API sends, so the web can translate it). */
export const throttleText = (e: Throttled): { text: string; params: Record<string, number> } => (e.message === 'wait' ? waitParams(e.waitSeconds) : { text: e.message, params: {} });

/** The attempt failed: count it against the source (not for a known device, which counts on itself), and, when the source is not known, against the account's unknown-source count that starts the attack state. */
export async function noteFailure(db: Db, kind: Kind, subject: string, ip: string, now: Date, o: { perAddress?: boolean; standing?: Standing } = {}): Promise<{ accountFailsLastHour: number; attackStarted: boolean }> {
  let attackStarted = false;
  if (o.perAddress !== false) {
    const st = o.standing;
    if (!st?.deviceKey) await rateLimit.hit(db, `signin-fail:ip:${ip}`, 600_000, now);
    if (!st?.deviceKey && !st?.knownSource) {
      // failures from not-known sources only: 15-minute windows; at the limit the attack state begins (30 minutes), and every further such failure renews it
      if ((await rateLimit.hit(db, `signin-fail:unk:${subject}`, 15 * 60_000, now)) >= accountFailLimit()) {
        const was = await attackActive(db, kind, subject, now);
        await db.query(
          `INSERT INTO signin_fail AS s (kind, subject, ip_key, fails, last_fail_at, next_allowed_at) VALUES ($1, $2, $3, 0, $4::timestamptz, $4::timestamptz + make_interval(mins => $5))
           ON CONFLICT (kind, subject, ip_key) DO UPDATE SET next_allowed_at = EXCLUDED.next_allowed_at, last_fail_at = EXCLUDED.last_fail_at`, [kind, subject, ATTACK_KEY, now, ATTACK_MINUTES]);
        attackStarted = !was;
      }
    }
  }
  const r = (await db.query(`SELECT coalesce(sum(fails), 0) AS n FROM signin_fail WHERE kind = $1 AND subject = $2 AND last_fail_at > $3::timestamptz - interval '1 hour'`, [kind, subject, now])).rows[0];
  return { accountFailsLastHour: Number(r.n), attackStarted };
}

/** The right password: this source (or this device) starts again at zero. Other sources keep their own delays. */
export async function clearSignIn(db: Db, kind: Kind, subject: string, ip: string, st?: Standing): Promise<void> {
  await db.query(`DELETE FROM signin_fail WHERE kind = $1 AND subject = $2 AND ip_key = $3`, [kind, subject, st?.deviceKey ? `dev:${st.deviceKey.slice(0, 32)}` : ip]);
}
