import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import {
  assertSafeAuthConfig, beginSignIn, changePassword, confirmMfaSetup, forgetKnown, NEW_PLACES_REFUSED, resetOwnerAccess, signOut, sourceKey, startMfaSetup, subjectOf,
  ACCOUNT_FAILS_PER_15_MIN, BUDGET_PER_HOUR, type AuthError, type SignInStep,
} from '../src/index.ts';
import { auditCount, connect, newCompany, newUser, outcome, PASSWORD, tally, totp, uniqueEmail, wrong } from './helpers.ts';

/**
 * THE LOCKOUT RULE (docs/records/LOCKOUT-PROPOSAL.md, round 2.1): a stranger who knows an address cannot keep that person out. Counts are per address and source; a known device has its own counter; ten
 * failures from unknown sources start an attack state (30 minutes) that refuses nobody by itself and only gives unknown sources, on an account with no second factor, one shared budget of password checks.
 * All times are fixed inside one hour-long counting window so the fixed windows of the counters cannot split a test.
 */
let db: Db, T: string;
const base = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 60_000);
const at = (sec: number) => new Date(base.getTime() + sec * 1000);
beforeAll(async () => { db = connect(); ({ tenantId: T } = await newCompany(db, 'Lockout Rule Co')); });
afterAll(async () => { await db.end(); });

const code = async (p: Promise<unknown>) => (await p.then(() => ({ code: 'ok', message: '' }), (e: AuthError) => ({ code: e.code, message: e.message })));
const signedIn = async (email: string, o: { ip: string; now?: Date; deviceToken?: string | null }) => { const r = await beginSignIn(db, email, PASSWORD, { now: o.now ?? at(0), ip: o.ip, deviceToken: o.deviceToken }); if (r.kind !== 'signed_in') throw new Error('expected a session'); return r.session; };
/** Wrong passwords from n different sources (one try each, so no pair delay applies). */
const spray = async (email: string, n: number, prefix: string, now: Date) => { for (let i = 0; i < n; i++) await beginSignIn(db, email, wrong, { now, ip: `${prefix}.${i}.1` }).catch(() => undefined); };
const failedChecks = (userId: string) => auditCount(db, T, userId, 'auth.sign_in_failed');

describe('part 1: no account-wide lock; a known device', () => {
  it('wrong passwords from many sources do not lock the person out: the state starts after ten, and the right password still gets in from a new place while the shared budget lasts', async () => {
    const u = await newUser(db, T, 'coordinator');
    await spray(u.email, 15, '10.70', at(0));
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(1), ip: '10.70.200.1' }))).toBe('ok');
    expect(await auditCount(db, T, u.id, 'auth.sign_in_locked')).toBe(0);   // the old account-wide lock is gone
  });
  it('a wrong password from source B never touches source A: A keeps its three free tries and no wait', async () => {
    const u = await newUser(db, T, 'coordinator');
    for (let i = 0; i < 6; i++) await beginSignIn(db, u.email, wrong, { now: at(i), ip: '10.71.2.2' }).catch(() => undefined);   // B runs into its own wait
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(7), ip: '10.71.1.1' }))).toBe('invalid');
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(7), ip: '10.71.1.1' }))).toBe('invalid');
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(7), ip: '10.71.1.1' }))).toBe('invalid');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(7), ip: '10.71.1.1' }))).toBe('ok');
    const rows = (await db.query(`SELECT ip_key, fails FROM signin_fail WHERE subject = $1 AND ip_key LIKE '10.71.%' ORDER BY ip_key`, [subjectOf(u.email)])).rows;
    expect(rows.find((r) => r.ip_key === '10.71.2.2')!.fails).toBeGreaterThanOrEqual(4);
  });
  it('a full sign-in issues a device cookie (only its hash is kept) and makes the source known; the audit says whether the device and the source were known', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signedIn(u.email, { ip: '10.72.1.1' });
    expect(s.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = (await withTenant(db, T, (tx) => tx.query(`SELECT kind, key_hash FROM signin_known WHERE user_id = $1 ORDER BY kind`, [u.id]))).rows;
    expect(rows.map((r) => r.kind)).toEqual(['device', 'source']);
    expect(JSON.stringify(rows)).not.toContain(s.deviceToken!);   // the token itself is never stored
    expect(JSON.stringify(rows)).not.toContain('10.72.1.1');
    const again = await signedIn(u.email, { ip: '10.72.1.1', deviceToken: s.deviceToken, now: at(5) });
    expect(again.deviceToken).toBe(s.deviceToken);   // the same browser keeps its cookie
    const last = (await withTenant(db, T, (tx) => tx.query(`SELECT data FROM audit_entry WHERE action = 'auth.signed_in' AND entity_id = $1 ORDER BY at DESC LIMIT 1`, [u.id]))).rows[0].data;
    expect(last).toMatchObject({ known_device: true, new_source: false });
    const other = await signedIn(u.email, { ip: '10.72.9.9', now: at(6) });
    expect(other.deviceToken).not.toBe(s.deviceToken);
    expect((await withTenant(db, T, (tx) => tx.query(`SELECT data FROM audit_entry WHERE action = 'auth.signed_in' AND entity_id = $1 ORDER BY at DESC LIMIT 1`, [u.id]))).rows[0].data).toMatchObject({ known_device: false, new_source: true });
    expect((await withTenant(db, T, (tx) => tx.query(`SELECT count(*)::int AS n FROM auth_session WHERE user_id = $1 AND new_place`, [u.id]))).rows[0].n).toBe(1);   // only the sign-in from the new place carries the notice
  });
  it('a known device signs in at once after 25 wrong passwords from other sources and with the shared budget used up; the same person without the cookie, from a new place, is refused', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signedIn(u.email, { ip: '10.73.1.1' });
    await spray(u.email, 25, '10.73.5', at(10));
    for (let i = 0; i < BUDGET_PER_HOUR + 1; i++) await beginSignIn(db, u.email, wrong, { now: at(11), ip: `10.73.6.${i}` }).catch(() => undefined);   // the budget is gone
    const refused = await code(beginSignIn(db, u.email, PASSWORD, { now: at(12), ip: '10.73.7.7' }));
    expect(refused).toEqual({ code: 'locked', message: NEW_PLACES_REFUSED });
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(12), ip: '10.73.7.7', deviceToken: s.deviceToken }))).toBe('ok');   // the known device
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(13), ip: '10.73.1.1' }))).toBe('ok');   // the known source
  });
  it('an outsider on the same network cannot slow a known device: the source limit and the source delays do not apply to it', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signedIn(u.email, { ip: '10.74.1.1' });
    for (let i = 0; i < 40; i++) await beginSignIn(db, u.email, wrong, { now: at(20), ip: '10.74.1.1' }).catch(() => undefined);   // the outsider, on the person's own network
    expect(await code(beginSignIn(db, u.email, PASSWORD, { now: at(21), ip: '10.74.1.1' }))).toMatchObject({ code: 'locked' });   // that SOURCE is stopped, for a browser with no cookie
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(21), ip: '10.74.1.1', deviceToken: s.deviceToken }))).toBe('ok');   // the person's browser is not
    // the device has its own counter: three free tries, then its own wait, which the right password clears
    for (let i = 0; i < 4; i++) await beginSignIn(db, u.email, wrong, { now: at(30), ip: '10.74.1.1', deviceToken: s.deviceToken }).catch(() => undefined);
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(31), ip: '10.74.1.1', deviceToken: s.deviceToken }))).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(60), ip: '10.74.1.1', deviceToken: s.deviceToken }))).toBe('ok');
  });
  it('a device cookie of another account, or a made-up one, is nothing', async () => {
    const a = await newUser(db, T, 'coordinator'), b = await newUser(db, T, 'coordinator');
    const sa = await signedIn(a.email, { ip: '10.75.1.1' });
    await spray(b.email, 30, '10.75.5', at(0));
    for (let i = 0; i < BUDGET_PER_HOUR + 1; i++) await beginSignIn(db, b.email, wrong, { now: at(1), ip: `10.75.6.${i}` }).catch(() => undefined);
    expect(await code(beginSignIn(db, b.email, PASSWORD, { now: at(2), ip: '10.75.9.9', deviceToken: sa.deviceToken }))).toMatchObject({ code: 'locked', message: NEW_PLACES_REFUSED });
    expect(await code(beginSignIn(db, b.email, PASSWORD, { now: at(2), ip: '10.75.9.9', deviceToken: 'made-up-token' }))).toMatchObject({ code: 'locked', message: NEW_PLACES_REFUSED });
  });
  it('the devices and sources are forgotten when the password changes, and when the server reset runs (the way back)', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signedIn(u.email, { ip: '10.76.1.1' });
    const countOf = async (id: string) => (await withTenant(db, T, (tx) => tx.query(`SELECT count(*)::int AS n FROM signin_known WHERE user_id = $1`, [id]))).rows[0].n;
    const count = () => countOf(u.id);
    expect(await count()).toBe(2);
    await changePassword(db, T, u.id, PASSWORD, 'a brand new password 9', null);
    expect(await count()).toBe(0);
    await signOut(db, s.sessionToken);
    // Owner reset, by the server procedure: clears known devices, the attack state, the budget and the delays of the account
    const owner = await newUser(db, T, 'owner');
    await spray(owner.email, 12, '10.77', at(0));
    await signedIn(owner.email, { ip: '10.77.1.1', now: at(1) });
    expect(await countOf(owner.id)).toBe(2);
    await resetOwnerAccess(db, owner.email, { newPassword: 'brand-new-password-1', clearMfa: false }, 'system:test');
    expect((await db.query(`SELECT count(*)::int AS n FROM signin_fail WHERE subject = $1`, [subjectOf(owner.email)])).rows[0].n).toBe(0);
    expect((await withTenant(db, T, (tx) => tx.query(`SELECT count(*)::int AS n FROM signin_known WHERE user_id = $1`, [owner.id]))).rows[0].n).toBe(0);
    expect((await beginSignIn(db, owner.email, 'brand-new-password-1', { now: at(2), ip: '10.77.99.99' })).kind).toBe('signed_in');
    await forgetKnown(db, T, u.id);
  });
});

describe('part 2: the attack state and the shared budget', () => {
  it('ten failures from unknown sources start it once, audited with counts only, told in the app (a record, an Admin alert); nobody is locked', async () => {
    const u = await newUser(db, T, 'coordinator');
    await spray(u.email, ACCOUNT_FAILS_PER_15_MIN - 1, '10.80', at(0));
    expect(await auditCount(db, T, u.id, 'auth.sign_in_attack_started')).toBe(0);
    await beginSignIn(db, u.email, wrong, { now: at(1), ip: '10.80.100.1' }).catch(() => undefined);
    expect(await auditCount(db, T, u.id, 'auth.sign_in_attack_started')).toBe(1);
    await spray(u.email, 5, '10.81', at(2));   // renewed by each failure, started only once
    expect(await auditCount(db, T, u.id, 'auth.sign_in_attack_started')).toBe(1);
    expect(await auditCount(db, T, u.id, 'auth.sign_in_locked')).toBe(0);
    const rec = (await withTenant(db, T, (tx) => tx.query(`SELECT failures, sources FROM account_lockout WHERE user_id = $1`, [u.id]))).rows;
    expect(rec).toHaveLength(1);
    const audit = (await withTenant(db, T, (tx) => tx.query(`SELECT data FROM audit_entry WHERE action = 'auth.sign_in_attack_started' AND entity_id = $1`, [u.id]))).rows[0].data;
    expect(JSON.stringify(audit)).not.toContain(wrong);   // no password in the audit
  });
  it('failures from a KNOWN source or device do not count toward it', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signedIn(u.email, { ip: '10.82.1.1' });
    for (let i = 0; i < 30; i++) await beginSignIn(db, u.email, wrong, { now: at(i), ip: '10.82.1.1', deviceToken: s.deviceToken }).catch(() => undefined);
    for (let i = 0; i < 30; i++) await beginSignIn(db, u.email, wrong, { now: at(100 + i), ip: '10.82.1.1' }).catch(() => undefined);
    expect(await auditCount(db, T, u.id, 'auth.sign_in_attack_started')).toBe(0);
  });
  it('no second factor: after the state begins, unknown sources share 10 checks an hour; the 11th is refused UNCHECKED, in one sentence, once-an-hour audit; a ghost address gets the same words', async () => {
    const real = await newUser(db, T, 'coordinator'), ghost = uniqueEmail('nobody');
    const run = async (email: string, prefix: string) => {
      await spray(email, ACCOUNT_FAILS_PER_15_MIN, prefix, at(0));   // the state begins with the tenth
      const out: string[] = [];
      for (let i = 0; i < BUDGET_PER_HOUR + 3; i++) { const r = await code(beginSignIn(db, email, wrong, { now: at(1), ip: `${prefix}.200.${i}` })); out.push(`${r.code}:${r.message}`); }
      return out;
    };
    const a = await run(real.email, '10.83'), b = await run(ghost, '10.84');
    expect(a).toEqual(b);   // same codes, same words, real or not
    expect(tally(a.map((x) => x.split(':')[0]!))).toEqual({ invalid: BUDGET_PER_HOUR, locked: 3 });
    expect(a.slice(BUDGET_PER_HOUR)).toEqual(Array(3).fill(`locked:${NEW_PLACES_REFUSED}`));
    // refused unchecked: only the ten checks were audited as failed (the ten of the spray, the ten of the budget)
    expect(await failedChecks(real.id)).toBe(ACCOUNT_FAILS_PER_15_MIN + BUDGET_PER_HOUR);
    expect(await auditCount(db, T, real.id, 'auth.sign_in_budget_exhausted')).toBe(1);   // once an hour, not once per refusal
    // even the right password is refused unchecked from a new place while the budget is used up
    expect(await code(beginSignIn(db, real.email, PASSWORD, { now: at(2), ip: '10.83.250.1' }))).toEqual({ code: 'locked', message: NEW_PLACES_REFUSED });
  });
  it('the budget is for the whole account: the first right password from a new place during the state still gets in (a turn is taken, not a lock)', async () => {
    const u = await newUser(db, T, 'coordinator');
    await spray(u.email, ACCOUNT_FAILS_PER_15_MIN, '10.85', at(0));
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(1), ip: '10.85.201.1' }))).toBe('ok');
  });
  it('30 parallel guesses from 30 different new places: once the state has begun at most ten are checked; the rest are refused unchecked', async () => {
    const u = await newUser(db, T, 'coordinator');
    await spray(u.email, ACCOUNT_FAILS_PER_15_MIN, '10.88', at(0));
    const before = await failedChecks(u.id);
    const out = tally(await Promise.all(Array.from({ length: 30 }, (_, i) => outcome(beginSignIn(db, u.email, wrong, { now: at(1), ip: `10.88.${100 + i}.1` })))));
    expect(out.invalid ?? 0, JSON.stringify(out)).toBeLessThanOrEqual(BUDGET_PER_HOUR);
    expect((out.invalid ?? 0) + (out.locked ?? 0)).toBe(30);
    expect((await failedChecks(u.id)) - before).toBeLessThanOrEqual(BUDGET_PER_HOUR);   // guesses really verified
  });
  it('an account WITH a second factor and an address with no account say the same words at the password step (a wrong password), state or not', async () => {
    const real = await newUser(db, T, 'coordinator'), ghost = uniqueEmail('nobody');
    const { secret } = await startMfaSetup(db, T, real.id, real.email, PASSWORD);
    await confirmMfaSetup(db, T, real.id, totp(secret, at(0)), at(0));
    const run = async (email: string, prefix: string) => {
      const out: string[] = [];
      for (let i = 0; i < 25; i++) { const r = await code(beginSignIn(db, email, wrong, { now: at(1), ip: `${prefix}.${i}.1` })); out.push(`${r.code}:${r.message}`); }
      return out;
    };
    const a = await run(real.email, '10.89'), b = await run(ghost, '10.90');
    // The ghost has no second factor, so after the state begins it takes the shared budget (11th attempt on: refused); the real account WITH a factor is not capped. The WORDS of every answer that is
    // given are the same kind (the one sentence for a wrong password, or the one sentence for new places); which of the two it is can differ only by the factor, which the proposal states as residual risk 2.
    expect(a.every((x) => x === `invalid:${'Email or password is incorrect.'}`)).toBe(true);
    expect(b.slice(0, 20).every((x) => x === a[0])).toBe(true);   // the ten before the state and the ten of the budget: the same sentence as the real account
    expect(b.slice(20).every((x) => x === `locked:${NEW_PLACES_REFUSED}`)).toBe(true);
  });
  it('the state ends 30 minutes after the last unknown failure: the budget no longer applies', async () => {
    const u = await newUser(db, T, 'coordinator');
    await spray(u.email, ACCOUNT_FAILS_PER_15_MIN, '10.86', at(0));
    for (let i = 0; i < BUDGET_PER_HOUR + 1; i++) await beginSignIn(db, u.email, wrong, { now: at(1), ip: `10.86.200.${i}` }).catch(() => undefined);
    expect((await code(beginSignIn(db, u.email, PASSWORD, { now: at(2), ip: '10.86.250.1' }))).code).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(32 * 60), ip: '10.86.250.1' }))).toBe('ok');   // 30 minutes after the last failure
  });
  it('an account WITH a second factor: the password step is not capped by the budget (a right password alone opens nothing), and the code is the gate', async () => {
    const u = await newUser(db, T, 'coordinator');
    const { secret } = await startMfaSetup(db, T, u.id, u.email, PASSWORD);
    await confirmMfaSetup(db, T, u.id, totp(secret, at(0)), at(0));
    await spray(u.email, ACCOUNT_FAILS_PER_15_MIN, '10.87', at(1));
    const outs: string[] = [];
    for (let i = 0; i < BUDGET_PER_HOUR + 5; i++) { const r = (await beginSignIn(db, u.email, PASSWORD, { now: at(2), ip: `10.87.220.${i}` }).catch((e) => e)) as SignInStep | AuthError; outs.push('kind' in r ? r.kind : r.code); }
    expect(new Set(outs)).toEqual(new Set(['mfa']));   // never refused at the password step; no session either
    expect((await withTenant(db, T, (tx) => tx.query(`SELECT count(*)::int AS n FROM auth_session WHERE user_id = $1`, [u.id]))).rows[0].n).toBe(0);
  });
});

describe('part 3: the trusted source', () => {
  it('IPv6 is counted per /64; IPv4 and an IPv4-mapped address as they are', () => {
    expect(sourceKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(sourceKey('2001:0db8:0001:0002:1:2:3:4'));
    expect(sourceKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).not.toBe(sourceKey('2001:db8:1:3:aaaa:bbbb:cccc:dddd'));
    expect(sourceKey('2001:db8::1')).toBe(sourceKey('2001:db8:0:0:ffff::9'));
    expect(sourceKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(sourceKey('203.0.113.9')).toBe('203.0.113.9');
    expect(sourceKey('unknown')).toBe('unknown');
  });
  it('an attacker changing the last digits of an IPv6 address stays one source: one pair row, one source limit', async () => {
    const u = await newUser(db, T, 'coordinator');
    for (let i = 0; i < 5; i++) await beginSignIn(db, u.email, wrong, { now: at(i), ip: `2001:db8:77:1:${i}:${i}:${i}:${i}` }).catch(() => undefined);
    const rows = (await db.query(`SELECT ip_key, fails FROM signin_fail WHERE subject = $1`, [subjectOf(u.email)])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].fails).toBeGreaterThanOrEqual(4);
  });
  it('production refuses to start without INTERNAL_PROXY_SECRET (at least 24 characters); with it that problem is gone', () => {
    const prod = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
    expect(() => assertSafeAuthConfig(prod)).toThrow(/INTERNAL_PROXY_SECRET/);
    expect(() => assertSafeAuthConfig({ ...prod, INTERNAL_PROXY_SECRET: 'too-short' })).toThrow(/INTERNAL_PROXY_SECRET/);
    const ok = { ...prod, WEB_ORIGIN: 'https://spot.example', DATABASE_URL: 'postgres://u:p@db/x', MFA_KEY: Buffer.alloc(32, 7).toString('base64'), INTERNAL_PROXY_SECRET: 'a-shared-secret-of-24-chars!' } as NodeJS.ProcessEnv;
    expect(() => assertSafeAuthConfig(ok)).not.toThrow();   // with the secret and the other production settings it starts
    const { INTERNAL_PROXY_SECRET: _gone, ...without } = ok;
    expect(() => assertSafeAuthConfig(without as NodeJS.ProcessEnv)).toThrow(/INTERNAL_PROXY_SECRET/);
    expect(() => assertSafeAuthConfig({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).not.toThrow();   // development is untouched
  });
});
