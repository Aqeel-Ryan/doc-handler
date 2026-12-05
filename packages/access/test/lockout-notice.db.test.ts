import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginSignIn, lockoutAlertText, takeLockoutNotice, ACCOUNT_FAILS_PER_15_MIN } from '../src/index.ts';
import { withTenant, type Db } from '@spot/db';
import { connect, newCompany, newUser, outcome, PASSWORD, uniqueEmail, wrong } from './helpers.ts';

/** Owner's rule: no sign-in alert email. A lock is recorded, told to the person once at their next sign-in, and raised as an in-app alert for the Owner role (the Admin once it exists). */
let db: Db, T: string, OWNER: { id: string; email: string }, ADMIN: { id: string; email: string };
const t0 = new Date();
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);
beforeAll(async () => { db = connect(); ({ tenantId: T, owner: OWNER, admin: ADMIN } = await newCompany(db, 'Lockout Notice Co')); });
afterAll(async () => { await db.end(); });

const lockIt = async (email: string, sources: number, ipBase: string, now: Date) => {
  for (let i = 0; i < ACCOUNT_FAILS_PER_15_MIN; i++) await beginSignIn(db, email, wrong, { now, ip: `${ipBase}.${i % sources}` }).catch(() => undefined);
};
const rows = (tenant: string, sql: string, args: unknown[] = []) => withTenant(db, tenant, async (tx) => (await tx.query(sql, args)).rows);

describe('the lock is recorded and told in the app, never by email', () => {
  it('records the lock with its counts and raises an alert for the Admin (not the Owner); the person is told once at their next sign-in', async () => {
    const u = await newUser(db, T, 'coordinator');
    await lockIt(u.email, 10, '10.60.1', t0);
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(60), ip: '10.60.1.99' }))).toBe('locked');
    const rec = await rows(T, `SELECT failures, sources, seen_at, locked_until > locked_at AS later FROM account_lockout WHERE user_id = $1`, [u.id]);
    expect(rec).toHaveLength(1);
    expect(rec[0]).toMatchObject({ failures: ACCOUNT_FAILS_PER_15_MIN, sources: 10, seen_at: null, later: true });
    // the Admin's alert: counts and the person's name, no address
    const name = (await rows(T, `SELECT display_name FROM app_user WHERE id = $1`, [u.id]))[0]!.display_name as string;
    const alerts = await rows(T, `SELECT kind, text, read_at FROM alert WHERE user_id = $1 AND kind = 'account_locked' AND text LIKE $2`, [ADMIN.id, `${name}:%`]);
    expect(await rows(T, `SELECT 1 FROM alert WHERE user_id = $1 AND kind = 'account_locked'`, [OWNER.id])).toHaveLength(0);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).toBe(lockoutAlertText(name, ACCOUNT_FAILS_PER_15_MIN, 10));
    expect(alerts[0]!.text).not.toContain('@');
    expect(alerts[0]!.text).not.toMatch(/10\.60\.1/);
    // the person signs in after the lock ended and is told, once
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(16 * 60), ip: '10.60.1.50' }))).toBe('ok');
    const n = await takeLockoutNotice(db, T, u.id, at(16 * 60));
    expect(n).toMatchObject({ failures: ACCOUNT_FAILS_PER_15_MIN, sources: 10 });
    expect(new Date(n!.lockedAt).getTime()).toBe(t0.getTime());
    expect(await takeLockoutNotice(db, T, u.id, at(16 * 60 + 5))).toBeNull();
    expect((await rows(T, `SELECT seen_at FROM account_lockout WHERE user_id = $1`, [u.id]))[0]!.seen_at).not.toBeNull();
  });
  it('counts the sources: ten wrong attempts from two addresses is two sources', async () => {
    const u = await newUser(db, T, 'coordinator');
    // two sources, 5 tries each, 10 s apart: past the per-address waits (3 free tries, then 4 s, 8 s ...)
    const aligned = Math.floor(Date.now() / 900_000) * 900_000 + 60_000;   // inside one 15-minute counting window whatever the time of day
    let k = 0;
    for (let i = 0; i < ACCOUNT_FAILS_PER_15_MIN; i++) { await beginSignIn(db, u.email, wrong, { now: new Date(aligned + i * 10_000), ip: `10.61.1.${i % 2}` }).catch(() => undefined); k++; }
    const rec = await rows(T, `SELECT sources, failures FROM account_lockout WHERE user_id = $1`, [u.id]);
    expect(k).toBe(10); expect(rec).toHaveLength(1);
    expect(rec[0]).toMatchObject({ sources: 2, failures: ACCOUNT_FAILS_PER_15_MIN });
  });
  it('a lock is recorded once, not once per refused attempt; a second lock later is a second notice', async () => {
    const u = await newUser(db, T, 'coordinator');
    await lockIt(u.email, 10, '10.62.1', t0);
    for (let i = 0; i < 5; i++) await beginSignIn(db, u.email, wrong, { now: at(30 + i), ip: '10.62.2.1' }).catch(() => undefined);   // refused while locked
    expect(await rows(T, `SELECT 1 FROM account_lockout WHERE user_id = $1`, [u.id])).toHaveLength(1);
    expect(await takeLockoutNotice(db, T, u.id, at(1000))).not.toBeNull();
    await lockIt(u.email, 10, '10.62.3', at(2 * 3600));
    expect(await rows(T, `SELECT 1 FROM account_lockout WHERE user_id = $1`, [u.id])).toHaveLength(2);
    expect(await takeLockoutNotice(db, T, u.id, at(2 * 3600 + 60))).not.toBeNull();
    expect(await takeLockoutNotice(db, T, u.id, at(2 * 3600 + 61))).toBeNull();
  });
  it('an address with no account leaves no record and no alert (no enumeration); a company never sees another company\'s record', async () => {
    const ghost = uniqueEmail('nobody');
    await lockIt(ghost, 10, '10.63.1', t0);
    expect(await rows(T, `SELECT 1 FROM account_lockout al JOIN app_user u ON u.id = al.user_id WHERE u.email = $1`, [ghost])).toHaveLength(0);
    const other = await newCompany(db, 'Other Co');
    const u = await newUser(db, T, 'coordinator');
    await lockIt(u.email, 10, '10.64.1', t0);
    expect(await takeLockoutNotice(db, other.tenantId, u.id, at(1000))).toBeNull();
    expect(await rows(other.tenantId, `SELECT 1 FROM account_lockout`)).toHaveLength(0);
    expect(await takeLockoutNotice(db, T, u.id, at(1000))).not.toBeNull();
  });
  it('the lock rule itself is unchanged: 10 failures lock for 15 minutes from every address', async () => {
    const u = await newUser(db, T, 'coordinator');
    await lockIt(u.email, 10, '10.65.1', t0);
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(14 * 60), ip: '10.65.9.9' }))).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(16 * 60), ip: '10.65.9.9' }))).toBe('ok');
  });
});
