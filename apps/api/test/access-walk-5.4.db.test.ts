// Round 5.4: the FULL ACCESS WALK, the part the generated walk (access-walk.db.test.ts, access-walk-ids.db.test.ts) does not make. Those two walk every registered route for eight people (three roles, a Manager,
// another coordinator, another company's three). This file adds the people and the lines they leave out:
//   1. an OUTSIDER (no session, a forged cookie, a made-up CSRF token) on EVERY registered route: 401, nothing changed; the public routes are exactly the seven named here;
//   2. a DEACTIVATED person (coordinator, Manager, Owner, Admin) with the cookie they held: 401 on every route, and no new sign-in;
//   3. BOTH WHATSAPP LINES, Meta's public routes (GET handshake and POST), for two companies: the key, the verify value and the signature each belong to ONE line; a second company never reads or writes the first's;
//   4. the STAFF LINE's press and silence: an unlinked number, another company's number, a Manager's number on a coordinator's button, a deactivated person's number;
//   5. a person WITHOUT two-step sign-in where it is required (Owner, Admin): every route but the account's own is 403 mfa_setup_required, for both companies; a coordinator and a Manager are not stopped.
// Nothing here changes product code. No live model call (the planner is a fake), no network (Meta is an in-test fake).
process.env.WA_TOKEN_KEY ??= Buffer.alloc(32, 54).toString('base64');
process.env.WA_PHONE_KEY ??= Buffer.alloc(32, 55).toString('base64');
import 'reflect-metadata';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import type { JsonTask } from '@spot/kernel';
import { keyHash, MemoryWaTransport, signBody, sealWa, verifyHash, waBind } from '@spot/intake/whatsapp';
import { STAFF_TEMPLATES } from '@spot/intake/staffline';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, ins, PW, q, server, signIn, snapshot, type Who } from './access-walk.kit.ts';

let app: any, http: Server, A = '', B = '';
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who, bOwner: Who, bAdmin: Who, bella: Who;
let dora: Who, mo: Who, owner2: Who, admin2: Who;   // the four people who are deactivated (one of each role)
const meta = new MemoryWaTransport();
let planned: unknown = { calls: [], none: '' };
const seen: JsonTask[] = [];
const reader = { id: 'fake-walk', async readJson(task: JsonTask) { seen.push(task); return task.name === 'aqeel-plan' ? planned : null; } };
const plan = (tool: string, args: Record<string, string> = {}) => ({ calls: [{ tool, args: Object.entries(args).map(([name, value]) => ({ name, value })) }], none: '' });

/** Every route the running app serves (the __e2e test routes exist only with E2E switches on and answer 404 outside them). */
const registered = (): string[] => {
  const stack = (app.getHttpAdapter().getInstance() as any)._router.stack as Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
  return [...new Set(stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : [])))].filter((k) => !k.includes('/__e2e/'));
};
const split = (k: string) => k.split(' ') as [string, string];
/** A path with every parameter filled by an id that exists nowhere (the first guard, the session, answers before any id is looked at). */
const fill = (path: string) => path.replace(/:provider\(google\|microsoft\)/, 'google').replace(/:([A-Za-z]+)/g, () => randomUUID());

/** The seven routes that need no session: the whole list, spelled out. Everything else registered must answer an outsider 401. */
const PUBLIC = [
  'GET /health', 'POST /auth/sign-in', 'POST /auth/mfa', 'GET /invites/:token', 'POST /invites/:token/accept',
  'GET /webhooks/whatsapp/:key', 'POST /webhooks/whatsapp/:key',
];
const tally: Record<string, number> = {};
const tick = (k: string, n = 1) => { tally[k] = (tally[k] ?? 0) + n; };

async function rawCall(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
  const r = await fetch(server.base + path, { method, redirect: 'manual', headers, body });
  const t = await r.text();
  let json: any = t; try { json = t ? JSON.parse(t) : null; } catch { /* text */ }
  return { status: r.status, json, text: t };
}

// ── the two WhatsApp lines of each company, as the Admin's connection screen would have saved them ──
interface Line { key: string; secret: string; verify: string; pid: string; purpose: 'customer' | 'staff'; tenant: () => string }
const LINES: Record<string, Line> = {
  aCustomer: { key: 'walk54-a-customer-key-0123456789abcdef', secret: 'walk54-a-customer-secret', verify: 'walk54-a-customer-verify', pid: '5400001', purpose: 'customer', tenant: () => A },
  aStaff: { key: 'walk54-a-staff-key-0123456789abcdefghi', secret: 'walk54-a-staff-secret', verify: 'walk54-a-staff-verify', pid: '5400002', purpose: 'staff', tenant: () => A },
  bCustomer: { key: 'walk54-b-customer-key-0123456789abcdef', secret: 'walk54-b-customer-secret', verify: 'walk54-b-customer-verify', pid: '5400003', purpose: 'customer', tenant: () => B },
  bStaff: { key: 'walk54-b-staff-key-0123456789abcdefghi', secret: 'walk54-b-staff-secret', verify: 'walk54-b-staff-verify', pid: '5400004', purpose: 'staff', tenant: () => B },
};
async function makeLine(l: Line, lastFour: string) {
  const id = randomUUID();
  await q(l.tenant(), `INSERT INTO whatsapp_connection (id, tenant_id, purpose, phone_number_id, last_four, status, enabled, created_by, token_sealed, app_secret_sealed, verify_hash) VALUES ($1, app_current_tenant(), $2, $3, $4, 'connected', true, 'system:test', $5, $6, $7)`,
    [id, l.purpose, l.pid, lastFour, sealWa(`token-${l.pid}`, waBind('whatsapp_connection', 'token', id)), sealWa(l.secret, waBind('whatsapp_connection', 'app_secret', id)), verifyHash(l.verify)]);
  await q(l.tenant(), `INSERT INTO whatsapp_registry (key_hash, tenant_id, connection_id) VALUES ($1, app_current_tenant(), $2)`, [keyHash(l.key), id]);
  if (l.purpose === 'staff') for (const name of Object.keys(STAFF_TEMPLATES)) await q(l.tenant(), `INSERT INTO wa_template (tenant_id, connection_id, name, language, category, status, quality) VALUES (app_current_tenant(), $1, $2, 'en', 'utility', 'approved', 'green')`, [id, name]);
  return id;
}
let ts = Math.floor(Date.now() / 1000) - 600;
function inbound(l: Line, from: string, wamid: string, m: Record<string, unknown>) {
  return { object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '97444440000', phone_number_id: l.pid }, contacts: [{ wa_id: from, profile: { name: 'Walk Phone' } }], messages: [{ from, id: wamid, timestamp: String(++ts), ...m }] } }] }] };
}
const hook = (l: Line, body: unknown, secret: string | null = l.secret, key: string = l.key) => {
  const raw = JSON.stringify(body);
  return rawCall('POST', `/webhooks/whatsapp/${key}`, { 'content-type': 'application/json', ...(secret === null ? {} : { 'x-hub-signature-256': signBody(raw, secret) }) }, raw);
};
const shake = (key: string, q2: Record<string, string>) => rawCall('GET', `/webhooks/whatsapp/${key}?${new URLSearchParams(q2).toString()}`);
let wseq = 0;
const say = (l: Line, from: string, body: string) => hook(l, inbound(l, from, `wamid.walk54.${++wseq}`, { type: 'text', text: { body } }));
const tap = (l: Line, from: string, id: string) => hook(l, inbound(l, from, `wamid.walk54.${++wseq}`, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } }));
const sentTo = (n: string) => meta.sent.filter((s) => s.message.to === n);
const textOf = (m: any) => (m && m.kind !== 'template' ? String(m.text ?? '') : '');

let rseq = 0;
async function freeRfq(tenant: string, by: string) {
  const ref = `RFQ-2026-${8400 + ++rseq}`;
  const id = await ins(tenant, 'rfq', { reference: ref, assignee_id: null, created_by_id: by });
  await ins(tenant, 'rfq_lane', { rfq_id: id, seq: 1, mode: 'FCL', origin_text: 'Shanghai', dest_text: 'Doha' });
  return { id, ref };
}
async function invited(tenant: string, adminWho: Who, email: string, role: 'owner' | 'coordinator' | 'manager' | 'admin', display: string) {
  const r = await call('POST', '/team/invites', adminWho, { email, role });
  if (r.status >= 300) throw new Error(`invite ${email}: ${r.status} ${JSON.stringify(r.json)}`);
  await acceptInvite(appDb(), r.json.token, display, PW);
  return signIn(email);
}

beforeAll(async () => {
  app = await createApp({ db: appDb(), now: () => new Date(), reader, whatsapp: { transport: meta } });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Walk54 A Freight', 'walk54-a.test', ['sara', 'omar'], { owner: 'plain', manager: 'mina' });
  A = a.tenant; [owner, sara, omar] = a.who as [Who, Who, Who]; admin = a.admin; mina = a.manager!;
  const b = await company('Walk54 B Freight', 'walk54-b.test', ['bella']);
  B = b.tenant; [bOwner, bella] = b.who as [Who, Who]; bAdmin = b.admin;
  // the four who will be deactivated: a second of each role, so the first of each stays (one active Owner and one active Admin always remain)
  dora = await invited(A, admin, 'dora@walk54-a.test', 'coordinator', 'Dora Coordinator');
  mo = await invited(A, admin, 'mo@walk54-a.test', 'manager', 'Mo Manager');
  owner2 = await invited(A, admin, 'owner2@walk54-a.test', 'owner', 'Second Owner');
  admin2 = await invited(A, admin, 'admin2@walk54-a.test', 'admin', 'Second Admin');
  await q(A, `UPDATE company_setting SET timezone = 'Asia/Qatar', working_days = '{0,1,2,3,4,5,6}', working_start = '00:00', working_end = '23:59'`);
  await makeLine(LINES.aCustomer!, '0001'); await makeLine(LINES.aStaff!, '0002');
  await makeLine(LINES.bCustomer!, '0003'); await makeLine(LINES.bStaff!, '0004');
}, 180_000);
afterAll(async () => {
  console.log(`ACCESS-WALK-5.4 calls: ${JSON.stringify(tally)}`);
  http?.close(); await closeDbs();
});

describe('1. an outsider (no session) on every route of the running app', () => {
  it('the public routes are exactly the seven named; every other registered route answers 401 to no cookie, a forged cookie and a made-up CSRF token, and changes nothing', async () => {
    const live = registered();
    expect(live.length).toBeGreaterThan(150);
    expect(PUBLIC.filter((k) => !live.includes(k)), 'a named public route is not registered').toEqual([]);
    const before = [await snapshot(A), await snapshot(B)];
    const holes: string[] = [];
    for (const key of live.filter((k) => !PUBLIC.includes(k))) {
      const [method, path] = split(key);
      const url = fill(path);
      const body = method === 'GET' ? undefined : '{}';
      for (const [label, headers] of [
        ['no cookie', { 'content-type': 'application/json' }],
        ['a forged cookie', { 'content-type': 'application/json', cookie: 'spot_session=forged-token-0123456789' }],
        ['a forged cookie and a CSRF token', { 'content-type': 'application/json', cookie: 'spot_session=forged-token-0123456789', 'x-csrf-token': 'made-up' }],
      ] as const) {
        const r = await rawCall(method, url, headers, body);
        tick('outsider');
        if (r.status !== 401) holes.push(`${key} with ${label}: ${r.status}`);
      }
    }
    expect(holes).toEqual([]);
    expect([await snapshot(A), await snapshot(B)]).toEqual(before);
  }, 300_000);

  it('the public routes give an outsider only what they are meant to: health, a sign-in refusal that is the same sentence for every wrong case, no invite for a made-up token, no line for a made-up key', async () => {
    expect((await call('GET', '/health')).status).toBe(200);
    const bad = async (email: string, password: string) => call('POST', '/auth/sign-in', undefined, { email, password });
    const wrongPassword = await bad('sara@walk54-a.test', 'not-the-password-at-all');
    const noAccount = await bad('nobody@walk54-a.test', 'not-the-password-at-all');
    expect([wrongPassword.status, noAccount.status]).toEqual([401, 401]);
    expect(wrongPassword.json).toEqual(noAccount.json);   // an address with no account and a wrong password cannot be told apart
    expect((await call('POST', '/auth/mfa', undefined, { challenge: 'made-up', code: '000000' })).status).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/auth/mfa', undefined, { challenge: 'made-up', code: '000000' })).status).toBeLessThan(500);
    const inv = await call('GET', `/invites/${randomUUID()}`);
    expect([inv.status]).toEqual([404]);
    expect((await call('POST', `/invites/${randomUUID()}/accept`, undefined, { displayName: 'X', password: 'correct-horse-battery-2' })).status).toBe(404);
    expect((await shake(randomUUID(), { 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': 'abc' })).status).toBe(404);
    expect((await rawCall('POST', `/webhooks/whatsapp/${randomUUID()}`, { 'content-type': 'application/json' }, '{}')).status).toBe(404);
    tick('outsider-public', 8);
  });
});

describe('2. a deactivated person, with the cookie they held, on every route', () => {
  it('a coordinator, a Manager, an Owner and an Admin deactivated by the Admin: 401 everywhere afterwards, no new sign-in, nothing changed', async () => {
    const people: Array<[string, Who]> = [['coordinator', dora], ['Manager', mo], ['Owner', owner2], ['Admin', admin2]];
    for (const [, who] of people) expect((await call('GET', '/me', who)).status).toBe(200);   // alive before
    for (const [, who] of people) expect((await call('PATCH', `/team/users/${who.id}`, admin, { status: 'deactivated' })).status).toBe(200);
    const before = [await snapshot(A), await snapshot(B)];
    const holes: string[] = [];
    const live = registered().filter((k) => !PUBLIC.includes(k));
    for (const [role, who] of people) {
      for (const key of live) {
        const [method, path] = split(key);
        const r = await call(method, fill(path), who, method === 'GET' ? undefined : {});
        tick('deactivated');
        if (r.status !== 401) holes.push(`${key} as the deactivated ${role}: ${r.status}`);
      }
    }
    expect(holes).toEqual([]);
    expect([await snapshot(A), await snapshot(B)]).toEqual(before);
    // a new sign-in with the right password is refused with the same sentence as a wrong password
    const wrong = await call('POST', '/auth/sign-in', undefined, { email: 'sara@walk54-a.test', password: 'not-the-password-at-all' });
    for (const email of ['dora@walk54-a.test', 'mo@walk54-a.test', 'owner2@walk54-a.test', 'admin2@walk54-a.test']) {
      const r = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
      expect([r.status, r.json]).toEqual([401, wrong.json]);
    }
  }, 300_000);
});

describe('3. both WhatsApp lines, Meta\'s public routes, two companies', () => {
  it('[handshake] each line answers the challenge only for its own key AND its own verify value; any other pairing is 403, an unknown key 404', async () => {
    for (const [name, l] of Object.entries(LINES)) {
      const ok = await shake(l.key, { 'hub.mode': 'subscribe', 'hub.verify_token': l.verify, 'hub.challenge': 'abc123' });
      expect([name, ok.status, ok.text]).toEqual([name, 200, 'abc123']);
      expect((await shake(l.key, { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'abc123' })).status, `${name}: wrong verify`).toBe(403);
      expect((await shake(l.key, { 'hub.mode': 'unsubscribe', 'hub.verify_token': l.verify, 'hub.challenge': 'abc123' })).status, `${name}: wrong mode`).toBe(403);
      expect((await shake(l.key, { 'hub.verify_token': l.verify, 'hub.challenge': 'abc123' })).status, `${name}: no mode`).toBe(403);
      expect((await shake(l.key, { 'hub.mode': 'subscribe', 'hub.verify_token': l.verify, 'hub.challenge': '<script>' })).status, `${name}: a challenge that is not plain`).toBe(403);
      expect((await shake(l.key, { 'hub.mode': 'subscribe', 'hub.challenge': 'abc123' })).status, `${name}: no verify value`).toBe(403);
      for (const [other, o] of Object.entries(LINES)) if (other !== name) {
        expect((await shake(l.key, { 'hub.mode': 'subscribe', 'hub.verify_token': o.verify, 'hub.challenge': 'abc123' })).status, `${name} key with ${other}'s verify value`).toBe(403);
        tick('handshake');
      }
      tick('handshake', 6);
    }
    expect((await shake('walk54-no-such-key-0123456789abcdefghij', { 'hub.mode': 'subscribe', 'hub.verify_token': LINES.aCustomer!.verify, 'hub.challenge': 'abc123' })).status).toBe(404);
    // a session changes nothing on a public route: the Admin of company A with company B's key is still only a stranger to it
    const withSession = await rawCall('GET', `/webhooks/whatsapp/${LINES.bCustomer!.key}?hub.mode=subscribe&hub.verify_token=${LINES.aCustomer!.verify}&hub.challenge=abc`, { cookie: admin.cookie });
    expect(withSession.status).toBe(403);
  });

  it('[signature] a body is read only with ITS line\'s secret: no signature, a wrong one, another line\'s (the other purpose, the other company) are all 401 and keep nothing; the right one is 200', async () => {
    const wmBefore = [(await q(A, `SELECT count(*)::int AS n FROM wa_message`))[0].n, (await q(B, `SELECT count(*)::int AS n FROM wa_message`))[0].n];
    const evBefore = [(await q(A, `SELECT count(*)::int AS n FROM wa_staff_event`))[0].n, (await q(B, `SELECT count(*)::int AS n FROM wa_staff_event`))[0].n];
    for (const [name, l] of Object.entries(LINES)) {
      const body = inbound(l, '97455540001', `wamid.walk54.sig.${name}`, { type: 'text', text: { body: 'hello' } });
      expect((await hook(l, body, null)).status, `${name}: no signature`).toBe(401);
      expect((await hook(l, body, 'not-the-secret')).status, `${name}: wrong secret`).toBe(401);
      for (const [other, o] of Object.entries(LINES)) if (other !== name) {
        expect((await hook(l, body, o.secret)).status, `${name} key signed with ${other}'s secret`).toBe(401);
        tick('signature');
      }
      expect((await hook(l, body, l.secret, 'walk54-no-such-key-0123456789abcdefghij')).status, `${name}: an unknown key`).toBe(404);
      tick('signature', 4);
    }
    expect([(await q(A, `SELECT count(*)::int AS n FROM wa_message`))[0].n, (await q(B, `SELECT count(*)::int AS n FROM wa_message`))[0].n]).toEqual(wmBefore);
    expect([(await q(A, `SELECT count(*)::int AS n FROM wa_staff_event`))[0].n, (await q(B, `SELECT count(*)::int AS n FROM wa_staff_event`))[0].n]).toEqual(evBefore);
  });

  it('[isolation] a customer who writes to company B\'s line is in company B only: B\'s coordinator sees the chat, nobody of company A does (list and chat, 404), and company A\'s own chat is never B\'s', async () => {
    const aNum = '97455540011', bNum = '97455540012';
    expect((await hook(LINES.aCustomer!, inbound(LINES.aCustomer!, aNum, 'wamid.walk54.iso.a', { type: 'text', text: { body: 'Need a quote for 2 pallets (A)' } }))).status).toBe(200);
    expect((await hook(LINES.bCustomer!, inbound(LINES.bCustomer!, bNum, 'wamid.walk54.iso.b', { type: 'text', text: { body: 'Need a quote for 3 pallets (B)' } }))).status).toBe(200);
    const aParty = (await q(A, `SELECT id FROM wa_party`)).map((r: any) => r.id as string);
    const bParty = (await q(B, `SELECT id FROM wa_party`)).map((r: any) => r.id as string);
    expect(aParty).toHaveLength(1); expect(bParty).toHaveLength(1);
    // the same number on the other company's line is another party, with no tie to the first
    const lists = new Map<string, string>();
    for (const [name, who] of [['sara', sara], ['omar', omar], ['bella', bella]] as const) {
      const r = await call('GET', '/inbox/whatsapp/chats', who);
      expect(r.status, `${name} chats`).toBe(200);
      lists.set(name, JSON.stringify(r.json));
      tick('lines-chats');
    }
    for (const n of ['sara', 'omar']) { expect(lists.get(n)).toContain(aParty[0]); expect(lists.get(n)).not.toContain(bParty[0]); }
    expect(lists.get('bella')).toContain(bParty[0]); expect(lists.get('bella')).not.toContain(aParty[0]);
    // chat, reply and file routes across the companies: 404, nothing written
    const before = [await snapshot(A), await snapshot(B)];
    for (const [who, other, name] of [[sara, bParty[0], 'Sara on B\'s chat'], [omar, bParty[0], 'Omar on B\'s chat'], [bella, aParty[0], 'Bella on A\'s chat'], [bOwner, aParty[0], 'B\'s Owner on A\'s chat'], [bAdmin, aParty[0], 'B\'s Admin on A\'s chat']] as const) {
      for (const [method, path, body] of [['GET', `/inbox/whatsapp/chats/${other}`], ['POST', `/inbox/whatsapp/chats/${other}/reply`, { text: 'x' }], ['POST', `/inbox/whatsapp/parties/${other}/opt-in`, { source: 'in_writing' }], ['POST', `/inbox/whatsapp/parties/${other}/not-for-us`, {}], ['POST', `/inbox/whatsapp/parties/${other}/make-rfq`, {}]] as const) {
        const r = await call(method, path, who, body);
        tick('lines-chats');
        expect(r.status, `${name}: ${method} ${path}`).toBe(404);
      }
    }
    // the roles of company A on its own chat (the generated walk holds the full matrix): a Manager, the Owner and the Admin have none
    for (const [who, name] of [[mina, 'Mina'], [owner, 'the Owner'], [admin, 'the Admin']] as const) {
      expect((await call('GET', `/inbox/whatsapp/chats/${aParty[0]}`, who)).status, `${name} on A's chat`).toBe(404);
      expect((await call('GET', '/inbox/whatsapp/chats', who)).status, `${name} chat list`).toBe(404);
      tick('lines-chats', 2);
    }
    expect((await call('GET', `/inbox/whatsapp/chats/${aParty[0]}`, sara)).status).toBe(200);
    expect([await snapshot(A), await snapshot(B)]).toEqual(before);
  });

  it('[connection screen] the Admin\'s line settings and the staff link-code routes: the matrix across both companies', async () => {
    // the Admin of each company reads its own line only; no one else is let in; the secrets are never shown back
    for (const [who, name, ok] of [[admin, 'A Admin', true], [bAdmin, 'B Admin', true], [owner, 'A Owner', false], [sara, 'Sara', false], [mina, 'Mina', false], [bOwner, 'B Owner', false], [bella, 'Bella', false]] as const) {
      const r = await call('GET', '/settings/whatsapp', who);
      tick('lines-screen');
      expect(r.status, `${name}: GET /settings/whatsapp`).toBe(ok ? 200 : 403);
      if (ok) for (const l of Object.values(LINES)) { expect(JSON.stringify(r.json)).not.toContain(l.secret); expect(JSON.stringify(r.json)).not.toContain(l.verify); expect(JSON.stringify(r.json)).not.toContain(l.key); }
    }
    // the staff link-code: a coordinator and a Manager (switch on); never a plain Owner, never the Admin (404 before any code is made); another company's coordinator links in ITS company
    for (const [who, name, want] of [[sara, 'Sara', 200], [mina, 'Mina', 200], [bella, 'Bella', 200], [owner, 'A Owner', 404], [admin, 'A Admin', 404], [bOwner, 'B Owner (also a coordinator)', 200], [bAdmin, 'B Admin', 404]] as const) {
      const r = await call('POST', '/me/whatsapp/link-code', who);
      tick('lines-screen');
      expect(r.status, `${name}: link-code`).toBe(want);
    }
    const codes = (t: string) => q(t, `SELECT user_id FROM whatsapp_link_code`).then((rs) => rs.map((r: any) => r.user_id as string));
    const aCodes = await codes(A), bCodes = await codes(B);
    expect(aCodes).toContain(sara.id); expect(aCodes).toContain(mina.id); expect(aCodes).not.toContain(owner.id); expect(aCodes).not.toContain(admin.id); expect(aCodes).not.toContain(bella.id);
    expect([...bCodes].sort()).toEqual([bella.id, bOwner.id].sort());   // company B's Owner is also a coordinator (decision 67: aqeel.whatsapp)
    expect(bCodes).not.toContain(bAdmin.id);
    // a Manager of company A while its Managers switch is off: no page
    await q(A, `UPDATE company_setting SET managers_enabled = false`);
    expect((await call('GET', '/me/whatsapp', mina)).status).toBe(404);
    expect((await call('POST', '/me/whatsapp/link-code', mina)).status).toBe(404);
    await q(A, `UPDATE company_setting SET managers_enabled = true`);
    tick('lines-screen', 2);
  });
});

describe('4. the staff line: silence, the press, another company, a Manager, a deactivated person', () => {
  const PH = { sara: '97455550001', mina: '97455550002', bella: '97455550003', stranger: '97455550009', dora: '97455550004' };
  const buttonsOf = (n: string) => { const m: any = sentTo(n).at(-1)?.message; return m?.kind === 'buttons' ? (m.buttons as Array<{ id: string; title: string }>) : []; };
  async function link(l: Line, who: Who, phone: string) {
    const c = await call('POST', '/me/whatsapp/link-code', who);
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const r = await say(l, phone, `link ${c.json.code}`);
    expect(r.status).toBe(200);
    expect(textOf(sentTo(phone)[0]?.message)).toMatch(/^Linked to MARSA Spot as /);
  }
  const assigneeOf = async (t: string, id: string) => (await q(t, `SELECT assignee_id FROM rfq WHERE id = $1`, [id]))[0].assignee_id as string | null;

  it('[silence] a number nobody linked, and company B\'s linked number on company A\'s staff line, get NO reply to a question, a code of the other company, or a button press', async () => {
    await link(LINES.aStaff!, sara, PH.sara);
    await link(LINES.bStaff!, bella, PH.bella);
    const free = await freeRfq(A, sara.id);
    planned = plan('propose_claim', { ref: free.ref });
    await say(LINES.aStaff!, PH.sara, `claim ${free.ref}`);
    const [confirm] = buttonsOf(PH.sara);
    expect(confirm?.id).toMatch(/^press:[0-9a-f-]{36}:confirm$/);
    const meBefore = meta.sent.length;
    // a stranger asks, tries a code, presses Sara's button
    await say(LINES.aStaff!, PH.stranger, 'what needs me today?');
    await say(LINES.aStaff!, PH.stranger, 'link ABCD-EFGH');
    await tap(LINES.aStaff!, PH.stranger, confirm!.id);
    // Bella's number, linked on company B's staff line, is a stranger on company A's, and the other way round
    await say(LINES.aStaff!, PH.bella, 'what needs me today?');
    await tap(LINES.aStaff!, PH.bella, confirm!.id);
    expect(meta.sent.length, 'nothing sent to a number that is not linked on THIS line').toBe(meBefore);
    // Sara's number on B's staff line: also silence, and Bella's own number still works there
    await say(LINES.bStaff!, PH.sara, 'what needs me today?');
    await tap(LINES.bStaff!, PH.sara, confirm!.id);
    expect(meta.sent.length).toBe(meBefore);
    expect(await assigneeOf(A, free.id)).toBeNull();
    tick('staff-press', 8);
    // Bella presses Sara's button on company B's own line, the button of another company's card: it is not hers to find
    await tap(LINES.bStaff!, PH.bella, confirm!.id);
    expect(await assigneeOf(A, free.id)).toBeNull();
    const toBella = sentTo(PH.bella).slice(1).map((s) => textOf(s.message)).join(' ');
    expect(toBella).not.toContain(free.ref);
    tick('staff-press');
    // the button still works for Sara herself, once (so the refusals above mean something)
    await tap(LINES.aStaff!, PH.sara, confirm!.id);
    expect(await assigneeOf(A, free.id)).toBe(sara.id);
  });

  it('[manager] a Manager\'s number on a coordinator\'s button: nothing; a Manager cannot be made to claim an RFQ by any button', async () => {
    await link(LINES.aStaff!, mina, PH.mina);
    const free = await freeRfq(A, sara.id);
    planned = plan('propose_claim', { ref: free.ref });
    await say(LINES.aStaff!, PH.sara, `claim ${free.ref}`);
    const [confirm] = buttonsOf(PH.sara);
    const before = sentTo(PH.mina).length;
    await tap(LINES.aStaff!, PH.mina, confirm!.id);
    expect(sentTo(PH.mina).length, 'Mina is told nothing of Sara\'s card').toBe(before);
    expect(await assigneeOf(A, free.id)).toBeNull();
    // Mina asks for the same act herself: the planner proposes it, the claim route refuses the Manager (no RFQ work), nothing is assigned to her
    planned = plan('propose_claim', { ref: free.ref });
    await say(LINES.aStaff!, PH.mina, `claim ${free.ref}`);
    const mine = buttonsOf(PH.mina)[0];
    if (mine) await tap(LINES.aStaff!, PH.mina, mine.id);
    expect(await assigneeOf(A, free.id)).toBeNull();
    tick('staff-press', 3);
  });

  it('[deactivated] a person deactivated after linking: the link is erased at once; their number is a stranger and a button they held does nothing', async () => {
    const dora2 = await invited(A, admin, 'dora2@walk54-a.test', 'coordinator', 'Dora Two');
    await link(LINES.aStaff!, dora2, PH.dora);
    const free = await freeRfq(A, sara.id);
    planned = plan('propose_claim', { ref: free.ref });
    await say(LINES.aStaff!, PH.dora, `claim ${free.ref}`);
    const [confirm] = buttonsOf(PH.dora);
    expect(confirm?.id).toBeTruthy();
    expect((await call('PATCH', `/team/users/${dora2.id}`, admin, { status: 'deactivated' })).status).toBe(200);
    expect((await q(A, `SELECT count(*)::int AS n FROM whatsapp_identity WHERE user_id = $1`, [dora2.id]))[0].n).toBe(0);
    const before = meta.sent.length;
    await tap(LINES.aStaff!, PH.dora, confirm!.id);
    await say(LINES.aStaff!, PH.dora, 'what needs me today?');
    expect(meta.sent.length).toBe(before);
    expect(await assigneeOf(A, free.id)).toBeNull();
    tick('staff-press', 3);
  });
});

describe('5. two-step sign-in where it is required (Owner and Admin), for both companies', () => {
  let saved: string | undefined;
  beforeAll(() => { saved = process.env.SPOT_TEST_SKIP_STAFF_MFA; delete process.env.SPOT_TEST_SKIP_STAFF_MFA; });
  afterAll(() => { if (saved !== undefined) process.env.SPOT_TEST_SKIP_STAFF_MFA = saved; });
  const MFA_SETUP_ROUTES = /^\/(me(\/.*)?|auth\/sign-out)$/;

  it('an Owner and an Admin with no second factor reach ONLY their own account: every other registered route is 403 mfa_setup_required, in both companies', async () => {
    const live = registered().filter((k) => !PUBLIC.includes(k));
    const holes: string[] = [];
    const before = [await snapshot(A), await snapshot(B)];
    for (const [who, name] of [[owner, 'A Owner'], [admin, 'A Admin'], [bOwner, 'B Owner'], [bAdmin, 'B Admin']] as const) {
      for (const key of live) {
        const [method, path] = split(key);
        if (MFA_SETUP_ROUTES.test(path.replace(/:([A-Za-z]+)/g, 'x'))) continue;   // the account's own routes: below
        const r = await call(method, fill(path), who, method === 'GET' ? undefined : {});
        tick('mfa');
        if (r.status !== 403 || r.json?.error?.code !== 'mfa_setup_required') holes.push(`${key} as ${name}: ${r.status} ${r.json?.error?.code ?? ''}`);
      }
    }
    expect(holes).toEqual([]);
    expect([await snapshot(A), await snapshot(B)]).toEqual(before);
  }, 300_000);

  it('their own account stays open (it tells them to set it up; the staff line page does not exist for them), and a coordinator and a Manager are never stopped', async () => {
    for (const who of [owner, admin, bOwner, bAdmin]) {
      const me = await call('GET', '/me', who);
      expect(me.status).toBe(200);
      expect(me.json.user.mfaSetupRequired).toBe(true);
      // reached the handler (not the MFA stop): no staff page for a plain Owner or the Admin; company B's Owner is also a coordinator and has one
      const want = who === bOwner ? 200 : 404;
      expect((await call('GET', '/me/whatsapp', who)).status).toBe(want);
      expect((await call('POST', '/me/whatsapp/link-code', who)).status).toBe(want);
      tick('mfa', 3);
    }
    for (const who of [sara, omar, mina, bella]) {
      expect((await call('GET', '/me', who)).json.user.mfaSetupRequired).toBe(false);
      for (const path of ['/alerts/count', '/settings', '/me/whatsapp']) {
        const r = await call('GET', path, who);
        expect(r.json?.error?.code, `${path}`).not.toBe('mfa_setup_required');
        tick('mfa');
      }
    }
    expect((await call('GET', '/rfqs', sara)).status).toBe(200);
    expect((await call('GET', '/inbox/whatsapp/chats', sara)).status).toBe(200);
  });
});
