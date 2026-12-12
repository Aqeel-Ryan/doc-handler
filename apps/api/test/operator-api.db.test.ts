// ROUND 7.1 (decisions 73 and 74): the operator console over HTTP, and the access period as the company's people meet it.
//   1. the ACCESS WALK for the operator's routes only: every /operator route as an outsider, as a company Owner, Admin, Manager and coordinator (their own cookies, and their cookie values under the operator's cookie name),
//      as an operator who gave the password but not the second step, and as a signed-in operator without the CSRF token; each is refused;
//   2. the operator never passes a company's guard (the operator's cookie in the company's cookie name), and a company's person never passes the operator's;
//   3. the operator's flow: two-step required, add a company, health figures only (no content comes back), extend, suspend, lift, end, the history;
//   4. what a company's people see at each state: read-only refuses every change but sign-out, the Owner's export and their own account; closed refuses sign-in with one sentence.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLOSED_TEXT, READ_ONLY_TEXT, SUSPENDED_TEXT, upsertOperator } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, operatorDb, ownerDb } from '../../../tools/dev/testkit.ts';
import { totp } from '../../../packages/access/test/helpers.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, ins, PW, q, server, signIn, type Who } from './access-walk.kit.ts';

let app: any, http: Server;
const OPPW = 'a long operator password';
const OPEMAIL = `op.${randomUUID().slice(0, 8)}@marsa.test`;
let A: Awaited<ReturnType<typeof company>>, B: Awaited<ReturnType<typeof company>>;
let sara: Who, mina: Who;
let opCookie = '', opCsrf = '';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
const today = () => new Date().toISOString().slice(0, 10);
const plus = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function raw(method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
  const r = await fetch(server.base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...headers }, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
  const t = await r.text(); let json: any = t; try { json = t ? JSON.parse(t) : null; } catch { /* text */ }
  return { status: r.status, json, headers: r.headers };
}
const asOp = (method: string, path: string, body?: unknown) => raw(method, path, { cookie: opCookie, 'x-csrf-token': opCsrf }, body);

/** The routes of the operator console as the running app serves them. */
const operatorRoutes = (): string[] => {
  const stack = (app.getHttpAdapter().getInstance() as any)._router.stack as Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
  return [...new Set(stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : [])))].filter((k) => k.split(' ')[1]!.startsWith('/operator'));
};
const SIGN_IN_STEPS = ['POST /operator/auth/sign-in', 'POST /operator/auth/setup/start', 'POST /operator/auth/setup/confirm', 'POST /operator/auth/mfa'];
const fill = (p: string) => p.replace(/:([A-Za-z]+)/g, () => randomUUID());

beforeAll(async () => {
  const operatorPool = operatorDb();
  app = await createApp({ db: appDb(), operatorDb: operatorPool, now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  await upsertOperator(operatorPool, OPEMAIL, OPPW);
  A = await company('Operator A Freight', 'op-a.test', ['sara'], { owner: 'plain', manager: 'mina' });
  sara = A.who[1]!; mina = A.manager!;
  B = await company('Operator B Freight', 'op-b.test', ['bella']);
  await q(A.tenant, `UPDATE company_setting SET aqeel_enabled = false`);
}, 180_000);
afterAll(async () => { await app?.close(); await closeDbs(); });

describe('the operator\'s routes exist, and the company\'s own walks are unchanged', () => {
  it('exactly these routes', () => {
    expect(operatorRoutes().sort()).toEqual([
      'GET /operator/actions', 'GET /operator/companies', 'GET /operator/me',
      'POST /operator/auth/mfa', 'POST /operator/auth/setup/confirm', 'POST /operator/auth/setup/start', 'POST /operator/auth/sign-in', 'POST /operator/auth/sign-out',
      'POST /operator/companies', 'POST /operator/companies/sample', 'POST /operator/companies/:id/admin-link', 'POST /operator/companies/:id/end', 'POST /operator/companies/:id/extend', 'POST /operator/companies/:id/lift', 'POST /operator/companies/:id/suspend',
    ].sort());
  });
  it('without the operator\'s database connection there are no operator routes at all', async () => {
    const bare = await createApp({ db: appDb(), now: () => new Date() });
    const stack = (bare.getHttpAdapter().getInstance() as any)._router.stack as Array<{ route?: { path: string } }>;
    expect(stack.filter((l) => l.route?.path.startsWith('/operator')).length).toBe(0);
    await bare.close();
  });
});

describe('ACCESS WALK, the operator\'s routes only: refused for everyone who is not a signed-in operator', () => {
  const guarded = () => operatorRoutes().filter((r) => !SIGN_IN_STEPS.includes(r));
  const cases: Array<[string, () => Record<string, string>]> = [
    ['an outsider', () => ({})],
    ['a forged operator cookie', () => ({ cookie: 'spot_operator=not-a-real-token' })],
    ['a company Owner (own cookies)', () => ({ cookie: A.who[0]!.cookie, 'x-csrf-token': A.who[0]!.csrf })],
    ['a company Admin (own cookies)', () => ({ cookie: A.admin.cookie, 'x-csrf-token': A.admin.csrf })],
    ['a company Manager (own cookies)', () => ({ cookie: mina.cookie, 'x-csrf-token': mina.csrf })],
    ['a coordinator (own cookies)', () => ({ cookie: sara.cookie, 'x-csrf-token': sara.csrf })],
    ['a coordinator of another company', () => ({ cookie: B.who[1]!.cookie, 'x-csrf-token': B.who[1]!.csrf })],
    ['an Owner whose company cookie value is put under the operator cookie name', () => ({ cookie: `spot_operator=${decodeURIComponent(A.who[0]!.cookie.split('=').slice(1).join('='))}`, 'x-csrf-token': A.who[0]!.csrf })],
    ['an Admin the same way', () => ({ cookie: `spot_operator=${decodeURIComponent(A.admin.cookie.split('=').slice(1).join('='))}`, 'x-csrf-token': A.admin.csrf })],
  ];
  for (const [who, headers] of cases) {
    it(`${who}: every guarded operator route answers 401 and changes nothing`, async () => {
      const before = (await operatorDb().query(`SELECT count(*)::int AS n FROM operator_action`)).rows[0].n;
      for (const r of guarded()) {
        const [m, p] = r.split(' ') as [string, string];
        const res = await raw(m, fill(p), headers(), m === 'GET' ? undefined : { accessEnd: '2099-01-01' });
        expect(res.status, `${who}: ${r}`).toBe(401);
      }
      expect((await operatorDb().query(`SELECT count(*)::int AS n FROM operator_action`)).rows[0].n).toBe(before);
    });
  }
  it('an operator who gave the password but not the second step has no session: the challenge is not a cookie that opens anything', async () => {
    const step = await raw('POST', '/operator/auth/sign-in', {}, { email: OPEMAIL, password: OPPW });
    expect(step.status).toBe(200);
    expect(step.json.step).toBe('setup');
    expect(step.headers.get('set-cookie')).toBeNull();
    for (const r of guarded()) {
      const [m, p] = r.split(' ') as [string, string];
      expect((await raw(m, fill(p), { cookie: `spot_operator=${step.json.challenge}` }, m === 'GET' ? undefined : {})).status, r).toBe(401);
    }
    // and the second-step routes with a made-up challenge or a wrong code open nothing
    expect((await raw('POST', '/operator/auth/mfa', {}, { challenge: 'nope', code: '123456' })).status).toBe(410);
    expect((await raw('POST', '/operator/auth/setup/confirm', {}, { challenge: step.json.challenge, code: '000000' })).status).toBe(401);
  });
});

describe('the operator signs in with two steps and works', () => {
  it('first sign-in sets up the authenticator; the session cookie is HttpOnly and its own', async () => {
    const wrongPw = await raw('POST', '/operator/auth/sign-in', {}, { email: OPEMAIL, password: 'not the password' });
    expect(wrongPw.status).toBe(401);
    const step = await raw('POST', '/operator/auth/sign-in', {}, { email: OPEMAIL, password: OPPW });
    const setup = await raw('POST', '/operator/auth/setup/start', {}, { challenge: step.json.challenge });
    expect(setup.json.otpauth).toContain('otpauth://totp/');
    const done = await raw('POST', '/operator/auth/setup/confirm', {}, { challenge: step.json.challenge, code: totp(setup.json.secret, new Date()) });
    expect(done.status).toBe(200);
    const sc = done.headers.get('set-cookie') ?? '';
    expect(sc).toMatch(/^spot_operator=/); expect(sc).toMatch(/HttpOnly/i); expect(sc).not.toMatch(/spot_session/);
    opCookie = cookieOf(done.headers);
    const me = await raw('GET', '/operator/me', { cookie: opCookie });
    expect(me.json.operator.email).toBe(OPEMAIL);
    opCsrf = me.json.csrf;
    // the operator's cookie is no company session
    expect((await raw('GET', '/me', { cookie: opCookie.replace('spot_operator', 'spot_session') })).status).toBe(401);
    expect((await raw('GET', '/alerts/count', { cookie: opCookie })).status).toBe(401);
  });
  it('a change without the CSRF token, or with a company person\'s token, is refused', async () => {
    const id = A.tenant;
    expect((await raw('POST', `/operator/companies/${id}/suspend`, { cookie: opCookie })).status).toBe(403);
    expect((await raw('POST', `/operator/companies/${id}/suspend`, { cookie: opCookie, 'x-csrf-token': A.admin.csrf })).status).toBe(403);
  });
});

describe('adding a company, and the list shows health figures only', () => {
  let newId = '';
  it('adds a company with its Admin\'s address and dates; the answer holds an id and nothing else', async () => {
    const r = await asOp('POST', '/operator/companies', { name: 'Fresh Co', country: 'ae', adminEmail: 'ADMIN@fresh.test', accessStart: today(), accessEnd: plus(365) });
    expect(r.status).toBe(200);
    expect(Object.keys(r.json).sort()).toEqual(['companyId', 'emailSent']);   // an id and whether the Admin's link was emailed; never the link
    newId = r.json.companyId;
    expect((await asOp('POST', '/operator/companies', { name: 'Again Co', country: 'ae', adminEmail: 'admin@fresh.test', accessStart: today(), accessEnd: plus(365) })).status).toBe(422);   // that Admin address already belongs to a company
    expect((await asOp('POST', '/operator/companies', { name: 'Bad Co', country: 'ae', adminEmail: 'x@fresh.test', accessStart: today(), accessEnd: plus(-1) })).status).toBe(422);
    expect((await asOp('POST', '/operator/companies', { name: 'Bad Co', country: 'ae', adminEmail: 'x@fresh.test', accessStart: today(), accessEnd: plus(5), extra: 1 })).status).toBe(400);
  });
  it('lists every company with counts and dates; none of the content of the company is in the answer', async () => {
    // company A has an RFQ, a customer and a mailbox full of recognisable words
    const MARK = `ZEBRA-${randomUUID().slice(0, 6)}`;
    await ins(A.tenant, 'customer', { name: `Customer ${MARK}`, name_norm: `customer ${MARK}`.toLowerCase() });
    await ins(A.tenant, 'mailbox', { user_id: sara.id, kind: 'personal', provider: 'imap', address: `box-${MARK}@spy.test`.toLowerCase() });
    await ins(A.tenant, 'rfq', { reference: 'RFQ-2026-7771', assignee_id: sara.id, created_by_id: sara.id, customer_ref: MARK }).catch(async () => ins(A.tenant, 'rfq', { reference: 'RFQ-2026-7771', assignee_id: sara.id, created_by_id: sara.id }));
    await operatorDb().query(`SELECT operator_register_company($1, $2, 'admin@op-a.test', $3::date, $4::date)`, [(await operatorDb().query(`SELECT id FROM operator_account WHERE email = $1`, [OPEMAIL])).rows[0].id, A.tenant, plus(-30), plus(300)]);
    const r = await asOp('GET', '/operator/companies');
    expect(r.status).toBe(200);
    const list = r.json.companies as any[];
    const a = list.find((c) => c.companyId === A.tenant);
    expect(a).toMatchObject({ name: 'Operator A Freight', country: 'QA', state: 'active', mailboxesConnected: 1 });
    expect(a.users).toBeGreaterThanOrEqual(4);
    expect(a.rfqs.open).toBeGreaterThanOrEqual(1);
    expect(list.find((c) => c.companyId === newId)).toMatchObject({ name: 'Fresh Co', country: 'AE', adminEmail: 'admin@fresh.test', users: 0, state: 'active' });
    // THE RULE: only these keys, only numbers, dates, flags and the company's name and country
    const KEYS = ['companyId', 'name', 'country', 'adminEmail', 'accessStart', 'accessEnd', 'suspended', 'state', 'closesOn', 'users', 'mailboxesConnected', 'isSample', 'rfqs', 'lastActivity', 'spend30d', 'spendTotal'];   // isSample (round 7.5): the sample flag, nothing else new
    for (const c of list) {
      expect(Object.keys(c).sort()).toEqual([...KEYS].sort());
      expect(Object.keys(c.rfqs).sort()).toEqual(['cancelled', 'expired', 'lost', 'open', 'paused', 'won']);
      for (const k of ['users', 'mailboxesConnected', 'spend30d', 'spendTotal']) expect(typeof c[k], k).toBe('number');
    }
    const blob = JSON.stringify(r.json);
    for (const leak of [MARK, 'RFQ-2026-7771', 'spy.test', 'sara@op-a.test', 'owner@op-a.test', 'Sara Coordinator', 'Olivia Owner']) expect(blob, leak).not.toContain(leak);
  });
  it('the history names who, what, when and which company, and nothing else', async () => {
    const r = await asOp('GET', '/operator/actions');
    expect(r.status).toBe(200);
    const a = r.json.actions as any[];
    expect(a.find((x) => x.action === 'company.added' && x.companyName === 'Fresh Co')).toMatchObject({ operator: OPEMAIL });
    expect(a.some((x) => x.action === 'operator.signed_in')).toBe(true);
    for (const x of a) expect(Object.keys(x).sort()).toEqual(['action', 'at', 'companyName', 'detail', 'id', 'operator']);
  });
});

describe('what a company\'s people can do at each state', () => {
  const rfqBody = { customerName: 'Whoever', origin: 'Shanghai', destination: 'Doha' };
  it('active: they work as before', async () => {
    expect((await call('GET', '/rfqs', sara)).status).toBe(200);
    expect((await call('GET', '/me', sara)).json.access).toMatchObject({ state: 'active', text: null });
  });
  it('the operator ends access today: they can still sign in, look and export, but nothing can be created or sent; the mailbox is not read', async () => {
    expect((await asOp('POST', `/operator/companies/${A.tenant}/end`)).status).toBe(200);
    expect((await call('GET', '/me', sara)).json.access).toMatchObject({ state: 'read_only', text: READ_ONLY_TEXT });
    expect((await call('GET', '/rfqs', sara)).status).toBe(200);                      // they see their RFQs
    expect((await call('GET', '/customers', A.who[0]!)).status).not.toBe(401);
    for (const [m, p, who] of [['POST', '/rfqs', sara], ['POST', '/customers', sara], ['PATCH', '/settings/system', A.admin], ['POST', '/team/invites', A.admin], ['POST', `/rfqs/${randomUUID()}/messages/${randomUUID()}/send`, sara], ['POST', '/partners', sara]] as const) {
      const r = await call(m, p, who, rfqBody);
      expect(r.status, `${m} ${p}`).toBe(403);
      expect(r.json.error.code, `${m} ${p}`).toBe('access_read_only');
      expect(r.json.error.message).toBe(READ_ONLY_TEXT);
    }
    expect((await call('POST', '/dataset/export', A.who[0]!, {})).status).toBe(200);   // the Owner's export of their own data stays open
    expect((await call('POST', '/alerts/read', sara, { all: true })).status).toBe(200);
    expect((await call('POST', '/auth/sign-out', sara)).status).toBe(200);
    // a button on WhatsApp creates nothing either: the press runner's session is null for a company that is not active
    const { readableMailboxes } = await import('../../worker/src/intake.ts');
    expect((await readableMailboxes(appDb())).filter((m) => m.tenantId === A.tenant)).toEqual([]);
  });
  it('suspended behaves like ended; lifting it, and extending the end, bring it back', async () => {
    await asOp('POST', `/operator/companies/${A.tenant}/extend`, { accessEnd: plus(200) });
    sara = await signIn('sara@op-a.test');
    expect((await call('GET', '/me', sara)).json.access.state).toBe('active');
    expect((await asOp('POST', `/operator/companies/${A.tenant}/suspend`)).status).toBe(200);
    expect((await call('GET', '/me', sara)).json.access).toMatchObject({ state: 'suspended', text: SUSPENDED_TEXT });
    expect((await call('POST', '/customers', sara, { name: 'X' })).json.error.code).toBe('access_read_only');
    expect((await asOp('POST', `/operator/companies/${A.tenant}/suspend`)).status).toBe(422);   // already suspended: said in a plain sentence
    expect((await asOp('POST', `/operator/companies/${A.tenant}/lift`)).status).toBe(200);
    expect((await call('GET', '/me', sara)).json.access.state).toBe('active');
    expect((await call('POST', '/customers', sara, { name: 'Back In Business' })).status).toBe(201);
  });
  it('closed: sign-in is refused with one plain sentence after the right password, and a held session no longer works', async () => {
    const held = await signIn('sara@op-a.test');
    // 40 days after an end date (set by the schema owner, as a clock that has run on)
    await withTenant(ownerDb(), A.tenant, (tx) => tx.query(`UPDATE company_access SET access_start = current_date - 400, access_end = current_date - 40, suspended = false`));
    expect((await call('GET', '/me', held)).status).toBe(401);
    const si = await raw('POST', '/auth/sign-in', {}, { email: 'sara@op-a.test', password: PW });
    expect(si.status).toBe(403);
    expect(si.json.error.message).toBe(CLOSED_TEXT);
    expect((await raw('POST', '/auth/sign-in', {}, { email: 'sara@op-a.test', password: 'wrong password here' })).json.error.message).not.toBe(CLOSED_TEXT);
    // the operator brings it back
    expect((await asOp('POST', `/operator/companies/${A.tenant}/extend`, { accessEnd: plus(100) })).status).toBe(200);
    expect((await raw('POST', '/auth/sign-in', {}, { email: 'sara@op-a.test', password: PW })).status).toBe(200);
  });
  it('another company is untouched by all of it', async () => {
    expect((await call('GET', '/me', B.who[1]!)).json.access.state).toBe('active');
    expect((await call('POST', '/customers', B.who[1]!, { name: 'B Customer' })).status).toBe(201);
  });
});
