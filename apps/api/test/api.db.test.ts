import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeRfq, bootCompany } from '../../../tools/dev/testkit.ts';
import { createApp, CONTROLLERS } from '../src/app.module.ts';
import { PUBLIC_KEY } from '../src/common/auth.guard.ts';

let server: Server, base = '';
let adminCookie = '', adminCsrf = '', ownerCookie = '', ownerCsrf = '', coordCookie = '', coordCsrf = '', coordId = '', tenant = '';
const PW = 'correct-horse-battery';

async function call(method: string, path: string, o: { cookie?: string; csrf?: string; body?: unknown } = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.csrf ? { 'x-csrf-token': o.csrf } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await r.text();
  return { status: r.status, headers: r.headers, json: text ? JSON.parse(text) : null };
}
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'API Test Freight', country: 'QA', ownerEmail: 'owner@api.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  adminCookie = cookieOf((await call('POST', '/auth/sign-in', { body: { email: c.adminEmail, password: PW } })).headers);
  adminCsrf = (await call('GET', '/me', { cookie: adminCookie })).json.csrf;
  const si = await call('POST', '/auth/sign-in', { body: { email: 'owner@api.test', password: PW } });
  ownerCookie = cookieOf(si.headers);
  ownerCsrf = (await call('GET', '/me', { cookie: ownerCookie })).json.csrf;
  const inv = await call('POST', '/team/invites', { cookie: adminCookie, csrf: adminCsrf, body: { email: 'sara@api.test', role: 'coordinator' } });
  const acc = await call('POST', `/invites/${inv.json.token}/accept`, { body: { displayName: 'Sara Coordinator', password: PW } });
  coordCookie = cookieOf(acc.headers);
  const me = (await call('GET', '/me', { cookie: coordCookie })).json;
  coordCsrf = me.csrf; coordId = me.user.id;
});
afterAll(async () => { server?.close(); await closeDbs(); });

describe('sign-in and session', () => {
  it('signs in, sets an HttpOnly cookie, and GET /me tells who and what company', async () => {
    const si = await call('POST', '/auth/sign-in', { body: { email: 'owner@api.test', password: PW } });
    expect(si.json).toEqual({ step: 'signed_in' });
    expect(si.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    const me = (await call('GET', '/me', { cookie: ownerCookie })).json;
    expect(me.user).toMatchObject({ email: 'owner@api.test', role: 'owner', alsoCoordinator: true, displayName: 'Olivia Owner' });
    expect(me.company.name).toBe('API Test Freight');
    expect(me.settings.rfqVisibility).toBeUndefined();   // there is no such setting
    expect(me.settings.managersEnabled).toBe(false);
    expect(me.settings.aqeelEnabled).toBe(true);        // Aqeel is on by default
  });
  it('gives one sentence for a wrong password and for an unknown address', async () => {
    const a = await call('POST', '/auth/sign-in', { body: { email: 'owner@api.test', password: 'nope-nope-nope' } });
    const b = await call('POST', '/auth/sign-in', { body: { email: 'nobody@api.test', password: 'nope-nope-nope' } });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.json.error.message).toBe('Email or password is incorrect.');
    expect(b.json.error.message).toBe(a.json.error.message);
  });
  it('a change without the CSRF token is refused; with it, works; the token is the same in every tab', async () => {
    expect((await call('PATCH', '/settings/policy', { cookie: ownerCookie, body: { defaultMarginPct: 13 } })).status).toBe(403);
    expect((await call('GET', '/me', { cookie: ownerCookie })).json.csrf).toBe(ownerCsrf);
    const r = await call('PATCH', '/settings/policy', { cookie: ownerCookie, csrf: ownerCsrf, body: { defaultMarginPct: 13 } });
    expect(r.status).toBe(200); expect(r.json.defaultMarginPct).toBe(13);
    await call('PATCH', '/settings/policy', { cookie: ownerCookie, csrf: ownerCsrf, body: { defaultMarginPct: 12 } });
  });
  it('sign-out ends the session', async () => {
    const si = await call('POST', '/auth/sign-in', { body: { email: 'owner@api.test', password: PW } });
    const ck = cookieOf(si.headers);
    const csrf = (await call('GET', '/me', { cookie: ck })).json.csrf;
    await call('POST', '/auth/sign-out', { cookie: ck, csrf });
    expect((await call('GET', '/me', { cookie: ck })).status).toBe(401);
  });
});

describe('access', () => {
  it('settings are split: the Owner changes policy, the Admin the system, nobody the other\'s; a coordinator neither; there is no all-RFQs setting', async () => {
    const c = { cookie: coordCookie, csrf: coordCsrf }, o = { cookie: ownerCookie, csrf: ownerCsrf }, a = { cookie: adminCookie, csrf: adminCsrf };
    expect((await call('PATCH', '/settings/policy', { ...c, body: { defaultMarginPct: 14 } })).status).toBe(403);
    expect((await call('PATCH', '/settings/system', { ...c, body: { mfaRequired: true } })).status).toBe(403);
    expect((await call('PATCH', '/settings/policy', { ...a, body: { defaultMarginPct: 14 } })).status).toBe(403);
    expect((await call('PATCH', '/settings/system', { ...o, body: { mfaRequired: true } })).status).toBe(403);
    expect((await call('PATCH', '/settings/policy', { ...o, body: { mfaRequired: true } })).json.error.code).toBe('wrong_group');   // a system field sent to the policy route: refused, not dropped
    expect((await call('PATCH', '/settings/system', { ...a, body: { defaultMarginPct: 14 } })).json.error.code).toBe('wrong_group');
    expect((await call('PATCH', '/settings/policy', { ...o, body: { rfqVisibility: 'all' } })).status).toBe(400);
    expect((await call('PATCH', '/settings', { ...o, body: { defaultMarginPct: 14 } })).status).toBe(404);
    expect((await call('PATCH', '/settings/policy', { ...o, body: { approvalMarkupPolicy: 'below_minimum', approvalWaitHours: 6 } })).json).toMatchObject({ approvalMarkupPolicy: 'below_minimum', approvalWaitHours: 6 });
    expect((await call('PATCH', '/settings/system', { ...a, body: { managersEnabled: true, partnerProtectionEnabled: true, protectionCaseNewCustomer: true, protectionCaseNewPartner: true, sendHourlyCap: 40 } })).json).toMatchObject({ managersEnabled: true, partnerProtectionEnabled: true, sendHourlyCap: 40 });
    await call('PATCH', '/settings/system', { ...a, body: { managersEnabled: false, partnerProtectionEnabled: false, protectionCaseNewCustomer: false, protectionCaseNewPartner: false, sendHourlyCap: 30 } });
    await call('PATCH', '/settings/policy', { ...o, body: { approvalMarkupPolicy: 'none', approvalWaitHours: 4 } });
  });
  it('a coordinator cannot invite people or read the audit log; the Owner cannot invite; the Admin and the Owner each read their own half of the log', async () => {
    expect((await call('POST', '/team/invites', { cookie: coordCookie, csrf: coordCsrf, body: { email: 'x@api.test', role: 'owner' } })).status).toBe(403);
    expect((await call('POST', '/team/invites', { cookie: ownerCookie, csrf: ownerCsrf, body: { email: 'x@api.test', role: 'coordinator' } })).status).toBe(403);
    expect((await call('GET', '/audit', { cookie: coordCookie })).status).toBe(403);
    const security = (await call('GET', '/audit', { cookie: adminCookie })).json.entries as Array<{ action: string }>;
    const business = (await call('GET', '/audit', { cookie: ownerCookie })).json.entries as Array<{ action: string }>;
    expect(security.length).toBeGreaterThan(0); expect(business.length).toBeGreaterThan(0);
    expect(security.some((e) => e.action === 'user.invited')).toBe(true);
    expect(security.every((e) => !/^(rfq|quote|quotation|customer|partner|margin_rule|tariff)\./.test(e.action) && e.action !== 'settings.policy_changed')).toBe(true);
    expect(business.some((e) => e.action === 'settings.policy_changed')).toBe(true);
    expect(business.every((e) => !/^(user|auth|mailbox|company)\./.test(e.action) && e.action !== 'settings.system_changed')).toBe(true);
  });
  it('the last Owner and the last Admin cannot be demoted', async () => {
    const team = (await call('GET', '/team', { cookie: adminCookie })).json;
    for (const [role, code] of [['owner', 'last_owner'], ['admin', 'last_admin']] as const) {
      const who = team.users.find((u: { role: string }) => u.role === role);
      const r = await call('PATCH', `/team/users/${who.id}`, { cookie: adminCookie, csrf: adminCsrf, body: { role: 'coordinator' } });
      expect(r.status).toBe(409); expect(r.json.error.code).toBe(code);
    }
  });
  it('refuses a public webmail domain as a company domain, accepts the company own, and audits it', async () => {
    expect((await call('POST', '/settings/domains', { cookie: ownerCookie, csrf: ownerCsrf, body: { domain: 'api.test' } })).status).toBe(403);   // domains are the Admin's
    const bad = await call('POST', '/settings/domains', { cookie: adminCookie, csrf: adminCsrf, body: { domain: 'gmail.com' } });
    expect(bad.status).toBe(422); expect(bad.json.error.code).toBe('public_domain');
    const ok = await call('POST', '/settings/domains', { cookie: adminCookie, csrf: adminCsrf, body: { domain: 'Api.Test' } });
    expect(ok.status).toBe(201);
    expect((await call('GET', '/settings', { cookie: adminCookie })).json.domains.map((d: { domain: string }) => d.domain)).toContain('api.test');
    const audit = (await call('GET', '/audit', { cookie: adminCookie })).json.entries;
    expect(audit.some((e: { action: string }) => e.action === 'settings.domain_added')).toBe(true);
  });
});

describe('an RFQ a person may not see answers 404, never 403', () => {
  let mine = '', theirs = '', unassigned = '', passedOn = '';
  beforeAll(async () => {
    const ownerId = (await call('GET', '/me', { cookie: ownerCookie })).json.user.id;
    await withTenant(appDb(), tenant, async (tx) => {
      mine = await makeRfq(tx, { assignee: coordId });
      theirs = await makeRfq(tx, { assignee: ownerId, createdBy: ownerId });   // the Owner is also a coordinator here: this RFQ is theirs
      unassigned = await makeRfq(tx, { assignee: null });
      passedOn = await makeRfq(tx, { assignee: ownerId });
      await tx.query(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [passedOn, coordId]);
    });
  });
  it('a coordinator sees own, unassigned, and ones they passed on; not another person\'s', async () => {
    for (const id of [mine, unassigned, passedOn]) expect((await call('GET', `/rfqs/${id}`, { cookie: coordCookie })).status, id).toBe(200);
    const r = await call('GET', `/rfqs/${theirs}`, { cookie: coordCookie });
    expect(r.status).toBe(404);
    expect((await call('GET', `/rfqs/${theirs}/timeline`, { cookie: coordCookie })).status).toBe(404);
    expect((await call('GET', `/rfqs/${theirs}`, { cookie: ownerCookie })).status).toBe(200);
    const list = (await call('GET', '/rfqs?tab=all', { cookie: coordCookie })).json;
    expect(list.items.map((i: { id: string }) => i.id)).not.toContain(theirs);
  });
  it('there is no "all RFQs": no setting for it, no scope for it, and the Admin sees none', async () => {
    expect((await call('PATCH', '/settings/policy', { cookie: ownerCookie, csrf: ownerCsrf, body: { rfqVisibility: 'all' } })).status).toBe(400);
    expect((await call('GET', '/rfqs?scope=all', { cookie: coordCookie })).status).toBe(400);
    expect((await call('GET', `/rfqs/${theirs}`, { cookie: coordCookie })).status).toBe(404);
    for (const id of [mine, theirs, unassigned]) expect((await call('GET', `/rfqs/${id}`, { cookie: adminCookie })).status, id).toBe(404);
    expect((await call('GET', '/rfqs', { cookie: adminCookie })).status).toBe(403);
  });
  it('another company\'s RFQ is 404 too, and a malformed id is 404', async () => {
    const other = await bootCompany(appDb(), { name: 'Other Co', country: 'QA', ownerEmail: 'o@other.test' });
    await acceptInvite(appDb(), other.inviteToken, 'Other Owner', PW);
    const ck = cookieOf((await call('POST', '/auth/sign-in', { body: { email: 'o@other.test', password: PW } })).headers);
    expect((await call('GET', `/rfqs/${mine}`, { cookie: ck })).status).toBe(404);
    expect((await call('GET', '/rfqs/not-an-id', { cookie: ownerCookie })).status).toBe(404);
  });
});

describe('place aliases in Settings, and the second-Owner hint', () => {
  it('a coordinator adds and removes an alias, the Admin and the Owner (not also a coordinator) cannot, an unknown place is refused, and each change is audited', async () => {
    const { ownerDb } = await import('../../../tools/dev/testkit.ts');
    await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
    try {
    const add = await call('POST', '/settings/aliases', { cookie: coordCookie, csrf: coordCsrf, body: { written: 'Hamad Port Terminal', locode: 'QAHMD' } });
    expect(add.status).toBe(201); expect(add.json.locode).toBe('QAHMD');
    const list = (await call('GET', '/settings/aliases', { cookie: coordCookie })).json.aliases;
    const mine = list.find((a: { aliasNorm: string }) => a.aliasNorm === 'hamad port terminal');
    expect(mine).toMatchObject({ locode: 'QAHMD', source: 'manual' });
    expect((await call('POST', '/settings/aliases', { cookie: adminCookie, csrf: adminCsrf, body: { written: 'X Port', locode: 'QAHMD' } })).status).toBe(403);
    expect((await call('GET', '/settings/aliases', { cookie: adminCookie })).status).toBe(403);
    expect((await call('DELETE', `/settings/aliases/${mine.id}`, { cookie: adminCookie, csrf: adminCsrf })).status).toBe(403);
    expect((await call('POST', '/settings/aliases', { cookie: coordCookie, csrf: coordCsrf, body: { written: 'Nowhere Port', locode: 'ZZZZZ' } })).json.error.code).toBe('unknown_place');
    expect((await call('DELETE', `/settings/aliases/${mine.id}`, { cookie: coordCookie, csrf: coordCsrf })).status).toBe(200);
    const audit = (await call('GET', '/audit', { cookie: ownerCookie })).json.entries.map((e: { action: string }) => e.action);
    expect(audit).toEqual(expect.arrayContaining(['settings.alias_saved', 'settings.alias_removed']));
    } finally { await ownerDb().query(`DELETE FROM ref_unlocode WHERE code = 'QAHMD' AND source = 'test'`); }   // shared reference data: leave nothing behind
  });
  it('with one Owner and one Admin the Admin\'s team list suggests a second of each (it never requires it); the Owner has no team list', async () => {
    const t = (await call('GET', '/team', { cookie: adminCookie })).json;
    expect(t.activeOwners).toBe(1); expect(t.suggestSecondOwner).toBe(true);
    expect(t.activeAdmins).toBe(1); expect(t.suggestSecondAdmin).toBe(true);
    expect((await call('GET', '/team', { cookie: coordCookie })).json.invites).toEqual([]);
  });
});

describe('structural: every route needs a session unless marked public', () => {
  it('answers 401 without a cookie for every non-public route', async () => {
    const seen: string[] = [];
    for (const C of CONTROLLERS as unknown as (new () => object)[]) {
      const prefix = Reflect.getMetadata('path', C) as string;
      for (const name of Object.getOwnPropertyNames(C.prototype)) {
        if (name === 'constructor') continue;
        const h = (C.prototype as Record<string, unknown>)[name] as (...a: unknown[]) => unknown;
        const path = Reflect.getMetadata('path', h) as string | undefined;
        const method = Reflect.getMetadata('method', h) as number | undefined;
        if (path === undefined || method === undefined) continue;
        const isPublic = Reflect.getMetadata(PUBLIC_KEY, h) === true;
        const verb = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'][method]!;
        const url = '/' + [prefix, path].filter((x) => x && x !== '/').join('/').replace(/:[a-zA-Z]+\([^)]*\)/g, 'google').replace(/:[a-zA-Z]+/g, '00000000-0000-0000-0000-000000000000');
        seen.push(`${verb} ${url}${isPublic ? ' (public)' : ''}`);
        if (!isPublic) {
          const r = await call(verb, url, { body: verb === 'GET' ? undefined : {} });
          expect(r.status, `${verb} ${url}`).toBe(401);
        }
      }
    }
    expect(seen.length).toBeGreaterThan(20);
    // round 4.3: Meta's webhook for the WhatsApp customer line is public (no session); nothing is read before its signature passes (apps/api/test/whatsapp-api.db.test.ts [wa:signature])
    expect(seen.filter((s) => s.includes('(public)')).sort()).toEqual(['GET /health (public)', 'GET /invites/00000000-0000-0000-0000-000000000000 (public)', 'GET /webhooks/whatsapp/00000000-0000-0000-0000-000000000000 (public)', 'POST /auth/mfa (public)', 'POST /auth/sign-in (public)', 'POST /invites/00000000-0000-0000-0000-000000000000/accept (public)', 'POST /webhooks/whatsapp/00000000-0000-0000-0000-000000000000 (public)']);
  });
});
