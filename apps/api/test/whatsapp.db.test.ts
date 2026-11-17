import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deliverWaiting, getCard, handleInbound, HELP, raiseCards, setAgentPrototype } from '@marsa/agent';
import { conversation, SimChannel, simAddress, upsertPersonChannel, type InboundMessage, type OutboundMessage, type PersonChannel } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import { newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

// Agent prototype chat (D-46): the simulator and the WhatsApp webhook share one handler. Nothing reaches an outside party.
const now = new Date();
const opts = { webOrigin: 'http://web.test' };
let db: Db;
let deps: ReturnType<typeof testDeps>;

const number = () => `+9745${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

async function caseWithChaseCard() {
  const tenantId = await newTenant(db, 'Chat');
  const { id: userId } = await newUser(db, tenantId, 'owner');
  await setAgentPrototype(db, tenantId, true, 'system:test');
  const shipmentId = await withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`T-${randomUUID().slice(0, 8)}`])).rows[0].id as string;
    await tx.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'creator', 'system:test')`, [s, userId]);
    await tx.query(
      `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
       VALUES (app_current_tenant(), $1, 'R6.gross_weight', '1', $2, 'blocking', 'live', 'cargo.gross_weight_kg', $3, 'Gross weight does not match', 'Packing list shows 27,240.00 against 27,800.00 kg.', 'shipper', $4)`,
      [s, randomUUID().replace(/-/g, '').padEnd(64, '0'), `packing_list:${randomUUID()}`, JSON.stringify([
        { role: 'subject', raw: '27,240.00', docType: 'packing_list' }, { role: 'agreeing', raw: '27,800.00 kg', docType: 'commercial_invoice' }])]);
    await tx.query(`INSERT INTO shipment_contact (tenant_id, shipment_id, party_role, name, email, updated_by) VALUES (app_current_tenant(), $1, 'shipper', 'Docs desk', 'docs@shipper.example', 'system:test')`, [s]);
    return s;
  });
  const { raised: [cardId] } = await raiseCards(db, tenantId, shipmentId, 'system:test', now);
  return { tenantId, userId, shipmentId, cardId: cardId! };
}

const simChannel = (tenantId: string, userId: string) => withTenant(db, tenantId, (tx) =>
  upsertPersonChannel(tx, { userId, kind: 'whatsapp_sim', address: simAddress(userId), verified: true, actor: 'system:test', now }));

const simIn = (userId: string, content: InboundMessage['content'], id = `sim:${randomUUID()}`): InboundMessage =>
  ({ kind: 'whatsapp_sim', from: simAddress(userId), providerMessageId: id, at: now, replyTo: null, content });

/** A WhatsApp adapter that records what it would send. */
function fakeWhatsApp() {
  const sent: OutboundMessage[] = [];
  const ch: PersonChannel & { sent: OutboundMessage[] } = { kind: 'whatsapp', sent, async send(_to, msg) { sent.push(msg); return { providerMessageId: `wamid.${randomUUID()}` }; } };
  return ch;
}

beforeAll(async () => {
  db = await setupDb();
  deps = testDeps(db, () => now);
});
afterAll(async () => db.end());

describe('chat: the simulator', () => {
  it('a card goes out once; a tap is recorded from the chat; a delivery seen twice is handled once', async () => {
    const { tenantId, userId, cardId } = await caseWithChaseCard();
    const ch = await simChannel(tenantId, userId);
    const sim = new SimChannel();

    expect(await deliverWaiting(deps, tenantId, userId, sim, opts)).toEqual({ sent: 1 });
    expect(await deliverWaiting(deps, tenantId, userId, sim, opts)).toEqual({ sent: 0 });
    const [card] = await conversation(db, tenantId, ch.id);
    expect(card).toMatchObject({ direction: 'out', decision_id: cardId, body: { type: 'card' } });
    expect((card!.body as { buttons: Array<{ title: string }> }).buttons.map((b) => b.title)).toEqual(['Check and send', 'I’ll call them', 'Not an error']);

    const tap = simIn(userId, { type: 'button', id: `d:${cardId}:call`, title: 'I’ll call them' });
    expect(await handleInbound(deps, sim, tap, opts)).toEqual({ status: 'handled', replies: 1 });
    expect(await handleInbound(deps, sim, tap, opts)).toEqual({ status: 'duplicate' });
    expect(await getCard(db, tenantId, cardId, now)).toMatchObject({ status: 'chosen', chosen_option: 'call', chosen_via: 'whatsapp_sim' });
    const last = (await conversation(db, tenantId, ch.id)).at(-1)!;
    expect(last).toMatchObject({ direction: 'out', body: { type: 'text' } });
    expect((last.body as { text: string }).text).toMatch(/waiting on them\. This comes back in 48 hours/);
  });

  it('Send and Not an error answer with a link to the signed-in page, and the card stays open', async () => {
    const { tenantId, userId, cardId } = await caseWithChaseCard();
    const ch = await simChannel(tenantId, userId);
    await handleInbound(deps, new SimChannel(), simIn(userId, { type: 'button', id: `d:${cardId}:send`, title: 'Check and send' }), opts);
    await handleInbound(deps, new SimChannel(), simIn(userId, { type: 'button', id: `d:${cardId}:dismiss`, title: 'Not an error' }), opts);
    const texts = (await conversation(db, tenantId, ch.id)).filter((m) => m.direction === 'out' && m.body.type === 'text').map((m) => m.body.text);
    expect(texts).toEqual([
      expect.stringContaining(`http://web.test/decisions/confirm/${cardId}`),
      expect.stringContaining(`http://web.test/decisions/not-an-error/${cardId}`),
    ]);
    expect((await getCard(db, tenantId, cardId, now)).status).toBe('open');
  });

  it('a typed 2 picks the second option of the latest card; other text gets the help line', async () => {
    const { tenantId, userId, cardId } = await caseWithChaseCard();
    const ch = await simChannel(tenantId, userId);
    await deliverWaiting(deps, tenantId, userId, new SimChannel(), opts);
    await handleInbound(deps, new SimChannel(), simIn(userId, { type: 'text', text: 'what is happening?' }), opts);
    expect((await getCard(db, tenantId, cardId, now)).status).toBe('open');
    await handleInbound(deps, new SimChannel(), simIn(userId, { type: 'text', text: ' 2 ' }), opts);
    expect(await getCard(db, tenantId, cardId, now)).toMatchObject({ status: 'chosen', chosen_option: 'call' });
    const texts = (await conversation(db, tenantId, ch.id)).filter((m) => m.direction === 'out' && m.body.type === 'text').map((m) => m.body.text as string);
    expect(texts[0]).toBe(HELP);
    expect(texts[1]).toMatch(/waiting on them/);
  });
});

describe('chat: WhatsApp', () => {
  it('only verified, opted-in numbers are heard; anything else gets no reply', async () => {
    const { tenantId, userId } = await caseWithChaseCard();
    const wa = fakeWhatsApp();
    const stranger = { kind: 'whatsapp' as const, from: number(), providerMessageId: `wamid.${randomUUID()}`, at: now, replyTo: null, content: { type: 'text' as const, text: 'hi' } };
    expect(await handleInbound(deps, wa, stranger, opts)).toEqual({ status: 'ignored', reason: 'unknown address' });
    const unverified = number();
    await withTenant(db, tenantId, (tx) => upsertPersonChannel(tx, { userId, kind: 'whatsapp', address: unverified, verified: false, actor: 'system:test', now }));
    expect(await handleInbound(deps, wa, { ...stranger, from: unverified }, opts)).toEqual({ status: 'ignored', reason: 'not on the allowlist' });
    expect(wa.sent).toEqual([]);
  });

  it('a number belongs to one company', async () => {
    const a = await caseWithChaseCard();
    const b = await caseWithChaseCard();
    const n = number();
    await withTenant(db, a.tenantId, (tx) => upsertPersonChannel(tx, { userId: a.userId, kind: 'whatsapp', address: n, verified: true, actor: 'system:test', now }));
    await expect(withTenant(db, b.tenantId, (tx) => upsertPersonChannel(tx, { userId: b.userId, kind: 'whatsapp', address: n, verified: true, actor: 'system:test', now })))
      .rejects.toThrow(/another company/);
  });

  it('outside the 24-hour window only the template goes, once; the cards follow when the person writes', async () => {
    const { tenantId, userId } = await caseWithChaseCard();
    const n = number();
    await withTenant(db, tenantId, (tx) => upsertPersonChannel(tx, { userId, kind: 'whatsapp', address: n, verified: true, actor: 'system:test', now }));
    const wa = fakeWhatsApp();
    const template = { name: 'decisions_waiting', language: 'en' };
    expect(await deliverWaiting(deps, tenantId, userId, wa, { ...opts, template })).toEqual({ sent: 1 });
    expect(await deliverWaiting(deps, tenantId, userId, wa, { ...opts, template })).toEqual({ sent: 0 });
    expect(wa.sent).toEqual([{ type: 'template', name: 'decisions_waiting', language: 'en', params: ['1'] }]);

    await handleInbound(deps, wa, { kind: 'whatsapp', from: n, providerMessageId: `wamid.${randomUUID()}`, at: now, replyTo: null, content: { type: 'text', text: 'hi' } }, { ...opts, template });
    expect(wa.sent.map((m) => m.type)).toEqual(['template', 'text', 'card']);
  });
});

describe('WhatsApp webhook', () => {
  const env = { WHATSAPP_PHONE_NUMBER_ID: '1000', WHATSAPP_ACCESS_TOKEN: 'test-token', WHATSAPP_APP_SECRET: 'app-secret', WHATSAPP_VERIFY_TOKEN: 'verify-me' };
  let api: Awaited<ReturnType<typeof startApi>>;
  let graph: http.Server;
  const graphCalls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];

  beforeAll(async () => {
    graph = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        graphCalls.push({ url: req.url ?? '', auth: String(req.headers.authorization), body: JSON.parse(raw) });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ messages: [{ id: `wamid.out.${graphCalls.length}` }] }));
      });
    });
    await new Promise<void>((r) => graph.listen(0, '127.0.0.1', r));
    api = await startApi(deps);
  });
  afterAll(async () => {
    for (const k of [...Object.keys(env), 'WHATSAPP_GRAPH_BASE_URL']) delete process.env[k];
    await api.close();
    await new Promise((r) => graph.close(r));
  });

  it('is 404 until configured', async () => {
    expect((await fetch(`${api.base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`)).status).toBe(404);
  });

  it('answers Meta’s verification only with the verify token', async () => {
    Object.assign(process.env, env, { WHATSAPP_GRAPH_BASE_URL: `http://127.0.0.1:${(graph.address() as AddressInfo).port}` });
    const ok = await fetch(`${api.base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=1158201444`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('1158201444');
    expect((await fetch(`${api.base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status).toBe(403);
  });

  it('refuses an unsigned POST; handles a signed tap and replies through the Graph API', async () => {
    const { tenantId, userId, cardId } = await caseWithChaseCard();
    const n = number();
    await withTenant(db, tenantId, (tx) => upsertPersonChannel(tx, { userId, kind: 'whatsapp', address: n, verified: true, actor: 'system:test', now }));
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messages: [{
        from: n.slice(1), id: `wamid.${randomUUID()}`, timestamp: String(Math.floor(now.getTime() / 1000)), type: 'interactive',
        interactive: { type: 'button_reply', button_reply: { id: `d:${cardId}:call`, title: 'I’ll call them' } },
      }] } }] }],
    });
    const post = (sig?: string) => fetch(`${api.base}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', ...(sig ? { 'x-hub-signature-256': sig } : {}) }, body });

    expect((await post()).status).toBe(401);
    expect((await post('sha256=00')).status).toBe(401);
    const r = await post(`sha256=${createHmac('sha256', env.WHATSAPP_APP_SECRET).update(body).digest('hex')}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, handled: 1 });
    expect(await getCard(db, tenantId, cardId, now)).toMatchObject({ status: 'chosen', chosen_option: 'call', chosen_via: 'whatsapp' });
    expect(graphCalls.at(-1)).toMatchObject({ url: '/v23.0/1000/messages', auth: 'Bearer test-token', body: { to: n.slice(1), type: 'text' } });
  });
});
