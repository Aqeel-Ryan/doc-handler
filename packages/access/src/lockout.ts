import type { Db } from '@spot/db';

/**
 * Account lockout that cannot be beaten by sending guesses in parallel.
 *
 * Reading the failure count, spending a second on the slow password hash and then writing "the count I read, plus one" lets a burst of requests all read the same count, so the counter never
 * reaches its limit. Instead an attempt is TAKEN from the account in one atomic UPDATE before anything slow happens; once the limit is used up, further attempts are refused without being
 * checked at all. However many requests arrive at once, at most `max` guesses are ever verified until the lock ends.
 *
 * `table` and `key` are fixed names chosen by the callers in this package, never request data.
 */
export interface Lockout { table: 'auth_credential'; key: 'user_id'; count: 'failed_count' | 'mfa_failed_count'; until: 'locked_until' | 'mfa_locked_until'; max: number; minutes: number }

/** Takes one attempt. `allowed` is false when the account is locked or this attempt is past the limit (and then the lock is set). `count` is how many attempts this one makes in the current window. */
export async function takeAttempt(db: Db, l: Lockout, id: string, now: Date): Promise<{ allowed: boolean; count: number }> {
  const r = (await db.query(
    `UPDATE ${l.table} SET ${l.count} = ${l.count} + 1 WHERE ${l.key} = $1 AND (${l.until} IS NULL OR ${l.until} <= $2) RETURNING ${l.count} AS n`, [id, now])).rows[0];
  if (!r) return { allowed: false, count: 0 };
  const n = Number(r.n);
  if (n > l.max) { await lockNow(db, l, id, now); return { allowed: false, count: n }; }
  return { allowed: true, count: n };
}

/** Locks the account for `minutes` and starts the count again from zero (only if it is not locked already). */
export async function lockNow(db: Db, l: Lockout, id: string, now: Date): Promise<void> {
  await db.query(
    `UPDATE ${l.table} SET ${l.count} = 0, ${l.until} = $2::timestamptz + make_interval(mins => $3) WHERE ${l.key} = $1 AND (${l.until} IS NULL OR ${l.until} <= $2)`, [id, now, l.minutes]);
}

/** The right password (or code) was given: forget the failures. */
export async function clearAttempts(db: Db, l: Lockout, id: string): Promise<void> {
  await db.query(`UPDATE ${l.table} SET ${l.count} = 0, ${l.until} = NULL WHERE ${l.key} = $1`, [id]);
}
