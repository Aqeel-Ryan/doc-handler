import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessRemindersAll, acceptInvite, createInvite, READ_ONLY_TEXT, AuthError, beginSignIn, CLOSED_TEXT, operatorActions, operatorAddCompany, operatorBeginSignIn, operatorChangeAccess, operatorCompanies, operatorCompleteMfa, operatorConfirmSetup, operatorSession, operatorSignOut,
  operatorStartSetup, OPERATOR_IDLE_MINUTES, OperatorInputError, sessionUser, upsertOperator, type OperatorDb,
} from '../src/index.ts';
import { withTenant, type Db } from '@spot/db';
import { activeTenants } from '@spot/kernel';
import { appDb, closeDbs, operatorDb as makeOperatorDb, ownerDb } from '../../../tools/dev/testkit.ts';
import { connect, newCompany, newUser, outcome, PASSWORD, totp, wrong, wrongCode } from './helpers.ts';

/** ROUND 7.1: the operator's sign-in (two-step required), the fixed functions, the access period at sign-in and in the session, and the reminders. */
let op: OperatorDb, db: Db;
const t0 = new Date('2026-06-10T09:00:00Z');
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
const day = (d: number) => new Date(Date.UTC(2026, 5, 10 + d, 9));
const EMAIL = `owner.${randomUUID().slice(0, 8)}@marsa.test`;
const OPPW = 'a long operator password';
let operatorId = '';

beforeAll(async () => { op = makeOperatorDb(); db = connect(); operatorId = (await upsertOperator(op, EMAIL, OPPW)).id; });
afterAll(async () => { await db.end(); await closeDbs(); });

/** Password, then (first time) the set-up of the second step: returns the secret. */
async function firstSignIn(email: string, now: Date) {
  const step = await operatorBeginSignIn(op, email, OPPW, { now, ip: '10.1.1.1' });
  expect(step.kind).toBe('setup');
  const { secret, otpauth } = await operatorStartSetup(op, step.challenge, now);
  expect(otpauth).toContain('MARSA%20operator');
  const s = await operatorConfirmSetup(op, step.challenge, totp(secret, now), now);
  return { secret, session: s };
}

describe('operator sign-in: the second step is required', () => {
  it('a wrong password and an unknown address get the same answer, and neither makes a session or a challenge', async () => {
    const a = await outcome(operatorBeginSignIn(op, EMAIL, wrong, { now: t0, ip: '10.2.2.2' }));
    const b = await outcome(operatorBeginSignIn(op, 'nobody@marsa.test', OPPW, { now: t0, ip: '10.2.2.3' }));
    expect([a, b]).toEqual(['invalid', 'invalid']);
    expect((await op.query(`SELECT count(*)::int AS n FROM operator_session WHERE operator_id = $1`, [operatorId])).rows[0].n).toBe(0);
  });
  it('the right password alone never makes a session: it gives a challenge, and with no second step yet the only thing it opens is the set-up', async () => {
    const step = await operatorBeginSignIn(op, EMAIL, OPPW, { now: t0, ip: '10.3.3.3' });
    expect(step.kind).toBe('setup');
    expect((await op.query(`SELECT count(*)::int AS n FROM operator_session WHERE operator_id = $1`, [operatorId])).rows[0].n).toBe(0);
    expect(await outcome(operatorCompleteMfa(op, step.challenge, '123456', t0))).toBe('invalid');   // there is no second step to answer yet
    expect((await op.query(`SELECT count(*)::int AS n FROM operator_session WHERE operator_id = $1`, [operatorId])).rows[0].n).toBe(0);
  });
  it('first sign-in: set-up with a code from the app makes the session; a wrong code does not', async () => {
    const step = await operatorBeginSignIn(op, EMAIL, OPPW, { now: t0, ip: '10.4.4.4' });
    const { secret } = await operatorStartSetup(op, step.challenge, t0);
    expect(await outcome(operatorConfirmSetup(op, step.challenge, wrongCode(secret, t0), t0))).toBe('invalid');
    const s = await operatorConfirmSetup(op, step.challenge, totp(secret, t0), t0);
    const me = await operatorSession(op, s.sessionToken, t0);
    expect(me).toMatchObject({ operatorId, email: EMAIL });
    expect((await op.query(`SELECT secret_ciphertext FROM operator_mfa WHERE operator_id = $1`, [operatorId])).rows[0].secret_ciphertext).not.toContain(secret);   // sealed
    // the log has the sign-in
    expect((await operatorActions(op)).some((a) => a.action === 'operator.signed_in')).toBe(true);
  });
  it('later sign-ins ask for the code; the same code twice, and five wrong codes, are refused; the set-up cannot be redone from a challenge', async () => {
    const secret = await secretOf();
    const now = at(10);
    const s1 = await operatorBeginSignIn(op, EMAIL, OPPW, { now, ip: '10.5.5.5' });
    expect(s1.kind).toBe('mfa');
    expect(await outcome(operatorStartSetup(op, s1.challenge, now))).toBe('exists');
    expect(await outcome(operatorConfirmSetup(op, s1.challenge, totp(secret, now), now))).toBe('invalid');
    const ok = await operatorCompleteMfa(op, s1.challenge, totp(secret, now), now);
    expect(await operatorSession(op, ok.sessionToken, now)).not.toBeNull();
    // the same code again, new challenge: refused (a code works once)
    const s2 = await operatorBeginSignIn(op, EMAIL, OPPW, { now, ip: '10.5.5.5' });
    expect(await outcome(operatorCompleteMfa(op, s2.challenge, totp(secret, now), now))).toBe('invalid');
    // five wrong codes end the challenge: even the right code then fails
    const s3 = await operatorBeginSignIn(op, EMAIL, OPPW, { now: at(11), ip: '10.5.5.5' });
    for (let i = 0; i < 5; i++) expect(await outcome(operatorCompleteMfa(op, s3.challenge, wrongCode(secret, at(11)), at(11)))).toBe('invalid');
    expect(await outcome(operatorCompleteMfa(op, s3.challenge, totp(secret, at(12), 0), at(12)))).toBe('expired');
  });
  it('a challenge dies after five minutes', async () => {
    const secret = await secretOf();
    const s = await operatorBeginSignIn(op, EMAIL, OPPW, { now: at(20), ip: '10.6.6.6' });
    expect(await outcome(operatorCompleteMfa(op, s.challenge, totp(secret, at(26)), at(26)))).toBe('expired');
  });
  it('a session ends after 30 idle minutes, and on sign-out', async () => {
    const secret = await secretOf();
    const now = at(60);
    const s = await operatorBeginSignIn(op, EMAIL, OPPW, { now, ip: '10.7.7.7' });
    const ok = await operatorCompleteMfa(op, s.challenge, totp(secret, now, 1), now);
    expect(await operatorSession(op, ok.sessionToken, new Date(now.getTime() + 10 * 60_000))).not.toBeNull();
    expect(await operatorSession(op, ok.sessionToken, new Date(now.getTime() + (10 + OPERATOR_IDLE_MINUTES + 1) * 60_000))).toBeNull();
    const s2 = await operatorBeginSignIn(op, EMAIL, OPPW, { now: at(100), ip: '10.7.7.8' });
    const ok2 = await operatorCompleteMfa(op, s2.challenge, totp(secret, at(100), 1), at(100));
    await operatorSignOut(op, ok2.sessionToken);
    expect(await operatorSession(op, ok2.sessionToken, at(101))).toBeNull();
  });
  it('guessing slows down: after eight wrong passwords from one address the answer is "too many tries"', async () => {
    const e = `guess.${randomUUID().slice(0, 6)}@marsa.test`;
    await upsertOperator(op, e, OPPW);
    const out: string[] = [];
    for (let i = 0; i < 10; i++) out.push(await outcome(operatorBeginSignIn(op, e, wrong, { now: at(200), ip: '10.8.8.8' })));
    expect(out.slice(0, 8).every((x) => x === 'invalid')).toBe(true);
    expect(out.slice(8)).toEqual(['locked', 'locked']);
  });
  it('a reset on the server: new password, no second step, every session ended, the next sign-in sets it up again', async () => {
    const e = `reset.${randomUUID().slice(0, 6)}@marsa.test`;
    await upsertOperator(op, e, OPPW);
    const { session } = await firstSignIn(e, at(300));
    expect(await outcome(upsertOperator(op, e, 'another long password'))).toBe('exists');
    await upsertOperator(op, e, 'another long password', { reset: true });
    expect(await operatorSession(op, session.sessionToken, at(301))).toBeNull();
    expect(await outcome(operatorBeginSignIn(op, e, OPPW, { now: at(302), ip: '10.9.9.9' }))).toBe('invalid');
    expect((await operatorBeginSignIn(op, e, 'another long password', { now: at(302), ip: '10.9.9.9' })).kind).toBe('setup');
  });
  it('a weak password is refused', async () => { expect(await outcome(upsertOperator(op, 'weak@marsa.test', 'short'))).toBe('weak_password'); });
});

async function secretOf(): Promise<string> {
  const { openOperatorSecretForTest } = await import('./operator-secret.ts');
  return openOperatorSecretForTest(op, operatorId);
}

describe('adding a company and changing its access', () => {
  it('records the company and its period, makes the Admin\'s invitation, shows the operator no link, and logs it', async () => {
    const admin = `admin.${randomUUID().slice(0, 8)}@newco.test`;
    const r = await operatorAddCompany(op, appDb(), operatorId, { name: 'New Co', country: 'qa', adminEmail: admin.toUpperCase(), accessStart: '2026-06-10', accessEnd: '2027-06-09' }, t0);
    expect(Object.keys(r).sort()).toEqual(['companyId', 'emailSent']);   // an id and whether the link was emailed (round 7.2): no link, no token
    const list = await operatorCompanies(op, t0);
    const c = list.find((x) => x.companyId === r.companyId)!;
    expect(c).toMatchObject({ name: 'New Co', country: 'QA', adminEmail: admin, accessStart: '2026-06-10', accessEnd: '2027-06-09', state: 'active', users: 0, mailboxesConnected: 0, suspended: false, closesOn: '2027-07-09' });
    // the Admin's invitation exists (round 7.2 delivers it)
    expect((await withTenant(appDb(), r.companyId, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM auth_token WHERE purpose = 'invite' AND role = 'admin' AND email = $1`, [admin])).rows[0].n))).toBe(1);
    const a = (await operatorActions(op)).find((x) => x.action === 'company.added' && x.companyName === 'New Co')!;
    expect(a.operator).toBe(EMAIL);
    expect(a.detail).toMatchObject({ admin_email: admin, access_start: '2026-06-10', access_end: '2027-06-09' });
  });
  it('refuses bad input before anything is made', async () => {
    const before = (await operatorCompanies(op, t0)).length;
    const bad = (o: Record<string, string>) => outcome(operatorAddCompany(op, appDb(), operatorId, { name: 'Bad Co', country: 'QA', adminEmail: `a.${randomUUID().slice(0, 6)}@bad.test`, accessStart: '2026-06-10', accessEnd: '2027-06-09', ...o }, t0));
    expect(await bad({ accessEnd: '2026-06-09' })).toMatch(/other/);   // end before start (a plain input error)
    expect(await bad({ accessStart: 'soon' })).toMatch(/other/);
    expect(await bad({ accessEnd: '2026-06-10', accessStart: '2026-06-10' })).toMatch(/other/);   // ends today: not after today
    expect(await bad({ adminEmail: 'nobody' })).toMatch(/other/);
    expect(await bad({ country: 'QAT' })).toBe('invalid');
    expect((await operatorCompanies(op, t0)).length).toBe(before);
    await expect(operatorAddCompany(op, appDb(), operatorId, { name: 'Bad Co', country: 'QA', adminEmail: 'x@bad.test', accessStart: 'soon', accessEnd: '2027-06-09' }, t0)).rejects.toBeInstanceOf(OperatorInputError);
  });
  it('extend, suspend, lift and end change the state the company sees, and each is logged; wrong changes say why in a plain sentence', async () => {
    const co = await newCompany(db, 'Period Co');
    await op.query(`SELECT operator_register_company($1, $2, 'a@period.test', '2026-06-01', '2026-06-30')`, [operatorId, co.tenantId]);
    const state = async (now: Date) => (await signedIn(co.admin.email, now)).access;
    expect(await state(day(0))).toBe('active');
    await operatorChangeAccess(op, operatorId, co.tenantId, 'suspend', {}, day(0));
    expect(await state(day(0))).toBe('suspended');
    await operatorChangeAccess(op, operatorId, co.tenantId, 'lift', {}, day(0));
    expect(await state(day(0))).toBe('active');
    await operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-08-31' }, day(0));
    expect(await state(day(30))).toBe('active');   // 10 Jul: still inside the longer period
    await operatorChangeAccess(op, operatorId, co.tenantId, 'end', {}, day(30));
    expect(await state(day(30))).toBe('read_only');
    await expect(operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-07-01' }, day(30))).rejects.toThrow(/after today|after the current end date/);
    await expect(operatorChangeAccess(op, operatorId, co.tenantId, 'lift', {}, day(30))).rejects.toBeInstanceOf(OperatorInputError);
    await expect(operatorChangeAccess(op, operatorId, co.tenantId, 'extend', {}, day(30))).rejects.toBeInstanceOf(OperatorInputError);
    expect((await operatorActions(op, 500)).filter((a) => a.companyName === 'Period Co').map((a) => a.action).reverse()).toEqual(['company.added', 'access.suspend', 'access.lift', 'access.extend', 'access.end']);
    // extending an ended company brings it back
    await operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-12-31' }, day(31));
    expect(await state(day(31))).toBe('active');
  });
});

/** The Admin's session state, read the way the API reads it. */
async function signedIn(email: string, now: Date) {
  const r = await beginSignIn(db, email, PASSWORD, { now, ip: '10.50.50.50' });
  if (r.kind !== 'signed_in') throw new Error('expected a session');
  const u = await sessionUser(db, r.session.sessionToken, now);
  if (!u) throw new Error('no live session');
  return u;
}

describe('the access period at sign-in and in the session', () => {
  it('read-only period: people sign in and have a session whose state says so; closed: sign-in is refused with one plain sentence only after the right password, and a held session stops', async () => {
    const co = await newCompany(db, 'Ending Co');
    await op.query(`SELECT operator_register_company($1, $2, 'a@ending.test', '2026-01-01', '2026-06-30')`, [operatorId, co.tenantId]);
    expect((await signedIn(co.owner.email, day(19))).access).toBe('active');            // 29 Jun
    expect((await signedIn(co.owner.email, day(20))).access).toBe('read_only');         // 30 Jun, the end date
    expect((await signedIn(co.owner.email, day(48))).access).toBe('read_only');         // 28 Jul: day 28 after
    const held = await beginSignIn(db, co.admin.email, PASSWORD, { now: day(48), ip: '10.60.60.60' });
    if (held.kind !== 'signed_in') throw new Error('x');
    // 30 Jul: closed
    const e = await beginSignIn(db, co.owner.email, PASSWORD, { now: day(50), ip: '10.60.60.61' }).catch((x) => x);
    expect(e).toBeInstanceOf(AuthError);
    expect((e as AuthError).message).toBe(CLOSED_TEXT);
    expect(await sessionUser(db, held.session.sessionToken, day(50))).toBeNull();
    // a wrong password gets the ordinary answer, never the closed sentence
    expect(((await beginSignIn(db, co.owner.email, wrong, { now: day(50), ip: '10.60.60.62' }).catch((x) => x)) as AuthError).message).not.toBe(CLOSED_TEXT);
    // the operator extends: it opens again
    await operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-12-31' }, day(50));
    expect((await signedIn(co.owner.email, day(50))).access).toBe('active');
  });
  it('a company with no period row (made the old way) is always active', async () => {
    const co = await newCompany(db, 'Old Co');
    expect((await signedIn(co.owner.email, day(900))).access).toBe('active');
  });
});

describe('reminders: 14, 7 and 1 days before the end', () => {
  it('a notice for each active Owner and Admin (not the coordinator), once per step, with a row kept for the system email', async () => {
    const co = await newCompany(db, 'Remind Co');
    const coord = await newUser(db, co.tenantId, 'coordinator');
    await op.query(`SELECT operator_register_company($1, $2, 'a@remind.test', '2026-06-01', '2026-06-30')`, [operatorId, co.tenantId]);
    const alerts = (who: string) => withTenant(appDb(), co.tenantId, async (tx) => (await tx.query(`SELECT text FROM alert WHERE user_id = $1 AND kind = 'access_ending' ORDER BY created_at`, [who])).rows.map((r) => r.text as string));
    expect(await accessRemindersAll(db, day(0))).toBe(0);                               // 10 Jun: 20 days left
    expect(await accessRemindersAll(db, day(6))).toBeGreaterThanOrEqual(1);             // 16 Jun: 14 days
    expect(await accessRemindersAll(db, day(6))).toBe(0);                               // again the same day: nothing new
    expect(await accessRemindersAll(db, day(8))).toBe(0);                               // 18 Jun: still the 14-day step
    expect((await alerts(co.admin.id)).length).toBe(1);
    expect((await alerts(co.owner.id)).length).toBe(1);
    expect(await alerts(coord.id)).toEqual([]);
    await accessRemindersAll(db, day(13));                                              // 23 Jun: 7 days
    await accessRemindersAll(db, day(19));                                              // 29 Jun: 1 day
    await accessRemindersAll(db, day(20));                                              // 30 Jun: the end date; none
    const texts = await alerts(co.owner.id);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toContain('in 14 days'); expect(texts[1]).toContain('in 7 days'); expect(texts[2]).toContain('tomorrow');
    const rows = await withTenant(appDb(), co.tenantId, async (tx) => (await tx.query(`SELECT days_before, email_sent_at FROM company_access_reminder ORDER BY days_before DESC`)).rows);
    expect(rows).toEqual([{ days_before: 14, email_sent_at: null }, { days_before: 7, email_sent_at: null }, { days_before: 1, email_sent_at: null }]);
    // the bell sees them: the Owner's own alerts only
    expect((await alerts(co.admin.id)).length).toBe(3);
  });
  it('a company with no period row gets none, and nothing is sent by this (it only writes notices and rows)', async () => {
    const co = await newCompany(db, 'Quiet Co');
    await accessRemindersAll(db, day(0));
    expect(await withTenant(appDb(), co.tenantId, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM alert WHERE kind = 'access_ending'`)).rows[0].n)).toBe(0);
  });
});

void ownerDb;

describe('W3 fixes', () => {
  it('extend needs a new end date after TODAY (not only after the current end)', async () => {
    const co = await newCompany(db, 'Extend Co');
    await op.query(`SELECT operator_register_company($1, $2, 'a@extend.test', '2026-01-01', '2026-06-01')`, [operatorId, co.tenantId]);   // ended on 1 Jun
    await expect(operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-06-05' }, day(0))).rejects.toThrow(/after today/);   // today 10 Jun
    await operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-06-11' }, day(0));
  });
  it('an invitation made before the end is refused with the plain sentence once the company has ended, is suspended or is closed', async () => {
    const co = await newCompany(db, 'Invite Co');
    await op.query(`SELECT operator_register_company($1, $2, 'a@invite.test', '2026-01-01', '2026-12-31')`, [operatorId, co.tenantId]);
    const mk = async (n: string) => withTenant(db, co.tenantId, (tx) => createInvite(tx, `${n}.${randomUUID().slice(0, 6)}@invite.test`, 'coordinator', 'system:test', day(0)));
    const i1 = await mk('a');
    await operatorChangeAccess(op, operatorId, co.tenantId, 'suspend', {}, day(0));
    expect(await outcome(acceptInvite(db, i1.token, 'Late Joiner', PASSWORD, { now: day(0) }))).toBe('forbidden');
    await operatorChangeAccess(op, operatorId, co.tenantId, 'lift', {}, day(0));
    await operatorChangeAccess(op, operatorId, co.tenantId, 'end', {}, day(0));
    const e = await acceptInvite(db, i1.token, 'Late Joiner', PASSWORD, { now: day(0) }).catch((x) => x);
    expect((e as Error).message).toBe(READ_ONLY_TEXT);
    await operatorChangeAccess(op, operatorId, co.tenantId, 'extend', { newEnd: '2026-12-31' }, day(0));
    expect((await acceptInvite(db, i1.token, 'Joiner', PASSWORD, { now: day(0) })).userId).toBeTruthy();   // active again: the same link works
  });
  it('if the operator\'s record cannot be made after the company, the company is left unusable: its Admin invitation is revoked and it is in the audit log', async () => {
    const admin = `orphan.${randomUUID().slice(0, 6)}@fail.test`;
    const r = await outcome(operatorAddCompany(op, appDb(), randomUUID(), { name: 'Orphan Co', country: 'QA', adminEmail: admin, accessStart: '2026-06-10', accessEnd: '2027-06-10' }, t0));   // an operator that does not exist: the second step fails
    expect(r).toMatch(/^other:/);
    const row = (await ownerDb().query(`SELECT tenant_id, revoked_at FROM auth_token WHERE email = $1`, [admin])).rows[0];
    expect(row.revoked_at).not.toBeNull();
    expect(await withTenant(appDb(), row.tenant_id, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'company.registration_failed'`)).rows[0].n)).toBe(1);
    expect((await operatorCompanies(op, t0)).some((c) => c.companyId === row.tenant_id)).toBe(false);
  });
  it('the worker passes that create things walk only the companies that are active', async () => {
    const live = await newCompany(db, 'Live Co'), dead = await newCompany(db, 'Dead Co');
    await op.query(`SELECT operator_register_company($1, $2, 'a@live.test', '2026-01-01', '2099-01-01')`, [operatorId, live.tenantId]);
    await op.query(`SELECT operator_register_company($1, $2, 'a@dead.test', '2026-01-01', '2099-01-01')`, [operatorId, dead.tenantId]);
    await operatorChangeAccess(op, operatorId, dead.tenantId, 'suspend', {}, new Date());
    const t = await activeTenants(db);
    expect(t).toContain(live.tenantId); expect(t).not.toContain(dead.tenantId);
    await operatorChangeAccess(op, operatorId, dead.tenantId, 'lift', {}, new Date());
    expect(await activeTenants(db)).toContain(dead.tenantId);
  });
});
