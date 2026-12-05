import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AuthError, acceptInvite, beginSignIn, changePassword, clearAttempts, createInvite, inviteInfo, listTeam, normaliseEmail, PASSWORD_LOCKOUT, LOCK_AFTER_FAILURES, revokeInvite,
  sessionUser, setSanctionsReviewer, SIGN_IN_FAILED, signIn, signOut, signOutEverywhere, subjectOf, takeAttempt, updateUser, updateProfile, INVITE_DAYS, SESSION_IDLE_HOURS,
} from '../src/index.ts';
import { withTenant, type Db } from '@spot/db';
import { auditCount, connect, newCompany, newUser, outcome, PASSWORD, tally, uniqueEmail, wrong } from './helpers.ts';

let db: Db, T: string, OWNER: { id: string; email: string };
const t0 = new Date();
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);

beforeAll(async () => { db = connect(); ({ tenantId: T, owner: OWNER } = await newCompany(db, 'Auth Co')); });
afterAll(async () => { await db.end(); });

describe('sign-in', () => {
  it('the right password signs in; the session reads back the person', async () => {
    const u = await newUser(db, T, 'coordinator', { handle: 'sara' });
    const r = await beginSignIn(db, u.email.toUpperCase(), PASSWORD, { ip: '10.0.0.1' });
    expect(r.kind).toBe('signed_in');
    if (r.kind !== 'signed_in') return;
    const me = await sessionUser(db, r.session.sessionToken);
    expect(me).toMatchObject({ id: u.id, tenantId: T, role: 'coordinator', email: u.email, handle: 'sara', language: 'en', sanctionsReviewer: false });
    expect(me?.csrfHash).toHaveLength(64);
    expect(me?.sessionId).toBeTruthy();
    expect(await auditCount(db, T, u.id, 'auth.signed_in')).toBe(1);
  });
  it('the Owner made by an invite is an Owner who is verified', async () => {
    const s = await signIn(db, OWNER.email, PASSWORD, { ip: '10.0.0.2' });
    expect((await sessionUser(db, s.sessionToken))?.role).toBe('owner');
  });
  it('wrong password, unknown email and a deactivated account all get the same sentence', async () => {
    const u = await newUser(db, T, 'coordinator');
    const gone = await newUser(db, T, 'coordinator');
    await withTenant(db, T, (tx) => updateUser(tx, gone.id, { status: 'deactivated' }, `user:${OWNER.id}`));
    const msg = async (email: string, pw: string, ip: string) => ((await beginSignIn(db, email, pw, { ip }).catch((e) => e)) as AuthError);
    const a = await msg(u.email, wrong, '10.0.1.1');
    const b = await msg(uniqueEmail('nobody'), wrong, '10.0.1.2');
    const c = await msg(gone.email, PASSWORD, '10.0.1.3');   // right password, deactivated
    for (const e of [a, b, c]) { expect(e).toBeInstanceOf(AuthError); expect(e.code).toBe('invalid'); expect(e.message).toBe(SIGN_IN_FAILED); }
    expect(SIGN_IN_FAILED).toBe('Email or password is incorrect.');
  });
  it('sign-out ends one session; signing out everywhere ends the rest', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s1 = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.1' });
    const s2 = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.1' });
    const s3 = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.1' });
    await signOut(db, s1.sessionToken);
    expect(await sessionUser(db, s1.sessionToken)).toBeNull();
    const keep = (await sessionUser(db, s2.sessionToken))!;
    expect(await signOutEverywhere(db, u.id, keep.sessionId)).toBe(1);
    expect(await sessionUser(db, s3.sessionToken)).toBeNull();
    expect(await sessionUser(db, s2.sessionToken)).not.toBeNull();
    expect(await sessionUser(db, 'not a token')).toBeNull();
  });
  it('an idle session expires; a deactivated person has no session', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.2', now: t0 });
    expect(await sessionUser(db, s.sessionToken, new Date(t0.getTime() + (SESSION_IDLE_HOURS + 1) * 3_600_000))).toBeNull();
    const s2 = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.2' });
    await withTenant(db, T, (tx) => updateUser(tx, u.id, { status: 'deactivated' }, `user:${OWNER.id}`));
    expect(await sessionUser(db, s2.sessionToken)).toBeNull();
  });
  it('changing the password needs the current one, ends the other sessions and audits', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s1 = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.3' });
    const s2 = await signIn(db, u.email, PASSWORD, { ip: '10.0.2.3' });
    const keep = (await sessionUser(db, s1.sessionToken))!;
    expect(await outcome(changePassword(db, T, u.id, wrong, 'a brand new password 1', keep.sessionId))).toBe('invalid');
    expect(await outcome(changePassword(db, T, u.id, PASSWORD, 'short', keep.sessionId))).toBe('weak_password');
    await changePassword(db, T, u.id, PASSWORD, 'a brand new password 1', keep.sessionId);
    expect(await sessionUser(db, s1.sessionToken)).not.toBeNull();
    expect(await sessionUser(db, s2.sessionToken)).toBeNull();
    expect(await outcome(signIn(db, u.email, 'a brand new password 1', { ip: '10.0.2.4' }))).toBe('ok');
    expect(await auditCount(db, T, u.id, 'auth.password_changed')).toBe(1);
  });
});

describe('lockout and throttle: parallel guesses cannot beat them', () => {
  const FREE = 3;
  it('PASSWORD_LOCKOUT: 30 parallel attempts take at most 5; the account then stays locked', async () => {
    const u = await newUser(db, T, 'coordinator');
    const out = await Promise.all(Array.from({ length: 30 }, () => takeAttempt(db, PASSWORD_LOCKOUT, u.id, t0)));
    expect(out.filter((o) => o.allowed).length).toBe(LOCK_AFTER_FAILURES);
    expect((await takeAttempt(db, PASSWORD_LOCKOUT, u.id, t0)).allowed).toBe(false);
    await clearAttempts(db, PASSWORD_LOCKOUT, u.id);
    expect((await takeAttempt(db, PASSWORD_LOCKOUT, u.id, t0)).allowed).toBe(true);
  });
  it('30 wrong passwords at once from one address: at most four are checked; the right password waits from THAT address, signs in from another, and the wait ends', async () => {
    const u = await newUser(db, T, 'coordinator');
    const out = tally(await Promise.all(Array.from({ length: 30 }, () => outcome(beginSignIn(db, u.email, wrong, { now: t0, ip: '10.1.1.1' })))));
    expect(out.invalid, JSON.stringify(out)).toBeLessThanOrEqual(FREE + 1);
    expect((out.invalid ?? 0) + (out.locked ?? 0)).toBe(30);
    expect(await auditCount(db, T, u.id, 'auth.sign_in_failed')).toBeLessThanOrEqual(FREE + 1);   // guesses really verified
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: t0, ip: '10.1.1.1' }))).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: t0, ip: '10.9.9.9' }))).toBe('ok');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(20 * 60), ip: '10.1.1.1' }))).toBe('ok');
  });
  it('one at a time: three free tries, then the wait doubles; the right password after the wait clears that address', async () => {
    const u = await newUser(db, T, 'coordinator');
    for (let i = 0; i < 4; i++) expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(0), ip: '10.2.2.2' })), `try ${i + 1}`).toBe('invalid');
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(1), ip: '10.2.2.2' }))).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(5), ip: '10.2.2.2' }))).toBe('invalid');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(10), ip: '10.2.2.2' }))).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(14), ip: '10.2.2.2' }))).toBe('ok');
    expect(await outcome(beginSignIn(db, u.email, wrong, { now: at(14), ip: '10.2.2.2' }))).toBe('invalid');   // free tries again
  });
  it('an address with no account behaves exactly like one with an account: same words, same waits', async () => {
    const real = await newUser(db, T, 'coordinator'), ghost = uniqueEmail('nobody');
    const run = async (email: string, ip: string) => { const r: string[] = []; for (let i = 0; i < 6; i++) { const e = (await beginSignIn(db, email, wrong, { now: new Date(t0.getTime() + i * 100), ip }).catch((x) => x)) as AuthError; r.push(`${e.code}:${e.message}`); } return r; };
    expect(await run(real.email, '10.3.3.3')).toEqual(await run(ghost, '10.3.3.4'));
  });
  it('an address that fails against many accounts is stopped for a while, whatever account it tries next', async () => {
    const ip = '10.4.4.4';
    for (let i = 0; i < 30; i++) await beginSignIn(db, uniqueEmail(`spray${i}`), wrong, { now: t0, ip }).catch(() => undefined);
    const u = await newUser(db, T, 'coordinator');
    const e = (await beginSignIn(db, u.email, PASSWORD, { now: t0, ip }).catch((x) => x)) as AuthError;
    expect(e.code).toBe('locked'); expect(e.message).toMatch(/Too many attempts from here/);
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: t0, ip: '10.4.4.5' }))).toBe('ok');
  });
  it('after 10 failed attempts on an account its owner is told once, and not again for six hours; the account is then locked for 15 minutes from every address (Round 11)', async () => {
    const u = await newUser(db, T, 'owner'); const told: number[] = [];
    const attempt = (i: number, now: Date) => beginSignIn(db, u.email, wrong, { now, ip: `10.5.5.${i}`, onManyFailures: async (a) => { told.push(a.count); expect(a.email).toBe(u.email); } }).catch(() => undefined);
    for (let i = 0; i < 9; i++) await attempt(i, t0);
    expect(told).toEqual([]);
    await attempt(9, t0); expect(told).toEqual([10]);
    await attempt(10, at(60)); expect(told).toEqual([10]);
    await attempt(11, new Date(t0.getTime() + 7 * 3_600_000)); expect(told.length).toBe(1);
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(60), ip: '10.5.5.200' }))).toBe('locked');
    expect(await outcome(beginSignIn(db, u.email, PASSWORD, { now: at(16 * 60), ip: '10.5.5.200' }))).toBe('ok');
  });
  it('the signin_fail key is a hash of the address, not the address', async () => {
    const e = uniqueEmail('hashed');
    await beginSignIn(db, e, wrong, { now: t0, ip: '10.8.8.8' }).catch(() => undefined);
    const rows = (await db.query(`SELECT subject FROM signin_fail WHERE subject = $1`, [subjectOf(normaliseEmail(e))])).rows;
    expect(rows.length).toBe(1);
    expect((await db.query(`SELECT 1 FROM signin_fail WHERE subject = $1`, [e])).rowCount).toBe(0);
  });
});

describe('invites', () => {
  const invite = (email: string, role: 'owner' | 'coordinator' = 'coordinator', now?: Date) => withTenant(db, T, (tx) => createInvite(tx, email, role, `user:${OWNER.id}`, now));

  it('shows the invite, then accepting creates the person and signs them in; the link is single use', async () => {
    const email = uniqueEmail('new');
    const inv = await invite(email);
    expect(inv.expiresAt.getTime() - Date.now()).toBeGreaterThan((INVITE_DAYS * 86_400_000) - 60_000);
    expect(inv.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(INVITE_DAYS * 86_400_000);
    expect(await inviteInfo(db, inv.token)).toMatchObject({ email, role: 'coordinator', tenantId: T, companyName: 'Auth Co' });
    const s = await acceptInvite(db, inv.token, 'New Person', PASSWORD);
    const me = await sessionUser(db, s.sessionToken);
    expect(me).toMatchObject({ email, role: 'coordinator', displayName: 'New Person', tenantId: T });
    expect(await outcome(acceptInvite(db, inv.token, 'Again', PASSWORD))).toBe('used');
    expect(await outcome(inviteInfo(db, inv.token))).toBe('used');
    expect(await auditCount(db, T, me!.id, 'user.invite_accepted')).toBe(1);
  });
  it('two people opening the same link at once: exactly one account', async () => {
    const inv = await invite(uniqueEmail('race'));
    const out = tally(await Promise.all([1, 2, 3, 4].map(() => outcome(acceptInvite(db, inv.token, 'Racer', PASSWORD)))));
    expect(out.ok).toBe(1);
    expect(out.used).toBe(3);
  });
  it('an expired invite is refused', async () => {
    const inv = await invite(uniqueEmail('late'));
    const later = new Date(Date.now() + (INVITE_DAYS * 86_400_000) + 1000);
    expect(await outcome(inviteInfo(db, inv.token, later))).toBe('expired');
    expect(await outcome(acceptInvite(db, inv.token, 'Late', PASSWORD, { now: later }))).toBe('expired');
    expect(await outcome(inviteInfo(db, inv.token))).toBe('ok');   // still fine today
  });
  it('a revoked invite is refused; revoking twice says no', async () => {
    const inv = await invite(uniqueEmail('revoked'));
    expect(await withTenant(db, T, (tx) => revokeInvite(tx, inv.id, `user:${OWNER.id}`))).toBe(true);
    expect(await withTenant(db, T, (tx) => revokeInvite(tx, inv.id, `user:${OWNER.id}`))).toBe(false);
    expect(await outcome(inviteInfo(db, inv.token))).toBe('not_found');
    expect(await outcome(acceptInvite(db, inv.token, 'Nope', PASSWORD))).toBe('not_found');
  });
  it('a new invite for the same address replaces the old one; an address already in use cannot be invited; a bad token is not found', async () => {
    const email = uniqueEmail('twice');
    const a = await invite(email), b = await invite(email);
    expect(await outcome(inviteInfo(db, a.token))).toBe('not_found');
    expect(await outcome(inviteInfo(db, b.token))).toBe('ok');
    expect(await outcome(invite(OWNER.email))).toBe('exists');
    expect(await outcome(invite('not-an-email'))).toBe('invalid');
    expect(await outcome(inviteInfo(db, 'x'.repeat(43)))).toBe('not_found');
  });
  it('a weak password does not spend the invite; the token is stored only as a hash', async () => {
    const inv = await invite(uniqueEmail('weak'));
    expect(await outcome(acceptInvite(db, inv.token, 'Weak', 'short'))).toBe('weak_password');
    expect(await outcome(acceptInvite(db, inv.token, '  ', PASSWORD))).toBe('invalid');
    expect(await outcome(inviteInfo(db, inv.token))).toBe('ok');
    expect((await db.query(`SELECT 1 FROM auth_token WHERE token_hash = $1`, [inv.token])).rowCount).toBe(0);
  });
  it('the team list shows people and open invites', async () => {
    const email = uniqueEmail('listed');
    const inv = await invite(email);
    const team = await withTenant(db, T, (tx) => listTeam(tx));
    expect(team.users.some((u) => u.email === OWNER.email && u.role === 'owner')).toBe(true);
    expect(team.invites.find((i) => i.id === inv.id)).toMatchObject({ email, role: 'coordinator' });
  });
});

describe('team changes', () => {
  it('the last Owner cannot be demoted or deactivated; with a second Owner it can; the new last one is protected', async () => {
    const { tenantId, owner } = await newCompany(db, 'Solo Co');
    const run = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, tenantId, fn);
    const actor = `user:${owner.id}`;
    expect(await outcome(run((tx) => updateUser(tx, owner.id, { role: 'coordinator' }, actor)))).toBe('last_owner');
    expect(await outcome(run((tx) => updateUser(tx, owner.id, { status: 'deactivated' }, actor)))).toBe('last_owner');
    const second = await newUser(db, tenantId, 'owner');
    expect(await outcome(run((tx) => updateUser(tx, owner.id, { role: 'coordinator' }, actor)))).toBe('ok');
    expect(await outcome(run((tx) => updateUser(tx, second.id, { status: 'deactivated' }, actor)))).toBe('last_owner');
    expect(await outcome(run((tx) => updateUser(tx, second.id, { role: 'coordinator' }, actor)))).toBe('last_owner');
    const r = await run((tx) => updateUser(tx, owner.id, { role: 'owner' }, actor));
    expect(r?.role).toBe('owner');
    expect(await auditCount(db, tenantId, owner.id, 'user.role_changed')).toBe(2);
  });
  it('a deactivated Owner does not count as an Owner', async () => {
    const { tenantId, owner } = await newCompany(db, 'Two Owners');
    const second = await newUser(db, tenantId, 'owner');
    await withTenant(db, tenantId, (tx) => updateUser(tx, second.id, { status: 'deactivated' }, `user:${owner.id}`));
    expect(await outcome(withTenant(db, tenantId, (tx) => updateUser(tx, owner.id, { role: 'coordinator' }, `user:${owner.id}`)))).toBe('last_owner');
  });
  it('role, handle, status and the sanctions reviewer change and are audited; deactivation signs the person out', async () => {
    const u = await newUser(db, T, 'coordinator');
    const s = await signIn(db, u.email, PASSWORD, { ip: '10.0.3.1' });
    const actor = `user:${OWNER.id}`;
    const r = await withTenant(db, T, (tx) => updateUser(tx, u.id, { handle: 'omar' }, actor));
    expect(r).toMatchObject({ handle: 'omar', role: 'coordinator' });
    await withTenant(db, T, (tx) => setSanctionsReviewer(tx, u.id, true, actor));   // the Owner names reviewers; the Admin's team routes cannot
    expect((await sessionUser(db, s.sessionToken))?.sanctionsReviewer).toBe(true);
    expect(await auditCount(db, T, u.id, 'user.sanctions_reviewer_granted')).toBe(1);
    expect(await outcome(withTenant(db, T, (tx) => updateUser(tx, u.id, { handle: 'Bad Handle' }, actor)))).toBe('invalid');
    const other = await newUser(db, T, 'coordinator');
    expect(await outcome(withTenant(db, T, (tx) => updateUser(tx, other.id, { handle: 'omar' }, actor)))).toBe('exists');
    await withTenant(db, T, (tx) => updateUser(tx, u.id, { status: 'deactivated' }, actor));
    expect(await sessionUser(db, s.sessionToken)).toBeNull();
    expect(await auditCount(db, T, u.id, 'user.deactivated')).toBe(1);
    expect(await withTenant(db, T, (tx) => updateUser(tx, '00000000-0000-4000-8000-000000000000', { role: 'owner' }, actor))).toBeNull();
  });
  it('a person can change their own name, language and handle', async () => {
    const u = await newUser(db, T, 'coordinator');
    const r = await withTenant(db, T, (tx) => updateProfile(tx, u.id, { displayName: ' Lina ', language: 'ar', handle: 'lina' }));
    expect(r).toMatchObject({ display_name: 'Lina', language: 'ar', handle: 'lina' });
    expect(await outcome(withTenant(db, T, (tx) => updateProfile(tx, u.id, { language: 'fr' as 'en' })))).toBe('invalid');
  });
});
