import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeAuthConfig, createInvite, devResetAllowed, LOCK_AFTER_FAILURES, sessionUser, signIn } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, PASSWORD, setupDb, startApi, testDeps } from './helpers.ts';

let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
const clock = new Date('2026-10-21T08:00:00Z');

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db);
  api = await startApi(testDeps(db, () => clock));
});
afterAll(async () => { await api.close(); await db.end(); });

const auditActions = async (entityId: string) => withTenant(db, T, async (tx) =>
  (await tx.query(`SELECT action FROM audit_entry WHERE entity = 'user' AND entity_id = $1 ORDER BY id`, [entityId])).rows.map((r) => r.action));

describe('sign-in', () => {
  it('wrong password and unknown email give the same answer', async () => {
    const u = await newUser(db, T, 'documentation');
    const wrong = await new Client(api.base).post('/auth/sign-in', { email: u.email, password: 'not the password' });
    const unknown = await new Client(api.base).post('/auth/sign-in', { email: 'nobody@nowhere.test', password: 'whatever12345' });
    expect(wrong.status).toBe(400);
    expect(unknown.status).toBe(400);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('the right password signs in with httpOnly, Secure, SameSite cookies; the password is stored as Argon2id', async () => {
    const u = await newUser(db, T, 'manager');
    const c = new Client(api.base);
    const r = await c.post('/auth/sign-in', { email: u.email.toUpperCase(), password: PASSWORD });
    expect(r.status).toBe(200);
    const set = r.headers.getSetCookie();
    const session = set.find((x) => x.startsWith('marsa_session='))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(set.find((x) => x.startsWith('marsa_csrf='))).not.toMatch(/HttpOnly/i);
    expect((await c.get('/me')).body.user.email).toBe(u.email);
    const hash = (await db.query(`SELECT password_hash FROM auth_credential WHERE email = $1`, [u.email])).rows[0].password_hash;
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it(`locks the account after ${LOCK_AFTER_FAILURES} failures, for 15 minutes, even with the right password`, async () => {
    const u = await newUser(db, T, 'documentation');
    const now = new Date('2026-10-21T09:00:00Z');
    for (let i = 0; i < LOCK_AFTER_FAILURES; i++) await expect(signIn(db, u.email, 'wrong-password-x', { now })).rejects.toThrow(/do not match/);
    await expect(signIn(db, u.email, PASSWORD, { now })).rejects.toThrow(/Too many attempts/);
    await expect(signIn(db, u.email, PASSWORD, { now: new Date(now.getTime() + 14 * 60_000) })).rejects.toThrow(/Too many attempts/);
    await expect(signIn(db, u.email, PASSWORD, { now: new Date(now.getTime() + 16 * 60_000) })).resolves.toMatchObject({ userId: u.id });
    expect(await auditActions(u.id)).toEqual(expect.arrayContaining(['auth.sign_in_failed', 'auth.locked', 'auth.sign_in_locked', 'auth.signed_in']));
  });

  it('a deactivated person cannot sign in and their session stops working', async () => {
    const u = await newUser(db, T, 'viewer');
    const c = await new Client(api.base).signIn(u.email);
    await withTenant(db, T, (tx) => tx.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [u.id]));
    expect((await c.get('/me')).status).toBe(401);
    expect((await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).status).toBe(400);
  });

  it('idle sessions expire after 12 hours', async () => {
    const u = await newUser(db, T, 'viewer');
    const s = await signIn(db, u.email, PASSWORD, { now: new Date('2026-10-21T00:00:00Z') });
    expect(await sessionUser(db, s.sessionToken, new Date('2026-10-21T11:00:00Z'))).not.toBeNull();
    expect(await sessionUser(db, s.sessionToken, new Date('2026-10-22T00:00:01Z'))).toBeNull();
  });

  it('ignores any x-user header: the audit actor is the signed-in person', async () => {
    const u = await newUser(db, T, 'owner');
    const c = await new Client(api.base).signIn(u.email);
    const r = await c.post('/shipments', { reference: `XU-${Date.now()}` }, { 'x-user': 'mallory' });
    expect(r.status).toBe(201);
    const actor = await withTenant(db, T, async (tx) => (await tx.query(`SELECT actor FROM audit_entry WHERE entity_id = $1 AND action = 'shipment.created'`, [r.body.id])).rows[0].actor);
    expect(actor).toBe(`user:${u.id}`);
  });
});

describe('CSRF and sessions', () => {
  it('a changing request without the CSRF token is refused; with it, accepted', async () => {
    const u = await newUser(db, T, 'owner');
    const c = await new Client(api.base).signIn(u.email);
    expect((await c.post('/shipments', { reference: `CS-${Date.now()}` }, { 'x-csrf-token': '' })).status).toBe(403);
    expect((await c.post('/shipments', { reference: `CS-${Date.now()}` }, { 'x-csrf-token': 'forged' })).status).toBe(403);
    expect((await c.post('/shipments', { reference: `CS-${Date.now()}` })).status).toBe(201);
  });

  it('no session and no token: 401', async () => {
    expect((await new Client(api.base).get('/today')).status).toBe(401);
  });

  it('sign out everywhere ends every session', async () => {
    const u = await newUser(db, T, 'manager');
    const phone = await new Client(api.base).signIn(u.email);
    const laptop = await new Client(api.base).signIn(u.email);
    expect((await laptop.post('/auth/sign-out-everywhere')).status).toBe(200);
    expect((await phone.get('/me')).status).toBe(401);
    expect((await laptop.get('/me')).status).toBe(401);
  });

  it('change password needs the current one and signs out other sessions', async () => {
    const u = await newUser(db, T, 'manager');
    const other = await new Client(api.base).signIn(u.email);
    const c = await new Client(api.base).signIn(u.email);
    expect((await c.post('/auth/password', { current: 'wrong-current-pw', next: 'a brand new password' })).status).toBe(400);
    expect((await c.post('/auth/password', { current: PASSWORD, next: 'short' })).status).toBe(400);
    expect((await c.post('/auth/password', { current: PASSWORD, next: 'a brand new password' })).status).toBe(200);
    expect((await c.get('/me')).status).toBe(200);
    expect((await other.get('/me')).status).toBe(401);
    expect((await new Client(api.base).post('/auth/sign-in', { email: u.email, password: 'a brand new password' })).status).toBe(200);
  });
});

describe('invites', () => {
  const invite = async (role: 'sales_manager' | 'documentation', email: string, now = new Date()) =>
    withTenant(db, T, (tx) => createInvite(tx, email, role, 'system:test', now));

  it('shows the role in plain words, creates the account once, and refuses reuse', async () => {
    const { token } = await invite('sales_manager', `new.${Date.now()}@test.local`);
    const info = await new Client(api.base).get(`/auth/invite/${token}`);
    expect(info.body).toMatchObject({ role: 'sales_manager', role_label: 'Sales manager' });
    expect(info.body.role_description).toMatch(/shipments you are on/);
    const c = new Client(api.base);
    expect((await c.post(`/auth/invite/${token}`, { display_name: 'New Person', password: 'long enough password' })).status).toBe(200);
    expect((await c.get('/me')).body.user).toMatchObject({ role: 'sales_manager', shipment_scope: 'assigned' });
    expect((await new Client(api.base).post(`/auth/invite/${token}`, { display_name: 'Again', password: 'long enough password' })).status).toBe(410);
    expect((await new Client(api.base).get(`/auth/invite/${token}`)).status).toBe(410);
  });

  it('refuses an expired invite', async () => {
    const { token } = await invite('documentation', `old.${Date.now()}@test.local`, new Date('2026-01-01T00:00:00Z'));
    expect((await new Client(api.base).get(`/auth/invite/${token}`)).status).toBe(410);
    expect((await new Client(api.base).post(`/auth/invite/${token}`, { display_name: 'Late', password: 'long enough password' })).status).toBe(410);
  });

  it('stores only the hash of the invite token', async () => {
    const { token } = await invite('documentation', `hash.${Date.now()}@test.local`);
    expect((await db.query(`SELECT count(*)::int AS n FROM auth_token WHERE token_hash = $1`, [token])).rows[0].n).toBe(0);
  });
});

describe('development password reset', () => {
  it('is refused in production, and the server refuses to start with the flag on', () => {
    expect(devResetAllowed({ NODE_ENV: 'production', ALLOW_DEV_PASSWORD_RESET: '1' })).toBe(false);
    expect(devResetAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(() => assertSafeAuthConfig({ NODE_ENV: 'production', ALLOW_DEV_PASSWORD_RESET: '1' })).toThrow(/not allowed/);
    expect(() => assertSafeAuthConfig({ NODE_ENV: 'production' })).not.toThrow();
    expect(devResetAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(devResetAllowed({ NODE_ENV: 'development', ALLOW_DEV_PASSWORD_RESET: '0' })).toBe(false);
  });

  it('sets a new password, signs out other sessions and writes an audit entry', async () => {
    const u = await newUser(db, T, 'documentation');
    const before = await new Client(api.base).signIn(u.email);
    expect((await new Client(api.base).post('/auth/dev-reset', { email: u.email, password: 'reset via dev page' })).status).toBe(200);
    expect((await before.get('/me')).status).toBe(401);
    await new Client(api.base).signIn(u.email, 'reset via dev page');
    expect(await auditActions(u.id)).toContain('auth.dev_password_reset');
  });

  it('answers the same for an unknown email', async () => {
    expect((await new Client(api.base).post('/auth/dev-reset', { email: 'nobody@x.test', password: 'whatever whatever' })).status).toBe(200);
  });
});

describe('service logins', () => {
  it('a legacy API_TOKENS token is a service login with upload permissions only', async () => {
    process.env.API_TOKENS = `svc-test-token:${T}`;
    const r = await fetch(`${api.base}/me`, { headers: { authorization: 'Bearer svc-test-token' } });
    const me = (await r.json()) as { service: string; permissions: string[] };
    expect(me.service).toBe('env-token-1');
    expect(me.permissions.sort()).toEqual(['document.upload', 'shipment.create', 'shipment.view']);
    expect((await fetch(`${api.base}/me`, { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
  });
});
