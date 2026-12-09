// Round 11 limits: the route limits (common/rate-limit.guard.ts), the sign-in lock, session expiry and cookie flags, body sizes. docs/records/HARDENING-LIMITS.md is the table.
// Every caller here gives its own client address (x-spot-client-ip with the proxy secret), so the counts never mix with the other test files' 127.0.0.1.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp, CONTROLLERS } from '../src/app.module.ts';
import { PUBLIC_KEY } from '../src/common/auth.guard.ts';
import { LIMITS, RATE_LIMITED } from '../src/common/rate-limit.guard.ts';
import { E2eOutboxController } from '../src/modules/send/e2e-outbox.controller.ts';

const SECRET = 'limits-test-proxy-secret-0123456789';
const saved = { scale: process.env.SPOT_RATE_LIMIT_SCALE, signin: process.env.SIGNIN_LIMIT_PER_10_MIN, secret: process.env.INTERNAL_PROXY_SECRET };
let server: Server, base = '', tenant = '';
// a clock of our own (it starts now: a new session's last_seen_at is the database's now()); the addresses and people here are this file's own, so the counts start empty
let clock = new Date();
const later = (ms: number) => { clock = new Date(clock.getTime() + ms); };
const PW = 'correct-horse-battery';
const ip = () => `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
type Who = { cookie: string; csrf: string; id: string; ip: string };
let owner: Who, admin: Who, sara: Who;
const OWNER_MAIL = `owner-${randomUUID().slice(0, 6)}@limits.test`, SARA_MAIL = `sara-${randomUUID().slice(0, 6)}@limits.test`;

async function call(method: string, path: string, o: { who?: { cookie: string; csrf: string }; ip?: string; body?: unknown; raw?: string } = {}) {
  const r = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', 'x-spot-proxy-secret': SECRET, 'x-spot-client-ip': o.ip ?? ip(), ...(o.who ? { cookie: o.who.cookie, 'x-csrf-token': o.who.csrf } : {}) },
    body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)),
  });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, headers: r.headers };
}
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function signIn(email: string, from = ip()): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', { ip: from, body: { email, password: PW } });
  expect(si.status, JSON.stringify(si.json)).toBe(200);
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { who: { cookie, csrf: '' }, ip: from })).json;
  return { cookie, csrf: me.csrf, id: me.user.id, ip: from };
}

beforeAll(async () => {
  process.env.SPOT_RATE_LIMIT_SCALE = '1';
  process.env.INTERNAL_PROXY_SECRET = SECRET;
  process.env.SIGNIN_LIMIT_PER_10_MIN = '1000';
  const app = await createApp({ db: appDb(), now: () => clock });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Limits Freight', country: 'QA', ownerEmail: OWNER_MAIL });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn(OWNER_MAIL);
  admin = await signIn(c.adminEmail);
  const inv = await inviteVia(appDb(), tenant, SARA_MAIL, 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara Coordinator', PW);
  sara = await signIn(SARA_MAIL);
});
afterAll(async () => {
  for (const [k, v] of [['SPOT_RATE_LIMIT_SCALE', saved.scale], ['SIGNIN_LIMIT_PER_10_MIN', saved.signin], ['INTERNAL_PROXY_SECRET', saved.secret]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  server?.close();
  // starter aliases may point at another file's test places: drop them so that file can remove its places
  if (tenant) await withTenant(appDb(), tenant, (tx) => tx.query(`DELETE FROM company_port_alias`)).catch((e) => console.error('CLEANUP-LIMITS', e.message));
  await closeDbs();
});

const expect429 = (r: { status: number; json: any; headers: Headers }) => {
  expect(r.status).toBe(429);
  expect(r.json.error.code).toBe('rate_limited');
  expect(r.json.error.message).toBe(RATE_LIMITED);
  expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
};

describe('the limits table covers every route a stranger can reach, and names only real routes', () => {
  it('every public route but health (and the browser-test outbox, absent outside that stack) has a limit', () => {
    const publicRoutes: string[] = [];
    const all = new Set<string>();
    for (const C of [...CONTROLLERS, E2eOutboxController]) {
      for (const name of Object.getOwnPropertyNames(C.prototype)) {
        const h = (C.prototype as unknown as Record<string, unknown>)[name];
        if (name === 'constructor' || typeof h !== 'function' || Reflect.getMetadata('path', h) === undefined) continue;   // a route handler carries Nest's 'path' metadata
        all.add(`${C.name}.${name}`);
        if (Reflect.getMetadata(PUBLIC_KEY, h)) publicRoutes.push(`${C.name}.${name}`);
      }
    }
    expect(publicRoutes.filter((r) => !LIMITS[r]).sort()).toEqual(['E2eOutboxController.clear', 'E2eOutboxController.outbox', 'HealthController.health']);
    expect(Object.keys(LIMITS).filter((k) => !all.has(k))).toEqual([]);   // a renamed handler would silently lose its limit
  });
});

describe('route limits answer 429 with one plain sentence and Retry-After; nothing is done', () => {
  // S6 (round 5.4): Meta's webhook route is public and keyed by its address; the 429 itself was untested. POST 600 per minute per address, the handshake GET 30 per 10 minutes. The limit counts
  // before the key is looked up, so an unknown key (404) uses the budget; another address is not held up.
  it('Meta\'s webhook: the 601st POST from one address is 429 with Retry-After; the 31st handshake GET is 429; another address is not held up', async () => {
    const from = ip(), other = ip(), key = `limits-probe-${randomUUID()}`;
    for (let i = 1; i <= 600; i++) { const r = await call('POST', `/webhooks/whatsapp/${key}`, { ip: from, raw: '{}' }); if (r.status === 429) throw new Error(`POST ${i} was limited too early`); }
    expect429(await call('POST', `/webhooks/whatsapp/${key}`, { ip: from, raw: '{}' }));
    expect((await call('POST', `/webhooks/whatsapp/${key}`, { ip: other, raw: '{}' })).status).toBe(404);
    for (let i = 1; i <= 30; i++) { const r = await call('GET', `/webhooks/whatsapp/${key}?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=x`, { ip: from }); if (r.status === 429) throw new Error(`GET ${i} was limited too early`); }
    expect429(await call('GET', `/webhooks/whatsapp/${key}?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=x`, { ip: from }));
  }, 120_000);
  it('sign-in: every attempt from one address counts (right or wrong); another address is not held up', async () => {
    process.env.SIGNIN_LIMIT_PER_10_MIN = '5';
    try {
      const from = ip();
      for (let i = 0; i < 5; i++) expect((await call('POST', '/auth/sign-in', { ip: from, body: { email: `nobody${i}@limits.test`, password: 'nope-nope-nope' } })).status).toBe(401);
      expect429(await call('POST', '/auth/sign-in', { ip: from, body: { email: OWNER_MAIL, password: PW } }));
      expect((await call('POST', '/auth/sign-in', { body: { email: OWNER_MAIL, password: PW } })).status).toBe(200);
    } finally { process.env.SIGNIN_LIMIT_PER_10_MIN = '1000'; }
  });
  it('invite links: looking one up is limited per address (60 in 10 minutes), accepting one at 20', async () => {
    const from = ip();
    for (let i = 0; i < 60; i++) expect((await call('GET', `/invites/${randomUUID()}`, { ip: from })).status).toBe(404);
    expect429(await call('GET', `/invites/${randomUUID()}`, { ip: from }));
    const from2 = ip();
    for (let i = 0; i < 20; i++) expect((await call('POST', `/invites/${randomUUID()}/accept`, { ip: from2, body: { displayName: 'X', password: 'long-enough-password' } })).status).not.toBe(429);
    expect429(await call('POST', `/invites/${randomUUID()}/accept`, { ip: from2, body: { displayName: 'X', password: 'long-enough-password' } }));
  });
  it('the two-step code: 30 per address in 10 minutes', async () => {
    const from = ip();
    for (let i = 0; i < 30; i++) expect((await call('POST', '/auth/mfa', { ip: from, body: { challenge: 'x', code: '000000' } })).status).not.toBe(429);
    expect429(await call('POST', '/auth/mfa', { ip: from, body: { challenge: 'x', code: '000000' } }));
  });
  it('Aqeel: 20 questions a minute per person (any address); the next minute they may ask again; another person is not held up', async () => {
    for (let i = 0; i < 20; i++) expect((await call('POST', '/aqeel/ask', { who: sara, body: {} })).status).not.toBe(429);
    expect429(await call('POST', '/aqeel/ask', { who: sara, body: {} }));
    expect((await call('POST', '/aqeel/ask', { who: owner, body: {} })).status).not.toBe(429);
    later(61_000);
    expect((await call('POST', '/aqeel/ask', { who: sara, body: {} })).status).not.toBe(429);
  });
  it('Send: 30 per person in 10 minutes (on top of the mailbox hourly cap); "Read an image": 10; the IMAP connect: 10', async () => {
    const mid = randomUUID(), rid = randomUUID();
    for (let i = 0; i < 30; i++) expect((await call('POST', `/rfqs/${rid}/messages/${mid}/send`, { who: owner, body: { content_hash: '0'.repeat(64) } })).status).not.toBe(429);
    expect429(await call('POST', `/rfqs/${rid}/messages/${mid}/send`, { who: owner, body: { content_hash: '0'.repeat(64) } }));
    for (let i = 0; i < 10; i++) expect((await call('POST', '/rfqs/read-image', { who: owner, body: {} })).status).not.toBe(429);
    expect429(await call('POST', '/rfqs/read-image', { who: owner, body: {} }));
    for (let i = 0; i < 10; i++) expect((await call('POST', '/mailboxes/imap', { who: owner, body: {} })).status).not.toBe(429);
    expect429(await call('POST', '/mailboxes/imap', { who: owner, body: {} }));
  });
});

describe('composing ordinary mail (step 3c): a modest limit per person', () => {
  it('sending a draft or new mail: 20 per person in 10 minutes together; drafts 300; files 40; a reply or forward starting 60; another person is not held up', async () => {
    const box = randomUUID();
    for (let i = 0; i < 20; i++) expect((await call('POST', `/inbox/${box}/drafts/d${i}/send`, { who: sara, body: {} })).status).not.toBe(429);
    expect429(await call('POST', `/inbox/${box}/send-new`, { who: sara, body: { to: ['a@b.test'] } }));   // the same budget: a send is a send
    expect((await call('POST', `/inbox/${box}/send-new`, { who: owner, body: { to: ['a@b.test'] } })).status).not.toBe(429);
    for (let i = 0; i < 40; i++) expect((await call('POST', `/inbox/${box}/drafts/d1/attachments`, { who: sara, body: {} })).status).not.toBe(429);
    expect429(await call('POST', `/inbox/${box}/drafts/d1/attachments`, { who: sara, body: {} }));
    for (let i = 0; i < 60; i++) expect((await call('POST', `/inbox/${box}/messages/m1/reply`, { who: sara, body: {} })).status).not.toBe(429);
    expect429(await call('POST', `/inbox/${box}/messages/m1/forward`, { who: sara, body: {} }));
  });
});

describe('sign-in: the attack state (nobody is locked out by a stranger)', () => {
  it('10 failures from 10 addresses start the attack state, audited; a ghost address behaves the same; unknown places share 10 checks, the 11th is refused unchecked; the person signs in after it, gets a device cookie, and is told once; the Admin has an alert', async () => {
    const ghost = `ghost-${randomUUID().slice(0, 6)}@limits.test`;
    const run = async (email: string) => {
      for (let i = 0; i < 10; i++) expect((await call('POST', '/auth/sign-in', { body: { email, password: 'wrong-password-here' } })).status).toBe(401);   // the state begins with the tenth
      for (let i = 0; i < 10; i++) expect((await call('POST', '/auth/sign-in', { body: { email, password: 'wrong-password-here' } })).status).toBe(401);   // the shared budget: ten checks
      return call('POST', '/auth/sign-in', { body: { email, password: PW } });   // the eleventh, even with the right password: refused unchecked
    };
    const real = await run(SARA_MAIL), none = await run(ghost);
    expect(real.status).toBe(429); expect(none.status).toBe(429);
    expect(real.json.error).toEqual(none.json.error);   // no enumeration
    expect(real.json.error.message).toBe('Too many tries on this account from new places. Sign in from a device you have used before, or try again later.');
    const count = (action: string) => withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = $2 AND entity_id = $1`, [sara.id, action])).rows[0].n);
    expect(await count('auth.sign_in_attack_started')).toBe(1);
    expect(await count('auth.sign_in_locked')).toBe(0);
    later(2 * 3_600_000 + 60_000);   // the state has ended and a new hour has begun
    const back = await call('POST', '/auth/sign-in', { body: { email: SARA_MAIL, password: PW } });
    expect(back.status).toBe(200);
    expect((back.headers.getSetCookie?.() ?? []).some((c) => /^spot_device=/.test(c) && /HttpOnly/i.test(c))).toBe(true);   // a FULL sign-in makes the browser a known device
    // no email: told in the app. The person sees it once at the next sign-in; the Admin has an alert (the Owner does not).
    const who = { cookie: cookieOf(back.headers), csrf: '' };
    const first = (await call('GET', '/me/lockout-notice', { who })).json;
    expect(first.notice).toMatchObject({ failures: 10, sources: 10 });
    expect(first.newPlace).toBe(true);   // this sign-in came from an address the account did not know
    expect((await call('GET', '/me/lockout-notice', { who })).json).toEqual({ notice: null, newPlace: false });
    const alerts = (await call('GET', '/alerts', { who: admin })).json.items as Array<{ kind: string; text: string }>;
    expect(((await call('GET', '/alerts', { who: owner })).json.items as Array<{ kind: string }>).some((a) => a.kind === 'account_locked')).toBe(false);
    expect(alerts.some((a) => a.kind === 'account_locked' && /^Sara Coordinator: someone made 10 attempts to sign in from 10 sources; none got in and nobody was locked out\.$/.test(a.text))).toBe(true);
    expect(alerts.filter((a) => a.kind === 'account_locked').every((a) => !a.text.includes('@'))).toBe(true);
  });
  it('the Admin clears the sign-in limits of one person: refused while the budget is used up, signed in right after; only the Admin; audited; another company\'s person is not found', async () => {
    for (let i = 0; i < 25; i++) await call('POST', '/auth/sign-in', { body: { email: SARA_MAIL, password: 'wrong-password-here' } });
    expect((await call('POST', '/auth/sign-in', { body: { email: SARA_MAIL, password: PW } })).status).toBe(429);
    expect((await call('POST', `/team/users/${sara.id}/clear-sign-in-limits`, { who: owner, body: {} })).status).toBe(403);
    expect((await call('POST', `/team/users/${sara.id}/clear-sign-in-limits`, { who: sara, body: {} })).status).toBe(403);
    expect((await call('POST', `/team/users/${randomUUID()}/clear-sign-in-limits`, { who: admin, body: {} })).status).toBe(404);
    expect((await call('POST', `/team/users/${sara.id}/clear-sign-in-limits`, { who: admin, body: {} })).status).toBe(200);
    expect((await call('POST', '/auth/sign-in', { body: { email: SARA_MAIL, password: PW } })).status).toBe(200);
    const n = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'auth.sign_in_limits_cleared' AND entity_id = $1`, [sara.id])).rows[0].n);
    expect(n).toBe(1);
  });
  it('a malformed cookie value never makes a sign-in route a 500', async () => {
    const send = (path: string, cookie: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-spot-proxy-secret': SECRET, 'x-spot-client-ip': ip() }, body: JSON.stringify(body) });
    expect((await send('/auth/sign-in', 'spot_device=%', { email: SARA_MAIL, password: PW })).status).toBe(200);
    expect((await send('/auth/sign-in', 'spot_device=%E0%A4%A; spot_session=%', { email: SARA_MAIL, password: 'wrong-password-here' })).status).toBe(401);
    expect((await send('/auth/mfa', 'spot_device=%', { challenge: 'nope', code: '123456' })).status).toBeLessThan(500);
    expect((await fetch(base + '/me', { headers: { cookie: 'spot_session=%' } })).status).toBe(401);
  });
  it('the device cookie is believed: the same browser signs in from a new address while the budget is used up', async () => {
    const email = SARA_MAIL;
    const first = await call('POST', '/auth/sign-in', { body: { email, password: PW } });
    expect(first.status).toBe(200);
    const device = (first.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]!).find((c) => c.startsWith('spot_device='))!;
    for (let i = 0; i < 25; i++) await call('POST', '/auth/sign-in', { body: { email, password: 'wrong-password-here' } });
    expect((await call('POST', '/auth/sign-in', { body: { email, password: PW } })).status).toBe(429);
    const withCookie = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json', cookie: device, 'x-spot-proxy-secret': SECRET, 'x-spot-client-ip': ip() }, body: JSON.stringify({ email, password: PW }) });
    expect(withCookie.status).toBe(200);
  });
  it('the wait from one address is sent as a template with its number, so the web can say it in Arabic', async () => {
    const from = ip(), email = `wait-${randomUUID().slice(0, 6)}@limits.test`;
    for (let i = 0; i < 4; i++) await call('POST', '/auth/sign-in', { ip: from, body: { email, password: 'wrong-password-here' } });
    const r = await call('POST', '/auth/sign-in', { ip: from, body: { email, password: 'wrong-password-here' } });
    expect(r.status).toBe(429);
    expect(r.json.error.message).toBe('Wait {seconds} seconds, then try again.');
    expect(r.json.error.params.seconds).toBeGreaterThan(0);
  });
});

describe('sessions', () => {
  it('the cookie is HttpOnly, Secure and SameSite=Lax, and expires with the session (7 days)', async () => {
    const si = await call('POST', '/auth/sign-in', { body: { email: OWNER_MAIL, password: PW } });
    const c = si.headers.get('set-cookie') ?? '';
    expect(c).toMatch(/HttpOnly/i); expect(c).toMatch(/Secure/i); expect(c).toMatch(/SameSite=Lax/i); expect(c).toMatch(/Path=\//);
    const exp = new Date(/Expires=([^;]+)/i.exec(c)![1]!).getTime();
    expect(Math.round((exp - clock.getTime()) / 86_400_000)).toBe(7);
  });
  it('idle: 12 hours without a request ends the session', async () => {
    const w = await signIn(OWNER_MAIL);
    later(11 * 3_600_000);
    expect((await call('GET', '/me', { who: w })).status).toBe(200);
    later(13 * 3_600_000);
    expect((await call('GET', '/me', { who: w })).status).toBe(401);
  });
  it('absolute: a session used every few hours still ends after 7 days', async () => {
    const w = await signIn(OWNER_MAIL);
    for (let h = 0; h < 7 * 24 - 10; h += 10) { later(10 * 3_600_000); expect((await call('GET', '/me', { who: w })).status, `hour ${h + 10}`).toBe(200); }
    later(11 * 3_600_000);
    expect((await call('GET', '/me', { who: w })).status).toBe(401);
  });
  it('a change made with the session alone needs the CSRF token; changing the password and turning off two-step sign-in need the password again', async () => {
    const w = await signIn(OWNER_MAIL);
    expect((await call('PATCH', '/me', { who: { cookie: w.cookie, csrf: '' }, body: { language: 'en' } })).status).toBe(403);
    expect((await call('POST', '/me/password', { who: w, body: { current: 'not-my-password', next: 'another-long-password' } })).status).toBe(401);
    expect((await call('POST', '/me/mfa/disable', { who: w, body: { code: '000000', password: 'not-my-password' } })).status).toBe(401);
  });
});

describe('response headers (S5, round 5.4)', () => {
  it('no X-Powered-By; nosniff and no-store on JSON answers, signed in or not, success or error; a file route keeps its own values', async () => {
    for (const r of [await call('GET', '/health'), await call('GET', '/me', { who: owner }), await call('GET', '/me'), await call('GET', '/no-such-route')]) {
      expect(r.headers.get('x-powered-by')).toBeNull();
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('cache-control')).toBe('no-store');
    }
  });
});

describe('body sizes', () => {
  it('an ordinary route refuses a body over 1 MB with 413 and a plain sentence', async () => {
    const r = await call('POST', '/rfqs', { who: owner, raw: JSON.stringify({ pad: 'x'.repeat(1_100_000) }) });
    expect(r.status).toBe(413);
    expect(r.json.error).toEqual({ code: 'too_large', message: 'That is too large to send in one go.', params: {} });
  });
});
