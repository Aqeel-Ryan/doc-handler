import type { Db } from './index.ts';

/**
 * A fixed-window counter in the database, shared by every instance (MARSA-SEC-025, 028). `hit` counts one event and says how many there have been in this window; `used` reads the count
 * without counting; `allow` is hit-and-compare. A window is `windowMs` long and starts on a multiple of it, so a burst at a boundary can reach twice `max`: these are brakes, not meters.
 */
const windowStart = (now: Date, windowMs: number) => new Date(Math.floor(now.getTime() / windowMs) * windowMs);

export async function hit(db: Db, key: string, windowMs: number, now = new Date()): Promise<number> {
  const r = await db.query(`INSERT INTO rate_hit (key, window_start, n) VALUES ($1, $2, 1) ON CONFLICT (key, window_start) DO UPDATE SET n = rate_hit.n + 1 RETURNING n`, [key.slice(0, 300), windowStart(now, windowMs)]);
  if (Math.random() < 0.01) await db.query(`DELETE FROM rate_hit WHERE window_start < now() - interval '1 day'`).catch(() => undefined);
  return Number(r.rows[0].n);
}
export async function used(db: Db, key: string, windowMs: number, now = new Date()): Promise<number> {
  const r = await db.query(`SELECT n FROM rate_hit WHERE key = $1 AND window_start = $2`, [key.slice(0, 300), windowStart(now, windowMs)]);
  return r.rows[0] ? Number(r.rows[0].n) : 0;
}
export async function allow(db: Db, key: string, max: number, windowMs: number, now = new Date()): Promise<boolean> {
  return (await hit(db, key, windowMs, now)) <= max;
}
