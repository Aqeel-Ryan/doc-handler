import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CapturingMailer, base32, hotp, fromBase32, totpStep } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { setSystemMailer } from '../src/common/system-mailer.ts';
import { Client, newTenant, newUser, PASSWORD, setupDb, startApi, testDeps } from './helpers.ts';

/** Email confirmation, password reset by email, and two-step sign-in, through the real routes. A captured mailer stands in for SMTP. */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
const mailer = new CapturingMailer();
const uniq = () => Math.random().toString(36).slice(2, 10);
const tokenOf = (email: string) => mailer.lastLink(email)!.split('/').pop()!;
const codeFor = (secret: string, offset = 0) => hotp(fromBase32(secret), totpStep(new Date()) + offset);

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  process.env.SIGNIN_LIMIT_PER_10_MIN = '10000';
  db = await setupDb();
  T = await newTenant(db);
  api = await startApi(testDeps(db));
  setSystemMailer(mailer);
});
afterAll(async () => { setSystemMailer(null); await api.close(); await db.end(); });

describe('email confirmation', () => {
  it('a new company can use the app but cannot sign in again until the link is followed', async () => {
    const email = `new.${uniq()}@auth.test`;
    const c = new Client(api.base);
    expect((await c.post('/auth/register', { company_name: 'Verify Freight', country: 'QA', owner_name: 'V', email, password: PASSWORD })).status).toBe(200);
    expect((await c.get('/me')).body.user.email_verified_at).toBeNull();
    const refused = await new Client(api.base).post('/auth/sign-in', { email, password: PASSWORD });
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toMatch(/Confirm your email/);
    // a wrong password still looks like any wrong password
    expect((await new Client(api.base).post('/auth/sign-in', { email, password: 'not the password' })).status).toBe(400);
    const token = tokenOf(email);
    expect((await new Client(api.base).post(`/auth/verify-email/${token}`)).status).toBe(200);
    expect((await new Client(api.base).post(`/auth/verify-email/${token}`)).status).toBe(410); // once only
    expect((await new Client(api.base).post('/auth/sign-in', { email, password: PASSWORD })).status).toBe(200);
  });

  it('"send it again" replaces the earlier link', async () => {
    const email = `again.${uniq()}@auth.test`;
    const c = new Client(api.base);
    await c.post('/auth/register', { company_name: 'Again Freight', country: 'QA', owner_name: 'A', email, password: PASSWORD });
    const first = tokenOf(email);
    expect((await c.post('/auth/verify-email-resend')).status).toBe(200);
    expect((await new Client(api.base).post(`/auth/verify-email/${first}`)).status).toBe(410);
    expect((await new Client(api.base).post(`/auth/verify-email/${tokenOf(email)}`)).status).toBe(200);
  });

  it('people who existed before keep signing in', async () => {
    const u = await newUser(db, T, 'viewer', { verified: false });
    await withTenant(db, T, (tx) => tx.query(`UPDATE app_user SET verification_required = false WHERE id = $1`, [u.id]));
    expect((await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).status).toBe(200);
  });
});

describe('password reset', () => {
  it('sends a link, sets the password once, ends every session, and answers the same for an unknown address', async () => {
    const u = await newUser(db, T, 'operations');
    const before = await new Client(api.base).signIn(u.email);
    expect((await new Client(api.base).post('/auth/forgot-password', { email: 'nobody@auth.test' })).status).toBe(200);
    expect(mailer.sent.some((m) => m.to === 'nobody@auth.test')).toBe(false);
    expect((await new Client(api.base).post('/auth/forgot-password', { email: u.email })).status).toBe(200);
    const token = tokenOf(u.email);
    expect((await new Client(api.base).post(`/auth/reset-password/${token}`, { password: 'short' })).status).toBe(400);
    expect((await new Client(api.base).post(`/auth/reset-password/${token}`, { password: 'a brand new password' })).status).toBe(200);
    expect((await new Client(api.base).post(`/auth/reset-password/${token}`, { password: 'another new password' })).status).toBe(410);
    expect((await before.get('/me')).status).toBe(401);
    await new Client(api.base).signIn(u.email, 'a brand new password');
    expect((await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).status).toBe(400);
  });
  it('there is no way to reset without the emailed link', async () => {
    expect((await new Client(api.base).post('/auth/reset-password/not-a-real-token', { password: 'a brand new password' })).status).toBe(410);
  });
});

describe('two-step sign-in', () => {
  async function enrol() {
    const u = await newUser(db, T, 'manager');
    const c = await new Client(api.base).signIn(u.email);
    const setup = (await c.post('/auth/mfa/setup')).body as { secret: string; otpauth: string };
    expect(setup.otpauth).toContain('otpauth://totp/');
    expect((await c.post('/auth/mfa/enable', { code: '000000' })).status).toBe(400);
    const on = await c.post('/auth/mfa/enable', { code: codeFor(setup.secret) });
    expect(on.status).toBe(200);
    expect(on.body.recovery_codes).toHaveLength(10);
    return { u, secret: setup.secret, recovery: on.body.recovery_codes as string[], c };
  }

  it('after the password, a code is needed; a wrong code is refused; the right one signs in', async () => {
    const { u, secret } = await enrol();
    const second = new Client(api.base);
    const step1 = await second.post('/auth/sign-in', { email: u.email, password: PASSWORD });
    expect(step1.body).toMatchObject({ ok: false, mfa: true });
    expect((await second.get('/me')).status).toBe(401); // not signed in yet
    expect((await second.post('/auth/sign-in/mfa', { challenge: step1.body.challenge, code: '123456' })).status).toBe(400);
    // the code for the SAME 30 s step was used to enable it: a fresh step is needed
    const done = await second.post('/auth/sign-in/mfa', { challenge: step1.body.challenge, code: codeFor(secret, 1) });
    expect(done.status).toBe(200);
    expect((await second.get('/me')).body.mfa).toMatchObject({ enabled: true });
  });

  it('a code works once', async () => {
    const { u, secret } = await enrol();
    const a = (await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).body.challenge;
    const b = (await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).body.challenge;
    const code = codeFor(secret, 1);
    expect((await new Client(api.base).post('/auth/sign-in/mfa', { challenge: a, code })).status).toBe(200);
    expect((await new Client(api.base).post('/auth/sign-in/mfa', { challenge: b, code })).status).toBe(400);
  });

  it('five wrong codes end the challenge', async () => {
    const { u, secret } = await enrol();
    const ch = (await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).body.challenge;
    for (let i = 0; i < 5; i++) await new Client(api.base).post('/auth/sign-in/mfa', { challenge: ch, code: '111111' });
    expect((await new Client(api.base).post('/auth/sign-in/mfa', { challenge: ch, code: codeFor(secret, 1) })).status).toBe(410);
  });

  it('a recovery code works once', async () => {
    const { u, recovery } = await enrol();
    const go = async (code: string) => {
      const ch = (await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).body.challenge;
      return (await new Client(api.base).post('/auth/sign-in/mfa', { challenge: ch, code })).status;
    };
    expect(await go(recovery[0]!)).toBe(200);
    expect(await go(recovery[0]!)).toBe(400);
    expect(await go(recovery[1]!)).toBe(200);
  });

  it('a password reset does not bypass it', async () => {
    const { u } = await enrol();
    await new Client(api.base).post('/auth/forgot-password', { email: u.email });
    await new Client(api.base).post(`/auth/reset-password/${tokenOf(u.email)}`, { password: 'a brand new password' });
    const r = await new Client(api.base).post('/auth/sign-in', { email: u.email, password: 'a brand new password' });
    expect(r.body).toMatchObject({ mfa: true });
  });

  it('turning it off needs the password and a code', async () => {
    const { c, secret } = await enrol();
    expect((await c.post('/auth/mfa/disable', { password: 'wrong password!!', code: codeFor(secret, 1) })).status).toBe(400);
    expect((await c.post('/auth/mfa/disable', { password: PASSWORD, code: codeFor(secret, 1) })).status).toBe(200);
    expect((await c.get('/auth/mfa')).body.enabled).toBe(false);
  });

  it('the secret is not stored in the clear', async () => {
    const { secret, u } = await enrol();
    const row = (await withTenant(db, T, (tx) => tx.query(`SELECT secret_ciphertext FROM user_mfa WHERE user_id = $1`, [u.id]))).rows[0];
    expect(row.secret_ciphertext).not.toContain(secret);
    expect(base32(fromBase32(secret))).toBe(secret);
  });

  it('when the company requires it, everything but the account is refused until set up', async () => {
    const t2 = await newTenant(db, 'RequireMfa');
    const owner = await new Client(api.base).signIn((await newUser(db, t2, 'owner')).email);
    expect((await owner.post('/auth/mfa/required', { required: true })).status).toBe(200);
    expect((await owner.get('/shipments')).status).toBe(403);
    expect((await owner.get('/me')).status).toBe(200);
    const setup = (await owner.post('/auth/mfa/setup')).body;
    expect((await owner.post('/auth/mfa/enable', { code: codeFor(setup.secret) })).status).toBe(200);
    expect((await owner.get('/shipments')).status).toBe(200);
  });
});
