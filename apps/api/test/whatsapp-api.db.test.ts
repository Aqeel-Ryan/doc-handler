// The WhatsApp CUSTOMER LINE end to end through the API (round 4.3; decisions 5, 12, 13, 28, 32, 33, 40, 67 to 69): the signed webhook, the sealed text, the sorter (the model reads only RFQ chats), who
// sees which chat, the reply box's 24-hour window, the opt-in and STOP, the quotation through THE ONE Send route, a tapped Accept as ask-once choice 3, and the purge. Meta is an in-test fake; no network.
const had = { send: process.env.E2E_FAKE_SEND, signoff: process.env.E2E_FAKE_SIGNOFF_PASSED };
process.env.E2E_FAKE_SEND = '1';   // the quotation PDF is kept in memory (no S3)
process.env.E2E_FAKE_SIGNOFF_PASSED = '1';   // round 5.0: the sign-off gate stands passed for these tests ([wa:signoff-gate] closes it on purpose)
process.env.WA_TOKEN_KEY = Buffer.alloc(32, 21).toString('base64');
process.env.WA_PHONE_KEY = Buffer.alloc(32, 22).toString('base64');
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { fileKeyIdOf, sealedObjectStore, type JsonReader, type JsonTask } from '@spot/kernel';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { fetchPendingMedia, keyHash, MemoryMediaSource, MemoryWaTransport, numberHmac, openWa, processPending, purgeWhatsApp, rfqFromChat, sealWa, signBody, verifyHash, waBind, type AnswerHook } from '@spot/intake/whatsapp';
import { handleWhatsAppAnswer } from '@spot/answers/service';
import { afterSalesTenant, cancelRfq, pauseRfq, recordOutcome, resumeRfq } from '@spot/outcome/service';
import { buildDictionary, createGateway, fixedDictionary, setUsageSink, type MessagesCreate } from '@spot/llm';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', tenant = '', lineId = '';
const KEY = 'wa-test-key-0123456789abcdefABCDEF';
// round 4.5: the line's app secret and token are the Admin's, sealed on the line (no server setting stands in for them)
const SECRET = 'wa-app-secret-for-tests', TOKEN = 'wa-token-for-tests';
const PID = '1234567';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who;
const PW = 'correct-horse-battery';
const meta = new MemoryWaTransport();
const rawFiles = new MemoryObjectStore();
const files = sealedObjectStore(rawFiles);   // round 5.2: the store the API and the worker are given seals every file
const visionAsked: JsonTask[] = [];
const visionReader: JsonReader = { id: 'capture-vision', readJson: async (t) => { visionAsked.push(t); return null; } };
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, p: string, who?: Who, body?: unknown, raw?: { text: string; headers: Record<string, string> }) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}), ...(raw?.headers ?? {}) }, body: raw ? raw.text : body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t };
}
async function signIn(email: string): Promise<Who> {
  const r = await fetch(`${base}/auth/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(r.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);

// ── Meta's webhook, as Meta sends it (hand-written payloads; signed with the app secret) ──
let ts = Math.floor(Date.now() / 1000) - 600;   // Meta's clock: ten minutes ago
const NUM = { ordinary: '97455500001', unsure: '97455500002', clear: '97455500003', known: '97455500004', stranger: '97455500009' };
function inbound(from: string, wamid: string, m: Record<string, unknown>, profile = 'Profile Person') {
  return { object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '97444440000', phone_number_id: PID }, contacts: [{ wa_id: from, profile: { name: profile } }], messages: [{ from, id: wamid, timestamp: String(ts++), ...m }] } }] }] };
}
const text = (from: string, wamid: string, body: string, profile?: string) => inbound(from, wamid, { type: 'text', text: { body } }, profile);
const tap = (from: string, wamid: string, buttonId: string, context: string) => inbound(from, wamid, { type: 'interactive', context: { from: '97444440000', id: context }, interactive: { type: 'button_reply', button_reply: { id: buttonId, title: 'Accept' } } });
function post(body: unknown, o: { secret?: string | null; key?: string } = {}) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = o.secret === null ? {} : { 'x-hub-signature-256': signBody(raw, o.secret ?? SECRET) };
  return call('POST', `/webhooks/whatsapp/${o.key ?? KEY}`, undefined, undefined, { text: raw, headers });
}

// ── the worker's pass, with a reader that records what the model would be asked (it answers nothing: the rules read) ──
const asked: JsonTask[] = [];
const reader: JsonReader = { id: 'capture', readJson: async (t) => { asked.push(t); return null; } };
const ports = {
  recordOutcome: (tx: Tx, actor: string, rfqId: string, input: any) => (input.outcome === 'won' ? recordOutcome(tx, actor, rfqId, { outcome: 'won', how: input.how, quoteId: input.quoteId }) : cancelRfq(tx, actor, rfqId, { reasonCode: 'customer_cancelled' })),
  pauseRfq: (tx: Tx, actor: string, rfqId: string, o: any) => pauseRfq(tx, actor, rfqId, o), resumeRfq: (tx: Tx, actor: string, rfqId: string) => resumeRfq(tx, actor, rfqId),
};
const onAnswer: AnswerHook = (tx, a) => handleWhatsAppAnswer(tx, a, { reader, ports, now: new Date() });
const work = () => sql((tx) => processPending(tx, { reader, now: new Date(), force: true, onAnswer }));
const party = (n: string) => sql(async (tx) => (await tx.query(`SELECT p.* FROM wa_party p WHERE p.number_hmac = $1`, [numberHmac(n)])).rows[0]);

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), reader: visionReader, files: { store: files, scanner: { scan: async () => ({ clean: true }) } as never }, whatsapp: { transport: meta } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Gulf WhatsApp Freight', country: 'QA', ownerEmail: 'owner@wa.test', alsoCoordinator: false });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@wa.test');
  admin = await signIn(c.adminEmail);
  expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).status).toBe(200);
  for (const [email, name, role] of [['sara@wa.test', 'Sara Coordinator', 'coordinator'], ['omar@wa.test', 'Omar Coordinator', 'coordinator'], ['mina@wa.test', 'Mina Manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
  }
  [sara, omar, mina] = [await signIn('sara@wa.test'), await signIn('omar@wa.test'), await signIn('mina@wa.test')];
  await sql(async (tx) => {
    await tx.query(`UPDATE company_setting SET managers_enabled = true, whatsapp_quiet_minutes = 0`);
    await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [sara.id, mina.id]);
    lineId = randomUUID();
    await tx.query(`INSERT INTO whatsapp_connection (id, tenant_id, purpose, phone_number_id, last_four, status, enabled, created_by, token_sealed, app_secret_sealed, verify_hash) VALUES ($1, app_current_tenant(), 'customer', $2, '0000', 'connected', true, 'system:test', $3, $4, $5)`,
      [lineId, PID, sealWa(TOKEN, waBind('whatsapp_connection', 'token', lineId)), sealWa(SECRET, waBind('whatsapp_connection', 'app_secret', lineId)), verifyHash('verify-for-tests')]);
    await tx.query(`INSERT INTO whatsapp_registry (key_hash, tenant_id, connection_id) VALUES ($1, app_current_tenant(), $2)`, [keyHash(KEY), lineId]);
  });
});
afterAll(async () => {
  if (had.send === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = had.send;
  if (had.signoff === undefined) delete process.env.E2E_FAKE_SIGNOFF_PASSED; else process.env.E2E_FAKE_SIGNOFF_PASSED = had.signoff;
  server?.close();
  setPdfRendererForTests(null);
  // the test places go again (the other files of the run share the database): the lanes that name them first
  await sql(async (tx) => { await tx.query(`UPDATE rfq_lane SET origin_locode = NULL, dest_locode = NULL`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);   // (the company's starter aliases name Hamad)
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('the signed webhook (X-Hub-Signature-256 against the app secret; 200 only after the save; idempotent by message id)', () => {
  it('[wa:signature] a missing or wrong signature is 401 and nothing is kept; a good one is kept once, a second delivery changes nothing; an unknown key is 404', async () => {
    const body = text(NUM.ordinary, 'wamid.sig1', 'Hello, are you open on Friday?');
    expect((await post(body, { secret: null })).status).toBe(401);
    expect((await post(body, { secret: 'not-the-secret' })).status).toBe(401);
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE wamid = 'wamid.sig1'`)).rows[0].n)).toBe(0);
    const ok = await post(body);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json).toMatchObject({ ok: true, kept: 1 });
    const again = await post(body);
    expect(again.json).toMatchObject({ kept: 0, duplicates: 1 });
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE wamid = 'wamid.sig1'`)).rows[0].n)).toBe(1);
    expect((await post(body, { key: 'no-such-key-0123456789abcdefABCDEF' })).status).toBe(404);
  });
  it('[wa:sealed] the text, the number and the profile name are stored sealed and bound to their row; the lookup is a keyed hash, not the number', async () => {
    const rows = await sql(async (tx) => (await tx.query(`SELECT m.id, m.body_sealed, p.id AS pid, p.number_sealed, p.number_hmac, p.profile_name_sealed FROM wa_message m JOIN wa_party p ON p.id = m.party_id WHERE m.wamid = 'wamid.sig1'`)).rows[0]);
    for (const v of [rows.body_sealed, rows.number_sealed, rows.profile_name_sealed]) { expect(v).toMatch(/^v3\./); expect(v).not.toMatch(/Friday|97455500001|Profile Person/); }
    expect(rows.number_hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.number_hmac).not.toContain('97455500001');
    expect(openWa(rows.body_sealed, waBind('wa_message', 'body', rows.id))).toBe('Hello, are you open on Friday?');
    expect(openWa(rows.number_sealed, waBind('wa_party', 'number', rows.pid))).toBe(NUM.ordinary);
    expect(openWa(rows.body_sealed, waBind('wa_message', 'body', rows.pid))).toBeNull();   // copied into another row it does not open
    expect(sealWa('x', 'a')).not.toBe(sealWa('x', 'a'));
  });
  it('[wa:no-auto-reply] the webhook never writes an outgoing message and never sends: statuses, STOP, edits and deletions included', async () => {
    const before = meta.sent.length;
    await post({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PID }, statuses: [{ id: 'wamid.unknown', status: 'read', timestamp: String(ts++) }] } }] }] });
    await post(text(NUM.stranger, 'wamid.stop1', 'STOP'));
    await post(inbound(NUM.ordinary, 'wamid.rev1', { type: 'revoke', revoke: { original_message_id: 'wamid.sig1' } }));
    expect(meta.sent.length).toBe(before);
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE direction = 'out'`)).rows[0].n)).toBe(0);
    // a STOP is applied at once, on the number; nothing is sent back
    expect((await party(NUM.stranger)).stopped_at).not.toBeNull();
    // the customer deleted the message: its text is gone
    expect(await sql(async (tx) => (await tx.query(`SELECT body_sealed, revoked_at FROM wa_message WHERE wamid = 'wamid.sig1'`)).rows[0])).toMatchObject({ body_sealed: null });
  });
  it('a line switched off keeps nothing (it ships off; the Admin turns it on)', async () => {
    expect((await call('PATCH', '/settings/whatsapp', admin, { enabled: false })).status).toBe(200);
    expect((await post(text(NUM.ordinary, 'wamid.off1', 'anyone there?'))).json).toMatchObject({ ok: true, kept: 0 });
    // Meta's word on the line's templates (no customer text) is applied even while the line is off (W3 review 4.3)
    await post({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'message_template_status_update', value: { event: 'PAUSED', message_template_name: 'spot_quotation_follow_up', message_template_language: 'en' } }] }] });
    expect(await sql(async (tx) => (await tx.query(`SELECT status, held, held_reason FROM wa_template WHERE name = 'spot_quotation_follow_up'`)).rows[0])).toEqual({ status: 'paused', held: true, held_reason: 'paused' });
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE wamid = 'wamid.off1'`)).rows[0].n)).toBe(0);
    expect((await call('PATCH', '/settings/whatsapp', sara, { enabled: true })).status).toBe(403);   // only the Admin
    expect((await call('PATCH', '/settings/whatsapp', admin, { enabled: true })).status).toBe(200);
    expect((await call('PATCH', '/settings/whatsapp', admin, { retentionDays: 5 })).status).toBe(400);   // decision 33: 7 to 90
    expect((await call('PATCH', '/settings/whatsapp', admin, { retentionDays: 91 })).status).toBe(400);
  });
});

describe('the sorter: by rules; the model reads ONLY chats the rules settle as RFQ chats; a Possible RFQ only when unsure (decisions 32, 40, 13)', () => {
  it('[wa:model-only-rfq] an ordinary chat and an unsure one are never read by the model; a clear enquiry becomes an RFQ (source whatsapp) and only its words are read: never the number or the profile name', async () => {
    await post(text(NUM.ordinary, 'wamid.o2', 'Thanks for yesterday, see you at the office'));
    await post(text(NUM.unsure, 'wamid.u1', 'Hi, I need a quote for my cargo please'));
    await post(text(NUM.clear, 'wamid.c1', 'Please quote 2 x 40HC from Shanghai to Hamad, ready 20 December', 'Zubair Profilename'));
    asked.length = 0;
    await work();
    const sorted = await sql(async (tx) => (await tx.query(`SELECT wamid, sorted, rfq_id FROM wa_message WHERE wamid IN ('wamid.o2', 'wamid.u1', 'wamid.c1') ORDER BY wamid`)).rows);
    expect(Object.fromEntries(sorted.map((r) => [r.wamid, r.sorted]))).toEqual({ 'wamid.o2': 'ordinary', 'wamid.u1': 'possible', 'wamid.c1': 'rfq' });
    const rfq = await sql(async (tx) => (await tx.query(`SELECT source, wa_party_id, assignee_id FROM rfq WHERE id = $1`, [sorted.find((r) => r.wamid === 'wamid.c1')!.rfq_id])).rows[0]);
    expect(rfq.source).toBe('whatsapp');
    expect(rfq.wa_party_id).not.toBeNull();
    // the model was asked about the RFQ chat only, and given the customer's words only
    expect(asked.map((t) => t.name)).toEqual(['enquiry']);
    expect(asked[0]!.text).toContain('Shanghai');
    for (const never of [NUM.clear, 'Zubair', 'Profilename', 'wamid', NUM.unsure, 'my cargo please', 'office']) expect(asked[0]!.text, never).not.toContain(never);
  });
  it('[wa:rfq-chat-confirm] round 5.4 (P2): on a chat whose every message joined an RFQ, "Confirm" the contact and "Record" the opt-in work when the press names the RFQ (they said "That could not be found." before); without it the chat is still 404, and a person who may not edit that RFQ is refused', async () => {
    const p = await party(NUM.clear);
    const rfqId = (await sql(async (tx) => (await tx.query(`SELECT rfq_id FROM wa_message WHERE wamid = 'wamid.c1'`)).rows[0].rfq_id)) as string;
    const contactId = await sql(async (tx) => {
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, created_by, name_confirmed) VALUES (app_current_tenant(), 'Al Noor Test', 'al noor test', 'user:x', true) RETURNING id`)).rows[0].id;
      return (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, phone) VALUES (app_current_tenant(), $1, 'Rana', '+974 5550 0003') RETURNING id`, [cust])).rows[0].id as string;
    });
    const chat = await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=${rfqId}`, sara);
    expect(chat.status, chat.text).toBe(200);
    expect(chat.json.contactSuggestions.map((x: { id: string }) => x.id)).toEqual([contactId]);
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/contact`, sara, { contactId })).status).toBe(404);   // no RFQ named: this number has no ordinary chat
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/opt-in`, sara, { source: 'in_writing' })).status).toBe(404);
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/contact`, mina, { contactId, rfq: rfqId })).status).toBe(404);   // a Manager works no chat
    const ok = await call('POST', `/inbox/whatsapp/parties/${p.id}/contact`, sara, { contactId, rfq: rfqId });
    expect(ok.status, ok.text).toBe(200);
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/opt-in`, sara, { source: 'in_writing', rfq: rfqId })).status).toBe(200);
    const after = await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=${rfqId}`, sara);
    expect(after.json.party.contact?.id).toBe(contactId);
    expect(after.json.optInStands).toBe(true);
  });
  it('[wa:make-rfq-possible] "Make an RFQ from it" works only on a Possible RFQ chat (the click rule, decision 40)', async () => {
    const plain = (await party(NUM.ordinary)).id as string;
    const r = await call('POST', `/inbox/whatsapp/parties/${plain}/make-rfq`, sara);
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('not_possible');
  });
  it('[wa:shield] through the gateway the chat\'s names are replaced before the model and put back after (decision 28); the number and the profile name are never in the request', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-shield-'));
    const calls: Array<Record<string, unknown>> = [];
    const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: JSON.stringify({ is_enquiry: true }) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }; } } } };
    const dict = buildDictionary({ customers: [{ id: 'c1', name: 'Noorstar Trading' }], partners: [], persons: [{ id: 'p1', name: 'Hamdan Qasimi', kind: 'CUSTOMER' }], ownDomains: [], emails: [] });
    const gw = createGateway({ mode: 'live', dir, client, env: {} as never, dictionary: fixedDictionary(dict) });
    setUsageSink(() => {});
    try {
      const pid = (await party(NUM.clear)).id as string;
      await sql((tx) => rfqFromChat(tx, { partyId: pid, text: 'Hamdan Qasimi from Noorstar Trading: please quote 1 x 20GP from Shanghai to Hamad', reader: gw, now: new Date(), contact: null, by: null }));
      expect(calls.length).toBeGreaterThan(0);
      const sent = JSON.stringify(calls).toLowerCase();
      for (const n of ['hamdan', 'qasimi', 'noorstar', NUM.clear, 'zubair']) expect(sent, n).not.toContain(n);
      expect(sent).toContain('shanghai');
    } finally { setUsageSink(null); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('who sees which chat (decision 12 for RFQ chats; ordinary chats for people who work RFQs; a Manager, the Owner and the Admin none)', () => {
  it('[wa:visibility] coordinator, another coordinator, Manager, Owner, Admin', async () => {
    const rows = async (who: Who) => { const r = await call('GET', '/inbox/whatsapp/chats', who); return r.status === 200 ? (r.json.items as Array<{ rfq: { id: string } | null; possible: boolean }>) : r.status; };
    const s = await rows(sara) as any[], o = await rows(omar) as any[];
    expect(s.some((x) => x.rfq)).toBe(true);   // the unassigned RFQ chat
    expect(s.some((x) => !x.rfq)).toBe(true);  // ordinary chats
    expect(s.some((x) => x.possible)).toBe(true);   // the unsure one carries the Possible RFQ mark
    expect(o.length).toBe(s.length);
    expect(await rows(mina)).toBe(404);   // a Manager reads no mail, so no chat (W3 review 4.3)
    expect(await rows(owner)).toBe(404);
    expect(await rows(admin)).toBe(404);
    // Sara answers on the RFQ chat: it is hers now (decision 44d); Omar no longer sees it; Mina (her manager) still sees no chat
    const chat = s.find((x) => x.rfq)!;
    const r = await call('POST', `/inbox/whatsapp/chats/${chat.partyId}/reply`, sara, { text: 'Thank you, we are on it.', rfq: chat.rfq.id });
    expect(r.status, r.text).toBe(200);
    expect(await sql(async (tx) => (await tx.query(`SELECT assignee_id FROM rfq WHERE id = $1`, [chat.rfq.id])).rows[0].assignee_id)).toBe(sara.id);
    expect((await rows(omar) as any[]).some((x) => x.rfq?.id === chat.rfq.id)).toBe(false);
    expect(await rows(mina)).toBe(404);
    expect((await call('GET', `/inbox/whatsapp/chats/${chat.partyId}?rfq=${chat.rfq.id}`, omar)).status).toBe(404);
    expect((await call('GET', `/inbox/whatsapp/chats/${chat.partyId}?rfq=${chat.rfq.id}`, mina)).status).toBe(404);
    // a party id alone does not open the ordinary part of an RFQ customer's chat: this number has no ordinary message
    expect((await call('GET', `/inbox/whatsapp/chats/${chat.partyId}?rfq=none`, omar)).status).toBe(404);
    expect((await call('POST', `/inbox/whatsapp/chats/${chat.partyId}/reply`, mina, { text: 'hi', rfq: chat.rfq.id })).status).toBe(404);
  });
});

describe('the reply box: a person writes every reply; free text only inside the 24-hour window; never as an answer to a STOP', () => {
  it('[wa:window] inside the window the words go and are recorded with who pressed Send; outside it free text is refused; after STOP it is refused', async () => {
    const p = await party(NUM.ordinary);
    const view = await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=none`, sara);
    expect(view.json.window.open).toBe(true);
    expect(view.json.reply.allowed).toBe(true);
    const n = meta.sent.length;
    expect((await call('POST', `/inbox/whatsapp/chats/${p.id}/reply`, sara, { text: 'Yes, open until 1 pm.' })).status).toBe(200);
    expect(meta.sent.length).toBe(n + 1);
    expect(meta.sent.at(-1)!.message).toEqual({ kind: 'text', to: NUM.ordinary, text: 'Yes, open until 1 pm.' });
    const out = await sql(async (tx) => (await tx.query(`SELECT sent_by, direction, body_sealed, content_hash FROM wa_message WHERE party_id = $1 AND direction = 'out'`, [p.id])).rows);
    expect(out).toHaveLength(1);
    expect(out[0].sent_by).toBe(sara.id);
    expect(out[0].body_sealed).not.toContain('1 pm');
    await sql((tx) => tx.query(`UPDATE wa_party SET last_inbound_at = now() - interval '25 hours' WHERE id = $1`, [p.id]));
    const closed = await call('POST', `/inbox/whatsapp/chats/${p.id}/reply`, sara, { text: 'Hello again' });
    expect(closed.status).toBe(409);
    expect(closed.json.error.code).toBe('whatsapp_window_closed');
    const stopped = await party(NUM.stranger);
    const s = await call('POST', `/inbox/whatsapp/chats/${stopped.id}/reply`, sara, { text: 'Sorry to see you go' });
    expect(s.json.error.code).toBe('whatsapp_stopped');
    expect(meta.sent.length).toBe(n + 1);
  });
});

describe('the quotation on WhatsApp through THE ONE Send route (decisions 5, 68, 69)', () => {
  let rfqId = '', mid = '', hash = '', quoteId = '';
  const knownParty = () => party(NUM.known);
  it('a known contact\'s enquiry becomes an RFQ held by its account owner; the quotation starts on WhatsApp and shows exactly what goes: the sentence, the PDF and the two buttons', async () => {
    const { contactId } = await sql(async (tx) => {
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, created_by, name_confirmed, account_owner_id) VALUES (app_current_tenant(), 'Dunefield Imports', 'dunefield imports', 'user:x', true, $1) RETURNING id`, [omar.id])).rows[0].id;
      return { contactId: (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, phone) VALUES (app_current_tenant(), $1, 'Rana Dunefield', '+974 5550 0004') RETURNING id`, [cust])).rows[0].id as string };
    });
    await post(text(NUM.known, 'wamid.k0', 'Good morning'));
    await work();
    const p = await knownParty();
    expect((await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=none`, omar)).json.contactSuggestions.map((x: { id: string }) => x.id)).toEqual([contactId]);
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/contact`, omar, { contactId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);   // an unknown (or another company's) contact
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/contact`, omar, { contactId })).status).toBe(200);
    await post(text(NUM.known, 'wamid.k1', 'Need a price for 1 x 40HC Shanghai to Hamad please'));
    await work();
    rfqId = (await sql(async (tx) => (await tx.query(`SELECT rfq_id FROM wa_message WHERE wamid = 'wamid.k1'`)).rows[0].rfq_id)) as string;
    expect(rfqId).toBeTruthy();
    expect(await sql(async (tx) => (await tx.query(`SELECT assignee_id, customer_id IS NOT NULL AS has_customer FROM rfq WHERE id = $1`, [rfqId])).rows[0])).toEqual({ assignee_id: omar.id, has_customer: true });
    // a greeting from the number of an open RFQ is an ordinary chat: it does not join the RFQ and the model does not read it (W3 review 4.3)
    const n0 = asked.length;
    await post(text(NUM.known, 'wamid.k2', 'Happy Eid to you and your team!'));
    await work();
    expect(await sql(async (tx) => (await tx.query(`SELECT sorted, rfq_id FROM wa_message WHERE wamid = 'wamid.k2'`)).rows[0])).toEqual({ sorted: 'ordinary', rfq_id: null });
    expect(asked.length).toBe(n0);
    await sql(async (tx) => {
      const o = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['P'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [rfqId])).rows[0].id;
      await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfqId, o]);
    });
    const made = await call('POST', `/rfqs/${rfqId}/quotation`, omar, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false });
    expect(made.status, made.text).toBe(200);
    mid = made.json.messageId; quoteId = made.json.quotation.id;
    const d = made.json.draft;
    expect(d.channel).toBe('whatsapp');
    expect(d.whatsapp).toMatchObject({ chosen: true, body: `Quotation ${(await sql(async (tx) => (await tx.query(`SELECT reference FROM rfq WHERE id = $1`, [rfqId])).rows[0].reference))} from Gulf WhatsApp Freight is attached.`, buttons: ['Accept', 'Ask a question'], as: 'free' });
    expect(d.attachment.filename).toMatch(/\.pdf$/);
    hash = d.hash;
  });
  it('[wa:one-send-route] the Send route checks the hash, who may send and the window; it sends the same PDF with the two buttons, and records the quotation sent once', async () => {
    expect((await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, omar, { content_hash: 'f'.repeat(64) })).json.error.code).toBe('changed_read_again');
    expect((await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, sara, { content_hash: hash })).status).toBe(404);   // not hers (decision 12)
    expect((await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, mina, { content_hash: hash })).status).toBe(404);   // not one of her coordinators' RFQs (and a Manager never sends)
    // K6: the quotation never goes without its PDF
    const pdfKey = await sql(async (tx) => (await tx.query(`SELECT pdf_key FROM customer_quote WHERE id = $1`, [quoteId])).rows[0].pdf_key as string);
    await sql((tx) => tx.query(`UPDATE customer_quote SET pdf_key = NULL WHERE id = $1`, [quoteId]));
    expect((await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, omar, { content_hash: hash })).json.error.code).toBe('no_pdf');
    await sql((tx) => tx.query(`UPDATE customer_quote SET pdf_key = $2 WHERE id = $1`, [quoteId, pdfKey]));
    const n = meta.sent.length;
    // the hash covers WHO it goes to: the same words to another number are not what the person read (W3 review 4.3)
    const own = await sql(async (tx) => (await tx.query(`SELECT wa_party_id FROM rfq WHERE id = $1`, [rfqId])).rows[0].wa_party_id as string);
    const other = (await party(NUM.ordinary)).id as string;
    await sql((tx) => tx.query(`UPDATE rfq SET wa_party_id = $2 WHERE id = $1`, [rfqId, other]));
    expect((await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, omar, { content_hash: hash })).json.error.code).toBe('changed_read_again');
    await sql((tx) => tx.query(`UPDATE rfq SET wa_party_id = $2 WHERE id = $1`, [rfqId, own]));
    const r = await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, omar, { content_hash: hash });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ status: 'sent', channel: 'whatsapp', as: 'free' });
    expect(meta.sent.length).toBe(n + 1);
    const m = meta.sent.at(-1)!.message;
    expect(m.kind).toBe('buttons');
    if (m.kind !== 'buttons') throw new Error('not buttons');
    expect(m.to).toBe(NUM.known);
    expect(m.document?.filename).toMatch(/\.pdf$/);
    expect(new TextDecoder().decode(m.document!.bytes)).toBe('%PDF-1.4 fake quotation');
    expect(m.buttons.map((b) => b.title)).toEqual(['Accept', 'Ask a question']);
    expect(m.buttons[0]!.id).toBe(`quote:${quoteId}:1:${hash.slice(0, 12)}:accept`);
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [quoteId])).rows[0].status)).toBe('sent');
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE rfq_message_id = $1 AND direction = 'out' AND sent_by = $2`, [mid, omar.id])).rows[0].n)).toBe(1);
    expect((await call('POST', `/rfqs/${rfqId}/messages/${mid}/send`, omar, { content_hash: hash })).json.error.code).toBe('already_sent');
  });
  it('[wa:follow-up-choice-11] decision 69: the WhatsApp follow-up is prepared ONLY for a person who switched it on (choice 11, off by default), as a draft a person sends', async () => {
    const later = new Date('2099-01-05T07:00:00Z');   // a Monday, 10:00 in Doha: a working moment long after the wait
    const drafts = () => sql(async (tx) => (await tx.query(`SELECT channel, wa_template, wa_body, status FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_reminder'`, [rfqId])).rows);
    await sql((tx) => afterSalesTenant(tx, later));
    expect(await drafts()).toEqual([]);   // off by default: nothing is prepared
    await sql((tx) => tx.query(`INSERT INTO user_choice (tenant_id, user_id, key, value) VALUES (app_current_tenant(), $1, 'whatsapp_follow_up', 'on')`, [omar.id]));
    const n = meta.sent.length;
    await sql((tx) => afterSalesTenant(tx, later));
    const d = await drafts();
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ channel: 'whatsapp', wa_template: 'spot_quotation_follow_up', status: 'draft' });
    expect(d[0].wa_body).toMatch(/^Your quotation RFQ-\d{4}-\d{4,} is valid until 31 Dec 2099\. Reply here if you have questions\.$/);   // K3: the readable date
    expect(meta.sent.length).toBe(n);   // prepared, never sent by itself
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM alert WHERE rfq_id = $1 AND kind = 'draft_ready' AND user_id = $2`, [rfqId, omar.id])).rows[0].n)).toBe(1);
    await sql((tx) => tx.query(`UPDATE rfq_message SET status = 'cancelled' WHERE rfq_id = $1 AND kind = 'customer_reminder'`, [rfqId]));
  });
  it('[wa:template-rules] outside the window only the approved template goes, only with a recorded opt-in, never after STOP (the "need details" draft, through the same route)', async () => {
    const p = await knownParty();
    await sql((tx) => tx.query(`UPDATE wa_party SET last_inbound_at = now() - interval '30 hours' WHERE id = $1`, [p.id]));
    const nd = await call('POST', `/inbox/whatsapp/rfqs/${rfqId}/need-details`, omar);
    expect(nd.status, nd.text).toBe(200);
    const d = nd.json.draft;
    expect(d.whatsapp).toMatchObject({ as: null, refusal: 'no_opt_in' });
    const send = () => call('POST', `/rfqs/${rfqId}/messages/${d.id}/send`, omar, { content_hash: d.hash });
    expect((await send()).json.error.code).toBe('whatsapp_no_opt_in');
    expect((await call('POST', `/inbox/whatsapp/parties/${p.id}/opt-in`, omar, { source: 'in_writing' })).status).toBe(200);
    expect((await send()).json.error.code).toBe('whatsapp_template_not_approved');
    await sql((tx) => tx.query(`INSERT INTO wa_template (tenant_id, connection_id, name, language, status) VALUES (app_current_tenant(), $1, 'spot_need_details', 'en', 'approved')`, [lineId]));
    expect((await send()).json.error.code).toBe('whatsapp_template_not_approved');   // K1: approved, but Meta has not said it is UTILITY: never assumed
    // K1: Meta reports the category (utility), then re-classifies it (marketing): it is held until the Admin looks
    const tpl = async (field: string, value: Record<string, unknown>) => expect((await post({ object: 'whatsapp_business_account', entry: [{ changes: [{ field, value: { message_template_name: 'spot_need_details', message_template_language: 'en', ...value } }] }] })).status).toBe(200);
    await tpl('template_category_update', { new_category: 'UTILITY' });
    await tpl('template_category_update', { previous_category: 'UTILITY', new_category: 'MARKETING' });
    expect((await send()).json.error.code).toBe('whatsapp_template_held');
    expect((await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=${rfqId}`, omar)).json.needDetails.refusal).toBe('template_held');   // the reply box says why
    await tpl('template_category_update', { previous_category: 'MARKETING', new_category: 'UTILITY' });
    expect((await send()).json.error.code).toBe('whatsapp_template_held');   // still held: only the Admin lifts it
    expect((await call('PATCH', '/settings/whatsapp', admin, { release: ['spot_need_details'] })).status).toBe(200);
    await tpl('message_template_quality_update', { previous_quality_score: 'GREEN', new_quality_score: 'RED' });
    expect((await send()).json.error.code).toBe('whatsapp_template_held');   // a RED rating holds it again
    expect((await call('PATCH', '/settings/whatsapp', admin, { release: ['spot_need_details'] })).status).toBe(200);
    expect((await send()).json.error.code).toBe('whatsapp_template_held');   // released, but its quality is still RED
    await tpl('message_template_quality_update', { previous_quality_score: 'RED', new_quality_score: 'GREEN' });
    expect((await call('PATCH', '/settings/whatsapp', admin, { release: ['spot_need_details'] })).status).toBe(200);
    await sql((tx) => tx.query(`UPDATE wa_party SET stopped_at = now() WHERE id = $1`, [p.id]));
    expect((await send()).json.error.code).toBe('whatsapp_stopped');
    await sql((tx) => tx.query(`UPDATE wa_party SET stopped_at = NULL WHERE id = $1`, [p.id]));
    const n = meta.sent.length;
    const ok = await send();
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.as).toBe('template');
    const m = meta.sent.at(-1)!.message;
    expect(meta.sent.length).toBe(n + 1);
    expect(m).toMatchObject({ kind: 'template', name: 'spot_need_details', language: 'en', to: NUM.known });
    // BLOCKING (W3 review 4.3): opt-in recorded, the line switched OFF, the customer sends STOP, the line on again: the stop holds and no template goes
    expect((await call('PATCH', '/settings/whatsapp', admin, { enabled: false })).status).toBe(200);
    const sentWamid = meta.sent.at(-1)!.wamid;
    await post(text(NUM.known, 'wamid.offstop', 'STOP'));
    // (12) the delivery status of our own sent message is applied while the line is off (no customer text)
    await post({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PID }, statuses: [{ id: sentWamid, status: 'read', timestamp: String(ts++) }] } }] }] });
    expect((await call('PATCH', '/settings/whatsapp', admin, { enabled: true })).status).toBe(200);
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE wamid = 'wamid.offstop'`)).rows[0].n)).toBe(0);   // no message kept
    expect((await knownParty()).stopped_at).not.toBeNull();
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM wa_message WHERE wamid = $1`, [sentWamid])).rows[0].status)).toBe('read');
    const again = (await call('POST', `/inbox/whatsapp/rfqs/${rfqId}/need-details`, omar)).json.draft;
    expect((await call('POST', `/rfqs/${rfqId}/messages/${again.id}/send`, omar, { content_hash: again.hash })).json.error.code).toBe('whatsapp_stopped');
    await sql((tx) => tx.query(`UPDATE wa_party SET stopped_at = NULL, stop_unsure = false WHERE id = $1`, [p.id]));   // (the test's own reset, for the taps below)
    await sql((tx) => tx.query(`UPDATE wa_party SET last_inbound_at = now() WHERE id = $1`, [p.id]));
  });
  it('[wa:accept-is-choice-3] a tapped Accept is a plain yes: "ask me first" leaves it waiting; "record it as won at once" records Won (how whatsapp); a double tap, another number, an old version or a forged id never accept', async () => {
    const sentMsg = await sql(async (tx) => (await tx.query(`SELECT wamid FROM wa_message WHERE rfq_message_id = $1 AND direction = 'out'`, [mid])).rows[0].wamid as string);
    const accept = `quote:${quoteId}:1:${hash.slice(0, 12)}:accept`;
    // choice 3 not answered: "ask me first" (the default)
    await post(tap(NUM.known, 'wamid.t1', accept, sentMsg));
    await work();
    let a = await sql(async (tx) => (await tx.query(`SELECT intent, plain_yes, source, handled_at FROM customer_answer WHERE rfq_id = $1 ORDER BY created_at`, [rfqId])).rows);
    expect(a.at(-1)).toMatchObject({ intent: 'accept', plain_yes: true, source: 'whatsapp_button', handled_at: null });
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM rfq WHERE id = $1`, [rfqId])).rows[0].status)).toBe('open');
    // the same tap delivered again: nothing new
    await post(tap(NUM.known, 'wamid.t1', accept, sentMsg));
    await work();
    expect((await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM customer_answer WHERE rfq_id = $1`, [rfqId])).rows[0].n))).toBe(a.length);
    // a forged id (a good signature, another version's hash) and a tap from another number: shown, never accepted
    await sql((tx) => tx.query(`INSERT INTO user_choice (tenant_id, user_id, key, value) VALUES (app_current_tenant(), $1, 'plain_yes_from_customer', 'record_won')`, [omar.id]));
    await post(tap(NUM.known, 'wamid.t2', `quote:${quoteId}:1:000000000000:accept`, sentMsg));
    await post(tap(NUM.ordinary, 'wamid.t3', accept, sentMsg));
    await work();
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM rfq WHERE id = $1`, [rfqId])).rows[0].status)).toBe('open');
    // a tap from another number joins no RFQ and is never read as an answer (W3 review 4.3)
    expect(await sql(async (tx) => (await tx.query(`SELECT sorted, rfq_id FROM wa_message WHERE wamid = 'wamid.t3'`)).rows[0])).toEqual({ sorted: 'answer', rfq_id: null });
    // a tap on the v1 button after v2 was sent is never an acceptance, whatever choice 3 says
    await sql((tx) => tx.query(`UPDATE customer_quote SET status = 'superseded' WHERE id = $1`, [quoteId]));
    const v2 = await sql(async (tx) => (await tx.query(
      `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, sent_at, created_by)
       SELECT tenant_id, rfq_id, 2, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, 'sent', now(), created_by FROM customer_quote WHERE id = $1 RETURNING id`, [quoteId])).rows[0].id as string);
    await post(tap(NUM.known, 'wamid.t5', accept, sentMsg));
    await work();
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM rfq WHERE id = $1`, [rfqId])).rows[0].status)).toBe('open');
    expect(await sql(async (tx) => (await tx.query(`SELECT answers_version, handled_at FROM customer_answer WHERE wa_message_id = (SELECT id FROM wa_message WHERE wamid = 'wamid.t5')`)).rows[0])).toEqual({ answers_version: 1, handled_at: null });
    await sql(async (tx) => { await tx.query(`UPDATE customer_quote SET status = 'superseded' WHERE id = $1`, [v2]); await tx.query(`UPDATE customer_quote SET status = 'sent' WHERE id = $1`, [quoteId]); });   // v1 stands again for the rest
    // "record it as won at once": the same decision as a plain yes in mail records Won
    await post(tap(NUM.known, 'wamid.t4', accept, sentMsg));
    await work();
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM rfq WHERE id = $1`, [rfqId])).rows[0].status)).toBe('won');
    expect(await sql(async (tx) => (await tx.query(`SELECT how FROM rfq_outcome WHERE rfq_id = $1`, [rfqId])).rows.map((r) => r.how))).toEqual(['whatsapp']);
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM customer_quote WHERE id = $1`, [quoteId])).rows[0].status)).toBe('accepted');
    a = await sql(async (tx) => (await tx.query(`SELECT source FROM customer_answer WHERE rfq_id = $1`, [rfqId])).rows);
    expect(a.every((x) => x.source === 'whatsapp_button')).toBe(true);
  });
});

describe('files: kept like text (the owner\'s ruling, 8 Dec 2026): malware-scanned, sealed, shown in the chat, read only on a person\'s press, deleted with the message', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(60)]);
  const PDF = Buffer.from('%PDF-1.4\n% a customer document\n%%EOF');
  const BAD = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
  const source = new MemoryMediaSource(new Map([['m-photo', new Uint8Array(PNG)], ['m-voice', new Uint8Array(OGG)], ['m-doc', new Uint8Array(PDF)], ['m-bad', new Uint8Array(BAD)]]));
  const scanner = { id: 'test-scan', scan: async (b: Uint8Array) => (Buffer.from(b).includes('EICAR') ? { clean: false, result: 'clean', signature: 'Eicar-Test-Signature' } : { clean: true, result: 'clean' }) };
  const FROM = '97455500077';
  const media = (wamid: string) => sql(async (tx) => (await tx.query(`SELECT w.* FROM wa_media w JOIN wa_message m ON m.id = w.message_id WHERE m.wamid = $1`, [wamid])).rows[0]);
  const fileOf = async (id: string, who: Who, view = true) => { const r = await fetch(`${base}/inbox/whatsapp/media/${id}${view ? '?view=1' : ''}`, { headers: { cookie: who.cookie } }); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), bytes: Buffer.from(await r.arrayBuffer()) }; };
  it('[wa:media-kept] each file is downloaded once, malware-scanned, kept SEALED in the file store; a picture is shown inline, a voice note is played, a document is a download; a refused file is never kept or shown', async () => {
    await post(inbound(FROM, 'wamid.f1', { type: 'image', image: { id: 'm-photo', mime_type: 'image/jpeg', caption: 'our cargo' } }));
    await post(inbound(FROM, 'wamid.f2', { type: 'audio', audio: { id: 'm-voice', mime_type: 'audio/ogg; codecs=opus', voice: true } }));
    await post(inbound(FROM, 'wamid.f3', { type: 'document', document: { id: 'm-doc', mime_type: 'application/pdf', filename: 'request.pdf' } }));
    await post(inbound(FROM, 'wamid.f4', { type: 'document', document: { id: 'm-bad', mime_type: 'application/pdf', filename: 'invoice.pdf' } }));
    expect((await media('wamid.f1')).status).toBe('pending');
    const got = await fetchPendingMedia(appDb(), tenant, { source, store: files, scanner });
    expect(got).toEqual({ stored: 3, refused: 1, failed: 0 });
    const photo = await media('wamid.f1'), voice = await media('wamid.f2'), doc = await media('wamid.f3'), bad = await media('wamid.f4');
    expect([photo.kind, voice.kind, doc.kind]).toEqual(['image', 'audio', 'pdf']);   // judged by the bytes (the photo was declared image/jpeg; it is a PNG)
    expect(bad).toMatchObject({ status: 'refused_malware', object_key: null });
    const sealed = Buffer.from(await rawFiles.get(photo.object_key));
    expect(fileKeyIdOf(sealed)).toBe('default');   // sealed the way every stored file is (FILE ring, round 5.2)
    expect(sealed.includes(PNG.subarray(0, 8))).toBe(false);   // the store holds ciphertext only
    const p = await fileOf(photo.id, sara);
    expect(p).toMatchObject({ status: 200, type: 'image/png' });
    expect(p.disp).toMatch(/^inline/);
    expect(p.bytes.equals(PNG)).toBe(true);
    const v = await fileOf(voice.id, sara);
    expect(v).toMatchObject({ status: 200, type: 'audio/ogg' });
    const d = await fileOf(doc.id, sara, false);
    expect(d.type).toBe('application/octet-stream');
    expect(d.disp).toMatch(/^attachment/);
    expect((await fileOf(bad.id, sara)).status).toBe(422);
    for (const who of [owner, admin, mina]) expect((await fileOf(photo.id, who)).status, 'an ordinary chat\'s file').toBe(404);
    // the chat shows each file with its state
    const pid = (await party(FROM)).id as string;
    const t = (await call('GET', `/inbox/whatsapp/chats/${pid}?rfq=none`, sara)).json;
    expect(t.messages.map((m: { media: { status: string } | null }) => m.media?.status)).toEqual(['stored', 'stored', 'stored', 'refused_malware']);
    expect(t.canRead).toBe(true);
  });
  it('[wa:media-no-orphan] the object key is on the row before the object is written: a write that fails after the store took the bytes leaves no orphan (the purge finds it)', async () => {
    await post(inbound(FROM, 'wamid.f5', { type: 'image', image: { id: 'm-photo', mime_type: 'image/jpeg' } }));
    const flaky = { sealed: true, put: async (k: string, b: Uint8Array, t: string) => { await files.put(k, b, t); throw new Error('the store answered badly'); }, get: (k: string) => files.get(k), purge: (k: string) => files.purge(k) };
    await fetchPendingMedia(appDb(), tenant, { source, store: flaky, scanner });
    const row = await media('wamid.f5');
    expect(row).toMatchObject({ status: 'not_stored' });
    expect(row.object_key).toBeTruthy();   // the row still names the object the store may hold
    await expect(files.get(row.object_key)).resolves.toBeTruthy();
    await sql((tx) => tx.query(`UPDATE wa_message SET expires_at = now() - interval '1 minute' WHERE wamid = 'wamid.f5'`));
    await sql((tx) => purgeWhatsApp(tx, new Date(), files));
    await expect(files.get(row.object_key)).rejects.toThrow();
  });
  it('[wa:media-read] "Read" runs only on a person\'s press, for a photo or a document, through the vision readers; a voice note and a refused file are never read (no reader is reached)', async () => {
    const photo = await media('wamid.f1'), voice = await media('wamid.f2'), bad = await media('wamid.f4');
    expect(visionAsked).toEqual([]);   // nothing was read by itself
    expect((await call('POST', `/inbox/whatsapp/media/${voice.id}/read`, sara)).json.error.code).toBe('not_readable');
    expect((await call('POST', `/inbox/whatsapp/media/${bad.id}/read`, sara)).json.error.code).toBe('not_kept');
    expect(visionAsked).toEqual([]);   // a voice note is never transcribed
    expect((await call('POST', `/inbox/whatsapp/media/${photo.id}/read`, mina)).status).toBe(404);
    const r = await call('POST', `/inbox/whatsapp/media/${photo.id}/read`, sara);
    expect(r.status, r.text).toBe(200);
    expect(visionAsked.map((t) => t.name)).toContain('vision-read');
    expect(visionAsked.every((t) => !t.text.includes(FROM))).toBe(true);
  });
});

describe('the hourly limit and a reply after STOP', () => {
  it('[wa:edit-stop] a message the customer edits to read STOP is a stop, by the same rule as a new one (W3 review 4.3)', async () => {
    const FROM = '97455500066';
    await post(text(FROM, 'wamid.e1', 'Thanks for the rate'));
    expect((await party(FROM)).stopped_at).toBeNull();
    await post(inbound(FROM, 'wamid.e1edit', { type: 'edit', edit: { original_message_id: 'wamid.e1', message: { text: { body: 'STOP' } } } }));
    expect((await party(FROM)).stopped_at).not.toBeNull();
  });
  it('[wa:edit-stop-off] while the line is off, a message we hold edited to STOP still stops templates (nothing of the edit is kept)', async () => {
    const FROM = '97455500055';
    await post(text(FROM, 'wamid.eo1', 'Please keep me posted'));
    const pid = (await party(FROM)).id as string;
    await sql((tx) => tx.query(`UPDATE wa_party SET opt_in_source = 'in_writing', opt_in_at = now(), opt_in_by = $2, last_inbound_at = now() - interval '30 hours' WHERE id = $1`, [pid, sara.id]));
    expect((await call('PATCH', '/settings/whatsapp', admin, { enabled: false })).status).toBe(200);
    await post(inbound(FROM, 'wamid.eo1edit', { type: 'edit', edit: { original_message_id: 'wamid.eo1', message: { text: { body: 'STOP' } } } }));
    expect((await call('PATCH', '/settings/whatsapp', admin, { enabled: true })).status).toBe(200);
    const p = await party(FROM);
    expect(p.stopped_at).not.toBeNull();
    expect(openWa((await sql(async (tx) => (await tx.query(`SELECT id, body_sealed FROM wa_message WHERE wamid = 'wamid.eo1'`)).rows[0])).body_sealed, waBind('wa_message', 'body', (await sql(async (tx) => (await tx.query(`SELECT id FROM wa_message WHERE wamid = 'wamid.eo1'`)).rows[0])).id))).toBe('Please keep me posted');   // the edit's words were not kept
    const { sendTarget, draftCheck } = await import('@spot/intake/whatsapp');
    await sql((tx) => tx.query(`INSERT INTO wa_template (tenant_id, connection_id, name, language, category, status) VALUES (app_current_tenant(), $1, 'spot_quotation_follow_up', 'en', 'utility', 'approved') ON CONFLICT (tenant_id, connection_id, name, language) DO UPDATE SET status = 'approved', category = 'utility', held = false, held_reason = NULL, quality = 'green'`, [lineId]));
    const check = await sql(async (tx) => draftCheck(tx, (await sendTarget(tx, pid))!, 'spot_quotation_follow_up', new Date()));
    expect(check).toEqual({ ok: false, code: 'stopped' });   // the template the Send route would use is refused: whatsapp_stopped
  });
  it('[wa:stop-order] a stop never moves backwards, and a definite stop is never lowered to unsure', async () => {
    const FROM = '97455500044';
    const at = (sec: number) => ({ timestamp: String(sec) });
    const base = Math.floor(Date.now() / 1000) - 3600;
    await post(inbound(FROM, 'wamid.so1', { type: 'text', text: { body: 'STOP' }, ...at(base + 100) }));
    const first = (await party(FROM)).stopped_at as Date;
    await post(inbound(FROM, 'wamid.so2', { type: 'text', text: { body: 'stop' }, ...at(base) }));   // a late delivery of an OLDER stop
    expect(new Date((await party(FROM)).stopped_at).getTime()).toBe(new Date(first).getTime());
    await post(inbound(FROM, 'wamid.so3', { type: 'text', text: { body: 'please stop now' }, ...at(base + 200) }));   // an unsure stop after a definite one
    const p = await party(FROM);
    expect(p.stop_unsure).toBe(false);
    expect(new Date(p.stopped_at).getTime()).toBe((base + 200) * 1000);
  });
  it('[wa:hourly-limit] WhatsApp sends count against the same hourly limit as mail (send_hourly_cap), per person', async () => {
    const FROM = '97455500088';
    await post(text(FROM, 'wamid.h1', 'Is the office open tomorrow?'));
    const pid = (await party(FROM)).id as string;
    const used = await sql(async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM wa_message WHERE direction = 'out' AND sent_by = $1 AND at > now() - interval '60 minutes'`, [sara.id])).rows[0].n));
    await sql((tx) => tx.query(`UPDATE company_setting SET send_hourly_cap = $1`, [used + 1]));
    try {
      // two presses at the same moment, one under the limit: the check and the claim are one transaction, so exactly one goes (W3 review 4.3)
      const both = await Promise.all([call('POST', `/inbox/whatsapp/chats/${pid}/reply`, sara, { text: 'Yes, from 8.' }), call('POST', `/inbox/whatsapp/chats/${pid}/reply`, sara, { text: 'And until 5.' })]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 429]);
      const over = both.find((r) => r.status === 429)!;
      expect(over.json.error).toMatchObject({ code: 'hourly_cap', params: { cap: used + 1 } });
      expect(await sql(async (tx) => (await tx.query(`SELECT status FROM wa_message WHERE party_id = $1 AND direction = 'out'`, [pid])).rows.map((r) => r.status))).toEqual(['sent']);
      expect((await call('POST', `/inbox/whatsapp/chats/${pid}/reply`, omar, { text: 'Until 5.' })).status).toBe(200);   // per person, as a mailbox is
    } finally { await sql((tx) => tx.query(`UPDATE company_setting SET send_hourly_cap = 30`)); }
  });
  it('[wa:stop-then-writes] after STOP no reply is allowed; when that customer writes again, a person may answer inside the new window (templates stay off for good)', async () => {
    const FROM = '97455500099';
    await post(text(FROM, 'wamid.s1', 'STOP'));
    const pid = (await party(FROM)).id as string;
    expect((await call('POST', `/inbox/whatsapp/chats/${pid}/reply`, sara, { text: 'Noted.' })).json.error.code).toBe('whatsapp_stopped');
    await post(text(FROM, 'wamid.s2', 'Sorry, I need one more price after all'));
    const ok = await call('POST', `/inbox/whatsapp/chats/${pid}/reply`, sara, { text: 'Of course, please send the details.' });
    expect(ok.status, ok.text).toBe(200);
    expect((await party(FROM)).stopped_at).not.toBeNull();   // the stop stands for templates
  });
});

describe('the purge (decision 33: text kept sealed for the Admin\'s days, 30 by default, then deleted)', () => {
  it('[wa:purge] a message past its days is deleted with its text; a number with nothing to keep goes with it (round 5.0: its STOP stays as the keyed hash only); a number with an opt-in stays for its 90 days', async () => {
    expect((await call('PATCH', '/settings/whatsapp', admin, { retentionDays: 7 })).json.retentionDays).toBe(7);
    // the files' expiry follows the days too (W3 review 4.3)
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_media f JOIN wa_message m ON m.id = f.message_id WHERE f.expires_at <> m.at + interval '7 days'`)).rows[0].n)).toBe(0);
    await sql((tx) => tx.query(`UPDATE wa_message SET at = now() - interval '8 days'`));
    const before = await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message`)).rows[0].n);
    expect(before).toBeGreaterThan(0);
    const keys = await sql(async (tx) => (await tx.query(`SELECT object_key FROM wa_media WHERE object_key IS NOT NULL`)).rows.map((x) => x.object_key as string));
    expect(keys.length).toBeGreaterThan(0);
    const r = await sql((tx) => purgeWhatsApp(tx, new Date(), files));
    expect(r.messages).toBe(before);
    expect(r.files).toBe(keys.length);
    for (const k of keys) await expect(files.get(k), k).rejects.toThrow();   // no object is left without its message
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_media`)).rows[0].n)).toBe(0);
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message`)).rows[0].n)).toBe(0);
    expect(await party(NUM.unsure)).toBeUndefined();   // nothing to keep
    expect(await party(NUM.stranger)).toBeUndefined();   // round 5.0: the number goes; its STOP is kept as the keyed hash only
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_stop_hash WHERE key_hash = $1`, [numberHmac(NUM.stranger)])).rows[0].n)).toBe(1);
    expect(await party(NUM.known)).toBeTruthy();       // its opt-in and contact are kept
    expect((await party(NUM.known)).profile_name_sealed).toBeNull();   // but no profile name once no message is left
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM customer_answer WHERE wa_message_id IS NULL AND source = 'whatsapp_button'`)).rows[0].n)).toBeGreaterThan(0);   // what the answer was read as stays
  });
});

// ───────────────────────── round 5.0: the owner's items (9 Dec 2026) ─────────────────────────
describe('round 5.0: the number record, the STOP kept as a keyed hash, the sanctions notice on a chat reply, the switch-on gate', () => {
  const stopHash = (n: string) => sql(async (tx) => (await tx.query(`SELECT * FROM wa_stop_hash WHERE key_hash = $1`, [numberHmac(n)])).rows[0]);
  const lineOn = async (on: boolean) => expect((await call('PATCH', '/settings/whatsapp', admin, { line: 'customer', enabled: on })).status).toBe(200);

  it('[wa:stop-unknown-off] a STOP while the line is off from a number not yet held is kept as its keyed hash only (no number, no name, no text); when that number writes later it starts stopped and no template goes', async () => {
    const FROM = '97455500301', UNSURE = '97455500302';
    await lineOn(false);
    expect((await post(text(FROM, 'wamid.su1', 'STOP', 'Stop Person'))).status).toBe(200);
    await post(text(UNSURE, 'wamid.su2', 'please stop', 'Unsure Person'));
    expect(await party(FROM)).toBeUndefined();   // no number is made while the line is off
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM wa_message WHERE wamid IN ('wamid.su1', 'wamid.su2')`)).rows[0].n)).toBe(0);
    const kept = await stopHash(FROM);
    expect(Object.keys(kept).sort()).toEqual(['key_hash', 'recorded_at', 'stopped_at', 'tenant_id', 'unsure']);
    expect(kept).toMatchObject({ key_hash: numberHmac(FROM), unsure: false });
    expect(JSON.stringify(kept)).not.toMatch(/97455500301|Stop Person|STOP/);
    expect(await stopHash(UNSURE)).toMatchObject({ unsure: true });   // the safe direction, flagged
    await lineOn(true);
    await post(text(FROM, 'wamid.su3', 'Hello, I need a price after all'));
    const p = await party(FROM);
    expect(p.stopped_at).not.toBeNull();   // starts stopped
    await sql((tx) => tx.query(`UPDATE wa_party SET opt_in_source = 'in_writing', opt_in_at = now(), opt_in_by = $2, last_inbound_at = now() - interval '30 hours' WHERE id = $1`, [p.id, sara.id]));
    const { sendTarget, draftCheck } = await import('@spot/intake/whatsapp');
    const check = await sql(async (tx) => draftCheck(tx, (await sendTarget(tx, p.id))!, 'spot_quotation_follow_up', new Date()));
    expect(check).toEqual({ ok: false, code: 'stopped' });
  });

  it('[wa:stop-hash-wins] the template check reads the kept hash too: a held number whose row lost its STOP is still refused', async () => {
    const FROM = '97455500303';
    await post(text(FROM, 'wamid.sh1', 'Thanks, noted'));
    await post(text(FROM, 'wamid.sh2', 'STOP'));
    const p = await party(FROM);
    expect(await stopHash(FROM)).toBeTruthy();   // written with the row's stop
    await sql((tx) => tx.query(`UPDATE wa_party SET stopped_at = NULL, stop_unsure = false, opt_in_source = 'in_writing', opt_in_at = now(), opt_in_by = $2, last_inbound_at = now() - interval '30 hours' WHERE id = $1`, [p.id, sara.id]));
    const { sendTarget, draftCheck } = await import('@spot/intake/whatsapp');
    expect(await sql(async (tx) => draftCheck(tx, (await sendTarget(tx, p.id))!, 'spot_quotation_follow_up', new Date()))).toEqual({ ok: false, code: 'stopped' });
  });

  it('[wa:open-match-notice] decision 42: a free-text reply on an RFQ chat whose party has an open sanctions match shows the same notice as a mail reply, and is NOT blocked; the audit records it', async () => {
    const FROM = '97455500304';
    await post(text(FROM, 'wamid.om1', 'About my shipment, any news?'));
    const p = await party(FROM);
    const r = await sql(async (tx) => {
      const id = (await tx.query(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, wa_party_id) VALUES (app_current_tenant(), 'RFQ-2026-7301', $1, $1, $2) RETURNING id`, [sara.id, p.id])).rows[0].id as string;
      await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_text, dest_text) VALUES (app_current_tenant(), $1, 1, 'FCL', 'Shanghai', 'Doha')`, [id]);
      await tx.query(`UPDATE wa_message SET rfq_id = $2, sorted = 'rfq', sorted_at = now() WHERE party_id = $1`, [p.id, id]);
      return id;
    });
    const view0 = await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=${r}`, sara);
    expect(view0.json.notices).toEqual({ openMatch: [] });   // no match: no line
    await sql(async (tx) => {
      const list = (await tx.query(`INSERT INTO sanction_list (tenant_id, name, format, file_sha256, entry_count, imported_by) VALUES (app_current_tenant(), 'Chat list', 'csv', $1, 1, 'system:test') RETURNING id`, ['e'.repeat(64)])).rows[0].id;
      const scr = (await tx.query(`INSERT INTO sanction_screening (tenant_id, subject_kind, subject_id, trigger, parties_hash, threshold, result) VALUES (app_current_tenant(), 'rfq', $1, 'manual', $2, 0.9, 'hits') RETURNING id`, [r, 'f'.repeat(64)])).rows[0].id;
      await tx.query(`INSERT INTO sanction_hit (tenant_id, screening_id, subject_kind, subject_id, party_role, party_name, list_id, entry_name, entry_hash, score, fingerprint) VALUES (app_current_tenant(), $1, 'rfq', $2, 'customer', 'Blocked Trading', $3, 'Blocked Trading', $4, 0.95, $5)`, [scr, r, list, '1'.repeat(64), '2'.repeat(64)]);
    });
    const view = await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=${r}`, sara);
    expect(view.json.notices).toEqual({ openMatch: ['Blocked Trading'] });
    expect(view.json.reply.allowed).toBe(true);   // a line of words, never a block
    const sent = await call('POST', `/inbox/whatsapp/chats/${p.id}/reply`, sara, { text: 'It leaves on Sunday.', rfq: r });
    expect(sent.status, sent.text).toBe(200);
    const a = await sql(async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'whatsapp.reply_sent' ORDER BY id DESC LIMIT 1`)).rows[0].data);
    expect(a).toMatchObject({ rfq: true, writtenBy: 'user', toPartyWithOpenMatch: true });
    // the same chat as an ordinary one (no RFQ): no notice
    expect((await call('GET', `/inbox/whatsapp/chats/${p.id}?rfq=none`, sara)).status).toBe(404);   // every message of this number is on the RFQ
  });

  it('[wa:number-90-days] the number record: deleted 90 days after its last message unless linked to a customer contact; its RFQ keeps everything but the number; its STOP stays as the hash; a number that writes again starts stopped', async () => {
    const OLD = '97455500311', RECENT = '97455500312', CONTACT = '97455500313';
    for (const [n, w] of [[OLD, 'wamid.nd1'], [RECENT, 'wamid.nd2'], [CONTACT, 'wamid.nd3']] as const) await post(text(n, w, 'Thank you'));
    await post(text(OLD, 'wamid.nd4', 'STOP'));
    const [o, rc, c] = [await party(OLD), await party(RECENT), await party(CONTACT)];
    const contact = await sql(async (tx) => {
      const cu = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Ninety Days Trading', 'ninety days trading') RETURNING id`)).rows[0].id;
      return (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name) VALUES (app_current_tenant(), $1, 'Nadia') RETURNING id`, [cu])).rows[0].id as string;
    });
    const rfqId = await sql(async (tx) => (await tx.query(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, wa_party_id) VALUES (app_current_tenant(), 'RFQ-2026-7311', $1, $1, $2) RETURNING id`, [sara.id, o.id])).rows[0].id as string);
    await sql(async (tx) => {
      const ago = (d: number) => `now() - interval '${d} days'`;
      await tx.query(`UPDATE wa_party SET opt_in_source = 'in_writing', opt_in_at = ${ago(120)}, opt_in_by = $2, created_at = ${ago(120)}, last_inbound_at = ${ago(91)}, last_message_at = ${ago(91)} WHERE id = $1`, [o.id, sara.id]);
      await tx.query(`UPDATE wa_party SET opt_in_source = 'in_writing', opt_in_at = ${ago(120)}, opt_in_by = $2, created_at = ${ago(120)}, last_inbound_at = ${ago(95)}, last_message_at = ${ago(89)} WHERE id = $1`, [rc.id, sara.id]);   // an answer of ours 89 days ago
      await tx.query(`UPDATE wa_party SET contact_id = $2, contact_confirmed_by = $3, contact_confirmed_at = now(), created_at = ${ago(300)}, last_inbound_at = ${ago(200)}, last_message_at = ${ago(200)} WHERE id = $1`, [c.id, contact, sara.id]);
      await tx.query(`UPDATE wa_message SET at = ${ago(100)} WHERE party_id = ANY($1::uuid[])`, [[o.id, rc.id, c.id]]);   // their texts are past the retention days
    });
    const r = await sql((tx) => purgeWhatsApp(tx, new Date(), files));
    expect(r.parties).toBeGreaterThanOrEqual(1);
    expect(await party(OLD)).toBeUndefined();
    expect(await party(RECENT)).toBeTruthy();    // 89 days: stays
    expect(await party(CONTACT)).toBeTruthy();   // linked to a customer contact: stays
    expect(await sql(async (tx) => (await tx.query(`SELECT wa_party_id, reference FROM rfq WHERE id = $1`, [rfqId])).rows[0])).toEqual({ wa_party_id: null, reference: 'RFQ-2026-7311' });
    expect(await stopHash(OLD)).toBeTruthy();
    await post(text(OLD, 'wamid.nd5', 'Hello again'));
    expect((await party(OLD)).stopped_at).not.toBeNull();
    // the 90 days run from the LAST message in or out: our reply moves them
    const before = (await party(RECENT)).last_message_at as Date;
    await post(text(RECENT, 'wamid.nd6', 'One more question'));
    expect(new Date((await party(RECENT)).last_message_at).getTime()).toBeGreaterThan(new Date(before).getTime());
  });

  it('[wa:signoff-gate] the gate reads the shield rule and the committed pass marker: open since round 5.3 (the refusal when either is missing is tested with every combination in signoff-gate.unit.test.ts); switching off is never refused', async () => {
    process.env.E2E_FAKE_SIGNOFF_PASSED = '0';   // no test stand-in: the gate is read from the rule and the committed marker only
    try {
      const view = await call('GET', '/settings/whatsapp', admin);
      expect(view.json.gate).toEqual({ open: true, code: null, message: null });
      await lineOn(false);   // off is never refused
    } finally { process.env.E2E_FAKE_SIGNOFF_PASSED = '1'; }
    await lineOn(true);
  });
});
