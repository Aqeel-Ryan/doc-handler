import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  beginSignIn, completeMfaSignIn, confirmMfaSetup, disableMfa, mfaStatus, MFA_FAILS_PER_SOURCE, MFA_FAILS_UNKNOWN_PER_HOUR, MFA_LOCK_AFTER, MFA_LOCK_MINUTES, MFA_MAX_ATTEMPTS, openSecret, resetMfaForUser, sessionUser, setMfaRequired, startMfaSetup, userHasMfa, RECOVERY_CODE_COUNT,
} from '../src/index.ts';
import { withTenant, type Db } from '@spot/db';
import { auditCount, connect, newCompany, newUser, outcome, PASSWORD, tally, totp, wrong, wrongCode } from './helpers.ts';

let db: Db, T: string, OWNER: { id: string; email: string };
const t0 = new Date();
const min = (n: number) => new Date(t0.getTime() + n * 60_000);

beforeAll(async () => { db = connect(); ({ tenantId: T, owner: OWNER } = await newCompany(db, 'Mfa Co')); });
afterAll(async () => { await db.end(); });

async function withMfa(role: 'owner' | 'admin' | 'coordinator' = 'coordinator') {
  const u = await newUser(db, T, role);
  const { secret, otpauth } = await startMfaSetup(db, T, u.id, u.email, PASSWORD);
  const recovery = await confirmMfaSetup(db, T, u.id, totp(secret, t0), t0);
  return { ...u, secret, otpauth, recovery };
}
const challenge = async (email: string, now: Date, deviceToken?: string | null) => { const r = await beginSignIn(db, email, PASSWORD, { now, deviceToken, ip: '10.99.99.99' }); if (r.kind !== 'mfa') throw new Error('expected a second step'); return r.challenge; };

describe('setting up two-step sign-in', () => {
  it('needs the password, shows pending until a code confirms, then gives ten recovery codes once', async () => {
    const u = await newUser(db, T, 'coordinator');
    expect(await outcome(startMfaSetup(db, T, u.id, u.email, wrong))).toBe('invalid');
    const { secret, otpauth } = await startMfaSetup(db, T, u.id, u.email, PASSWORD);
    expect(otpauth).toContain(`secret=${secret}`);
    expect(await mfaStatus(db, T, u.id)).toMatchObject({ enabled: false, pending: true, required_by_company: false });
    expect(await outcome(confirmMfaSetup(db, T, u.id, wrongCode(secret, t0), t0))).toBe('invalid');
    const codes = await confirmMfaSetup(db, T, u.id, totp(secret, t0), t0);
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    expect(await mfaStatus(db, T, u.id)).toMatchObject({ enabled: true, pending: false, recovery_left: RECOVERY_CODE_COUNT });
    expect(await userHasMfa(db, T, u.id)).toBe(true);
    expect(await outcome(startMfaSetup(db, T, u.id, u.email, PASSWORD))).toBe('exists');
    expect(await auditCount(db, T, u.id, 'auth.mfa_enabled')).toBe(1);
  });
  it('the secret is sealed and bound to the person; recovery codes are stored hashed', async () => {
    const u = await withMfa();
    const row = await withTenant(db, T, async (tx) => (await tx.query(`SELECT secret_ciphertext FROM user_mfa WHERE user_id = $1`, [u.id])).rows[0]);
    expect(row.secret_ciphertext).not.toContain(u.secret);
    expect(openSecret(row.secret_ciphertext, u.id)).toBe(u.secret);
    expect(() => openSecret(row.secret_ciphertext, OWNER.id)).toThrow();
    const stored = await withTenant(db, T, async (tx) => (await tx.query(`SELECT code_hash FROM user_recovery_code WHERE user_id = $1`, [u.id])).rows.map((r) => r.code_hash as string));
    for (const c of u.recovery) expect(stored).not.toContain(c);
  });
  it('the company can require it', async () => {
    await setMfaRequired(db, T, true, `user:${OWNER.id}`);
    expect((await mfaStatus(db, T, OWNER.id)).required_by_company).toBe(true);
    await setMfaRequired(db, T, false, `user:${OWNER.id}`);
    expect((await mfaStatus(db, T, OWNER.id)).required_by_company).toBe(false);
    expect(await auditCount(db, T, 'mfa_required', 'settings.mfa_required')).toBe(2);
  });
});

describe('the two-step sign-in flow', () => {
  it('password first gives a challenge, not a session; the code completes it; the same code cannot be used twice', async () => {
    const u = await withMfa();
    const t1 = min(1);
    const r = await beginSignIn(db, u.email, PASSWORD, { now: t1, ip: '10.0.0.1' });
    expect(r.kind).toBe('mfa');
    const ch = await challenge(u.email, t1);
    const s = await completeMfaSignIn(db, ch, totp(u.secret, t1), { now: t1, ip: '10.0.0.1' });
    expect((await sessionUser(db, s.sessionToken))?.id).toBe(u.id);
    expect(await outcome(completeMfaSignIn(db, ch, totp(u.secret, t1), { now: t1 }))).toBe('expired');   // the challenge is used up
    const ch2 = await challenge(u.email, t1);
    expect(await outcome(completeMfaSignIn(db, ch2, totp(u.secret, t1), { now: t1 }))).toBe('invalid');   // that code step was already used
    expect(await auditCount(db, T, u.id, 'auth.signed_in')).toBe(1);
  });
  it('a recovery code signs in once, is spent, and is audited', async () => {
    const u = await withMfa();
    const code = u.recovery[0]!;
    const t1 = min(1);
    const s = await completeMfaSignIn(db, await challenge(u.email, t1), ` ${code.toUpperCase()} `, { now: t1 });
    expect(s.userId).toBe(u.id);
    expect(await outcome(completeMfaSignIn(db, await challenge(u.email, t1), code, { now: t1 }))).toBe('invalid');
    expect((await mfaStatus(db, T, u.id)).recovery_left).toBe(RECOVERY_CODE_COUNT - 1);
    expect(await auditCount(db, T, u.id, 'auth.mfa_recovery_code_used')).toBe(1);
  });
  it('a challenge expires after five minutes and ends after five wrong codes', async () => {
    const u = await withMfa();
    const ch = await challenge(u.email, t0);
    expect(await outcome(completeMfaSignIn(db, ch, totp(u.secret, min(6)), { now: min(6) }))).toBe('expired');
    const ch2 = await challenge(u.email, min(1));
    for (let i = 0; i < MFA_MAX_ATTEMPTS - 1; i++) expect(await outcome(completeMfaSignIn(db, ch2, wrongCode(u.secret, min(1)), { now: min(1) }))).toBe('invalid');
    // the account is now at four wrong codes; the fifth attempt on this challenge is still checked, a sixth is not
    expect(await outcome(completeMfaSignIn(db, ch2, wrongCode(u.secret, min(1)), { now: min(1) }))).toBe('invalid');
    expect(await outcome(completeMfaSignIn(db, ch2, totp(u.secret, min(1)), { now: min(1) }))).toBe('expired');
  });
  it('a wrong password never reaches the second step', async () => {
    const u = await withMfa();
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: min(1), ip: '10.0.0.9' }))).toBe('invalid');
  });
});

describe('the second step is limited per source and per known device, never per account (LOCKOUT-PROPOSAL.md)', () => {
  const ipOf = (i: number) => `10.80.${i}.1`;
  // an hour-aligned base in the future: every offset below stays inside one 15-minute and one hour counting window, and each right code is a later 30-second step (a code is never accepted twice)
  const base = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 60_000);
  const k = (n: number) => new Date(base.getTime() + n * 40_000);
  it('five wrong codes from one source close the code step to THAT source; a right code from another source still gets in', async () => {
    const u = await withMfa();
    for (let i = 0; i < MFA_FAILS_PER_SOURCE; i++) expect(await outcome(completeMfaSignIn(db, await challenge(u.email, min(1)), wrongCode(u.secret, min(1)), { now: min(1), ip: ipOf(1) }))).toBe('invalid');
    expect(await outcome(completeMfaSignIn(db, await challenge(u.email, min(1)), totp(u.secret, min(1)), { now: min(1), ip: ipOf(1) }))).toBe('locked');   // that source, even with the right code
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: min(1), ip: ipOf(1) }))).toBe('ok');   // the password step is not held by wrong codes
    expect((await completeMfaSignIn(db, await challenge(u.email, min(1)), totp(u.secret, min(1)), { now: min(1), ip: ipOf(2) })).userId).toBe(u.id);   // another source: nobody locked the account
    expect((await db.query(`SELECT mfa_locked_until FROM auth_credential WHERE user_id = $1`, [u.id])).rows[0].mfa_locked_until).toBeNull();
  });
  it('a burst: 30 challenges, 30 parallel wrong codes from one source: at most five are checked', async () => {
    const u = await withMfa();
    const chs: string[] = [];
    for (let i = 0; i < 30; i++) chs.push(await challenge(u.email, min(1)));
    const out = tally(await Promise.all(chs.map((ch) => outcome(completeMfaSignIn(db, ch, wrongCode(u.secret, min(1)), { now: min(1), ip: ipOf(3) })))));
    expect(out.invalid ?? 0, JSON.stringify(out)).toBeLessThanOrEqual(MFA_FAILS_PER_SOURCE);
    expect((out.invalid ?? 0) + (out.locked ?? 0)).toBe(30);
  });
  it('unknown sources share ten wrong codes an hour; a known source or device is never held by them', async () => {
    const u = await withMfa();
    // a full sign-in from one source and one browser makes both known
    const first = await completeMfaSignIn(db, await challenge(u.email, k(0)), totp(u.secret, k(0)), { now: k(0), ip: ipOf(50) });
    expect(first.deviceToken).toBeTruthy();
    // ten different unknown sources, one wrong code each: the hourly count of unknown sources is used up
    for (let i = 0; i < MFA_FAILS_UNKNOWN_PER_HOUR; i++) expect(await outcome(completeMfaSignIn(db, await challenge(u.email, k(1)), wrongCode(u.secret, k(1)), { now: k(1), ip: ipOf(60 + i) }))).toBe('invalid');
    expect(await outcome(completeMfaSignIn(db, await challenge(u.email, k(2)), totp(u.secret, k(2)), { now: k(2), ip: ipOf(99) }))).toBe('locked');   // a new unknown source: refused
    // the known source and the known device (from a source nobody knows) both still get in
    expect((await completeMfaSignIn(db, await challenge(u.email, k(3)), totp(u.secret, k(3)), { now: k(3), ip: ipOf(50) })).userId).toBe(u.id);
    expect((await completeMfaSignIn(db, await challenge(u.email, k(4), first.deviceToken), totp(u.secret, k(4)), { now: k(4), ip: ipOf(98), deviceToken: first.deviceToken })).userId).toBe(u.id);
  });
  it('a right code gives its try back: only wrong codes count', async () => {
    const u = await withMfa();
    for (let i = 0; i < 3 * MFA_FAILS_PER_SOURCE; i++) expect((await completeMfaSignIn(db, await challenge(u.email, k(i)), totp(u.secret, k(i)), { now: k(i), ip: ipOf(4) })).userId).toBe(u.id);
  });
  it('a stolen session cannot lock the real person out: wrong codes on "turn two-step off" are counted per session and never touch sign-in (password step, code step, known device)', async () => {
    const u = await withMfa();
    const real = await completeMfaSignIn(db, await challenge(u.email, k(0)), totp(u.secret, k(0)), { now: k(0), ip: ipOf(30) });   // the real person: a known device
    for (let i = 0; i < MFA_LOCK_AFTER; i++) expect(await outcome(disableMfa(db, T, u.id, wrongCode(u.secret, k(1)), k(1), 'stolen-session'))).toBe('invalid');
    expect(await outcome(disableMfa(db, T, u.id, totp(u.secret, k(1)), k(1), 'stolen-session'))).toBe('locked');   // that session is done, even with a right code
    // nothing about it is read by sign-in: no column, no counter
    const cred = (await db.query(`SELECT mfa_locked_until FROM auth_credential WHERE user_id = $1`, [u.id])).rows[0];
    expect(cred.mfa_locked_until).toBeNull();
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: k(2), ip: ipOf(31) }))).toBe('ok');                       // the password step, from a new place
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: k(2), ip: ipOf(30), deviceToken: real.deviceToken }))).toBe('ok');   // the known device
    expect((await completeMfaSignIn(db, await challenge(u.email, k(3)), totp(u.secret, k(3)), { now: k(3), ip: ipOf(32) })).userId).toBe(u.id);   // the code step
    // the real person's own session still turns it off with a right code (its own counter is untouched)
    expect(await outcome(disableMfa(db, T, u.id, totp(u.secret, k(4)), k(4), 'the-real-session'))).toBe('ok');
  });
  it('turning two-step off needs a code under the signed-in person\'s own limit: a burst of 30 checks at most five', async () => {
    const u = await withMfa();
    const out = tally(await Promise.all(Array.from({ length: 30 }, () => outcome(disableMfa(db, T, u.id, wrongCode(u.secret, min(1)), min(1))))));
    expect(out.invalid ?? 0, JSON.stringify(out)).toBeLessThanOrEqual(MFA_LOCK_AFTER);
    expect(await outcome(disableMfa(db, T, u.id, totp(u.secret, min(1)), min(1)))).toBe('locked');
    expect(await userHasMfa(db, T, u.id)).toBe(true);
    const later = min(MFA_LOCK_MINUTES + 2);
    expect(await outcome(disableMfa(db, T, u.id, totp(u.secret, later), later))).toBe('ok');
    expect(await userHasMfa(db, T, u.id)).toBe(false);
    expect(await auditCount(db, T, u.id, 'auth.mfa_disabled')).toBe(1);
  });
});

describe('an Admin resetting someone else', () => {
  it('needs the Admin role, an enrolled Admin, their password and a current code; ends the person\'s sessions', async () => {
    const owner = await withMfa('admin');
    const target = await withMfa();
    const ch = await challenge(target.email, min(1));
    const s = await completeMfaSignIn(db, ch, totp(target.secret, min(1)), { now: min(1) });
    const by = { userId: owner.id, role: 'admin' };
    expect(await outcome(resetMfaForUser(db, T, { userId: target.id, role: 'coordinator' }, owner.id, PASSWORD, totp(owner.secret, min(2)), min(2)))).toBe('forbidden');
    expect(await outcome(resetMfaForUser(db, T, by, target.id, wrong, totp(owner.secret, min(2)), min(2)))).toBe('invalid');
    expect(await outcome(resetMfaForUser(db, T, by, owner.id, PASSWORD, totp(owner.secret, min(2)), min(2)))).toBe('invalid');
    await resetMfaForUser(db, T, by, target.id, PASSWORD, totp(owner.secret, min(2)), min(2));
    expect(await userHasMfa(db, T, target.id)).toBe(false);
    expect(await sessionUser(db, s.sessionToken, min(2))).toBeNull();
    expect(await auditCount(db, T, target.id, 'auth.mfa_reset_by_owner')).toBe(1);
  });
});
