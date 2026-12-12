// ROUND 7.2 (decision 75) over HTTP: the system email for sign-up links, "Forgot password" (the same answer for every address), the reset page's call, the Admin's reset of a coordinator's
// two-step sign-in, and the operator's fresh sign-up link (it goes to the registered address and the link never comes back).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upsertOperator } from '@spot/access';
import { FakeSystemMailer } from '@spot/kernel';
import { appDb, closeDbs, operatorDb, ownerDb } from '../../../tools/dev/testkit.ts';
import { totp } from '../../../packages/access/test/helpers.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, PW, q, server, signIn, type Who } from './access-walk.kit.ts';

let app: any, http: Server;
const mailer = new FakeSystemMailer();
const deps: any = { db: appDb(), operatorDb: operatorDb(), now: () => new Date(), systemMailer: null };
let A: Awaited<ReturnType<typeof company>>;
let sara: Who;
const OPPW = 'a long operator password', OPEMAIL = `op.${randomUUID().slice(0, 8)}@marsa.test`;
const tokenOf = (link: string) => link.split('/').pop()!;
const SENTENCE = 'If that address has an account, we have sent a link to it. It works once and expires in 30 minutes.';

beforeAll(async () => {
  app = await createApp(deps);
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  A = await company('Links Freight', 'links-a.test', ['sara', 'dora']);
  sara = A.who[1]!;
  await upsertOperator(deps.operatorDb, OPEMAIL, OPPW);
}, 180_000);
afterAll(async () => { await app?.close(); await closeDbs(); });
const emailOf = async (who: Who) => (await call('GET', '/me', who)).json.user.email as string;

describe('"Forgot password" over HTTP', () => {
  it('with no system sender every address gets the same plain 503 (it is honest about the server, and says nothing about the address)', async () => {
    deps.systemMailer = null;
    const a = await call('POST', '/auth/forgot-password', undefined, { email: await emailOf(sara) });
    const b = await call('POST', '/auth/forgot-password', undefined, { email: 'nobody@links-a.test' });
    expect([a.status, b.status]).toEqual([503, 503]);
    expect(a.json).toEqual(b.json);
  });
  it('with a sender the status and the body are identical for a registered and an unregistered address; only the registered one is mailed, one mail', async () => {
    deps.systemMailer = mailer;
    const email = await emailOf(sara);
    const real = await call('POST', '/auth/forgot-password', undefined, { email });
    const ghost = await call('POST', '/auth/forgot-password', undefined, { email: `ghost.${randomUUID().slice(0, 6)}@links-a.test` });
    const odd = await call('POST', '/auth/forgot-password', undefined, { email: 'NOT AN ADDRESS' });
    expect([real.status, ghost.status, odd.status]).toEqual([200, 200, 200]);
    expect(real.json).toEqual(ghost.json);
    expect(real.json).toEqual(odd.json);
    expect(real.json.message).toBe(SENTENCE);
    await new Promise((r) => setTimeout(r, 50));
    expect(mailer.sent.filter((m) => m.to === email)).toHaveLength(1);
    expect(mailer.sent.filter((m) => m.to.startsWith('ghost.'))).toHaveLength(0);
  });
  it('the reset call sets the password once, signs the person out everywhere, leaves two-step alone; an old or made-up link is refused', async () => {
    deps.systemMailer = mailer;
    const email = await emailOf(sara);
    mailer.sent.length = 0;
    await call('POST', '/auth/forgot-password', undefined, { email });
    await new Promise((r) => setTimeout(r, 50));
    const token = tokenOf(mailer.linkTo(email)!);
    expect((await call('POST', '/auth/reset-password', undefined, { token, password: 'short' })).status).toBe(400);
    const ok = await call('POST', '/auth/reset-password', undefined, { token, password: 'a brand new password 77' });
    expect(ok.status).toBe(200);
    expect((await call('GET', '/me', sara)).status).toBe(401);   // her session ended
    expect((await call('POST', '/auth/reset-password', undefined, { token, password: 'another password 99' })).status).toBe(410);
    expect((await call('POST', '/auth/reset-password', undefined, { token: 'x'.repeat(43), password: 'another password 99' })).status).toBe(404);
    expect((await call('POST', '/auth/sign-in', undefined, { email, password: PW })).status).toBe(401);
    expect((await call('POST', '/auth/sign-in', undefined, { email, password: 'a brand new password 77' })).status).toBe(200);
  });
  it('the per-source limit answers 429 with the same plain sentence for any address', async () => {
    deps.systemMailer = mailer;
    const prior = process.env.SPOT_RATE_LIMIT_SCALE; process.env.SPOT_RATE_LIMIT_SCALE = '1';
    try {
      const codes: number[] = [];
      for (let i = 0; i < 14; i++) codes.push((await call('POST', '/auth/forgot-password', undefined, { email: `burst${i}@links-a.test` }, { 'x-forwarded-for': '10.250.1.1' })).status);
      expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
      expect(codes.slice(10).every((c) => c === 429)).toBe(true);
    } finally { process.env.SPOT_RATE_LIMIT_SCALE = prior; }
  });
});

describe('invitations over HTTP: emailed when there is a sender, shown to the Admin when there is not', () => {
  it('with a sender the link is mailed to the invited address and is NOT returned; it registers that address', async () => {
    deps.systemMailer = mailer; mailer.sent.length = 0;
    const to = `new.${randomUUID().slice(0, 6)}@links-a.test`;
    const r = await call('POST', '/team/invites', A.admin, { email: to, role: 'coordinator' });
    expect(r.status).toBe(201);
    expect(r.json.emailSent).toBe(true);
    expect(r.json.token).toBeUndefined();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe(to);
    expect(mailer.sent[0]!.text).not.toMatch(/Links Freight/);
    const token = tokenOf(mailer.linkTo(to)!);
    expect((await call('GET', `/invites/${token}`)).json.email).toBe(to);
    // a link cannot be bent to another address: the accept call takes no address, and extra fields are ignored
    const acc = await call('POST', `/invites/${token}/accept`, undefined, { displayName: 'Nina', password: 'a long password 123', email: 'attacker@evil.test' });
    expect(acc.status).toBe(200);
    expect((await call('POST', '/auth/sign-in', undefined, { email: to, password: 'a long password 123' })).status).toBe(200);
    expect((await call('POST', '/auth/sign-in', undefined, { email: 'attacker@evil.test', password: 'a long password 123' })).status).toBe(401);
  });
  it('a refused mail server, or no sender, returns the link to the Admin as before', async () => {
    deps.systemMailer = null;
    const r = await call('POST', '/team/invites', A.admin, { email: `hand.${randomUUID().slice(0, 6)}@links-a.test`, role: 'manager' });
    expect(r.json.emailSent).toBe(false);
    expect(typeof r.json.token).toBe('string');
    const down = new FakeSystemMailer(); down.failNext = true; deps.systemMailer = down;
    const r2 = await call('POST', '/team/invites', A.admin, { email: `down.${randomUUID().slice(0, 6)}@links-a.test`, role: 'manager' });
    expect(r2.json.emailSent).toBe(false);
    expect(typeof r2.json.token).toBe('string');
  });
});

describe('invitations are limited per person', () => {
  it('an Admin\'s invitations stop at 20 in ten minutes with 429', async () => {
    deps.systemMailer = mailer;
    const prior = process.env.SPOT_RATE_LIMIT_SCALE; process.env.SPOT_RATE_LIMIT_SCALE = '1';
    try {
      const codes: number[] = [];
      for (let i = 0; i < 21; i++) codes.push((await call('POST', '/team/invites', A.admin, { email: `lim${i}.${randomUUID().slice(0, 5)}@links-a.test`, role: 'coordinator' })).status);
      const first = codes.findIndex((c) => c !== 201);   // earlier tests in this file used some of the Admin's 20
      expect(first).toBeGreaterThan(10);
      expect(codes[first]).toBe(429);
    } finally { process.env.SPOT_RATE_LIMIT_SCALE = prior; }
  });
});

describe('an Admin resets a coordinator\'s or manager\'s two-step sign-in', () => {
  it('works for a coordinator who has it on, refuses an Owner, needs the Admin\'s own password, and a coordinator cannot', async () => {
    const dora = A.who[2]!;
    const email = await emailOf(dora);
    // dora switches two-step on
    const start = await call('POST', '/me/mfa/start', dora, { password: PW });
    const conf = await call('POST', '/me/mfa/confirm', dora, { code: totp(start.json.secret, new Date()) });
    expect(conf.json.recoveryCodes).toHaveLength(10);
    const mfaRows = async () => (await q(A.tenant, `SELECT count(*)::int AS n FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL`, [dora.id]))[0].n;
    expect(await mfaRows()).toBe(1);
    expect((await call('POST', `/team/users/${dora.id}/reset-mfa`, dora, { password: PW })).status).toBe(403);   // not an Admin
    expect((await call('POST', `/team/users/${dora.id}/reset-mfa`, A.admin, { password: 'wrong password here' })).status).toBe(422);
    expect(await mfaRows()).toBe(1);
    const owner = A.who[0]!;
    expect((await call('POST', `/team/users/${owner.id}/reset-mfa`, A.admin, { password: PW })).status).toBe(422);   // an Owner: the server reset, not this
    expect((await call('POST', `/team/users/${randomUUID()}/reset-mfa`, A.admin, { password: PW })).status).toBe(404);
    const ok = await call('POST', `/team/users/${dora.id}/reset-mfa`, A.admin, { password: PW });
    expect(ok.status).toBe(200);
    expect(await mfaRows()).toBe(0);
    expect((await call('GET', '/me', dora)).status).toBe(401);   // her sessions ended
    const audit = await q(A.tenant, `SELECT count(*)::int AS n FROM audit_entry WHERE entity_id = $1 AND action = 'auth.mfa_reset_by_owner'`, [dora.id]);
    expect(audit[0].n).toBe(1);
    expect((await call('POST', '/auth/sign-in', undefined, { email, password: PW })).json.step).toBe('signed_in');   // no second step any more
  });
});

describe('the operator\'s fresh sign-up link over HTTP', () => {
  let cookie = '', csrf = '';
  const asOp = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(server.base + path, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let json: any = t; try { json = t ? JSON.parse(t) : null; } catch { /* text */ }
    return { status: r.status, json, text: t };
  };
  beforeAll(async () => {
    const step = await (await fetch(server.base + '/operator/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: OPEMAIL, password: OPPW }) })).json() as any;
    const setup = await (await fetch(server.base + '/operator/auth/setup/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challenge: step.challenge }) })).json() as any;
    const done = await fetch(server.base + '/operator/auth/setup/confirm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ challenge: step.challenge, code: totp(setup.secret, new Date()) }) });
    cookie = (done.headers.get('set-cookie') ?? '').split(';')[0]!;
    csrf = (await (await fetch(server.base + '/operator/me', { headers: { cookie } })).json() as any).csrf;
  });
  it('adding a company mails the Admin and returns no link; the fresh link goes to the registered address, replaces the earlier one, and is never shown', async () => {
    deps.systemMailer = mailer; mailer.sent.length = 0;
    const adminEmail = `admin.${randomUUID().slice(0, 6)}@fresh-co.test`;
    const add = await asOp('POST', '/operator/companies', { name: 'Fresh Co', country: 'QA', adminEmail, accessStart: '2026-01-01', accessEnd: '2099-01-01' });
    expect(add.status).toBe(200);
    expect(add.json.emailSent).toBe(true);
    expect(add.text).not.toMatch(/invite|token|http/);
    const first = tokenOf(mailer.linkTo(adminEmail)!);
    const again = await asOp('POST', `/operator/companies/${add.json.companyId}/admin-link`, {});
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ ok: true });
    expect(again.text).not.toMatch(/invite|token|http/);
    expect(mailer.sent.filter((m) => m.to === adminEmail)).toHaveLength(2);
    expect(mailer.sent.every((m) => m.to === adminEmail)).toBe(true);   // nothing to anyone else, no address from the request
    expect((await call('GET', `/invites/${first}`)).status).toBe(404);   // the earlier link no longer works
    expect((await call('GET', `/invites/${tokenOf(mailer.linkTo(adminEmail)!)}`)).status).toBe(200);
    const log = (await asOp('GET', '/operator/actions')).json.actions as Array<{ action: string; companyName: string }>;
    expect(log.filter((a) => a.action === 'admin_link.sent' && a.companyName === 'Fresh Co').length).toBe(2);
    // without a sender: refused with the plain sentence, nothing made
    deps.systemMailer = null;
    const none = await asOp('POST', `/operator/companies/${add.json.companyId}/admin-link`, {});
    expect(none.status).toBe(422);
    expect(none.json.error.message).toMatch(/system email is not set up/);
    const noSend = await asOp('POST', '/operator/companies', { name: 'No Mail Co', country: 'QA', adminEmail: `a.${randomUUID().slice(0, 6)}@nomail.test`, accessStart: '2026-01-01', accessEnd: '2099-01-01' });
    expect(noSend.json.emailSent).toBe(false);
    expect(noSend.text).not.toMatch(/invite|token|http/);
  });
});
