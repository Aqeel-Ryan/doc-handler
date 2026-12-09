// Round 4.5: BOTH WhatsApp lines end to end against the META STAND-IN (tools/dev/meta-standin): the real Graph doors (GraphWaTransport, GraphStaffTransport, GraphMediaSource) talk HTTP to a local fake of
// Meta, which checks what Meta checks and posts SIGNED webhooks to the running API. Nothing goes to Meta; no model is called (the rules read the chat; a fake planner plans the staff question).
// The Admin connects each line on the connection screen's routes (the secrets sealed, never shown back), Meta's handshake is made, "Sync with Meta" pulls the templates and the number and applies the
// safety switch-off. Customer line: a chat in, the RFQ made, the quotation out (PDF header, two buttons), Accept back; a file downloaded through the hardened source; a template outside the window; a
// re-classification and an account restriction stop templates until the Admin looks. Staff line: the link code, a question with a confirm press, an alert copy (in the window and as a template).
process.env.E2E_FAKE_SEND = '1';   // the quotation PDF is kept in memory (no S3)
process.env.E2E_FAKE_SIGNOFF_PASSED = '1';   // round 5.0: the sign-off gate stands passed here (apps/api/src/modules/whatsapp/signoff-gate.ts; whatsapp-api.db.test.ts [wa:signoff-gate] tests it closed)
process.env.WA_TOKEN_KEY = Buffer.alloc(32, 51).toString('base64');
process.env.WA_PHONE_KEY = Buffer.alloc(32, 52).toString('base64');
process.env.WEB_ORIGIN = 'https://spot.example';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { sealedObjectStore, type JsonTask } from '@spot/kernel';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { CUSTOMER_TEMPLATES, fetchPendingMedia, GraphMediaSource, numberHmac, processPending, type AnswerHook } from '@spot/intake/whatsapp';
import { dispatchStaff, GraphStaffTransport, STAFF_LINE_TEMPLATES } from '@spot/intake/staffline';
import { handleWhatsAppAnswer } from '@spot/answers/service';
import { cancelRfq, pauseRfq, recordOutcome, resumeRfq } from '@spot/outcome/service';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { startMetaStandin, type MetaStandin } from '../../../tools/dev/meta-standin/server.ts';
import { standin, submitted, type StandinClient } from '../../../tools/dev/meta-standin/client.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', tenant = '';
let meta: MetaStandin, st: StandinClient;
const PW = 'correct-horse-battery';
type Who = { cookie: string; csrf: string; id: string };
let admin: Who, omar: Who, sara: Who;
const CUST = { line: 'customer', phoneNumberId: '9740001001', wabaId: '8880001001', accessToken: 'EAAstandin-customer-token-0123456789', appSecret: 'standincustomersecret0001', verifyToken: 'verify-customer-0001' };
const STAFF = { line: 'staff', phoneNumberId: '9740001002', wabaId: '8880001001', accessToken: 'EAAstandin-staff-token-0123456789abc', appSecret: 'standinstaffsecret0000002', verifyToken: 'verify-staff-0002' };
const BUYER = '97455570001', SARA_PHONE = '97455570002';
// the fake planner (no live call): what it returns for the next staff question
let planned: unknown = { calls: [], none: '' };
const reader = { id: 'fake-planner', async readJson(task: JsonTask) { return task.name === 'aqeel-plan' ? planned : null; } };

async function call(method: string, p: string, who?: Who, body?: unknown) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t };
}
async function signIn(email: string): Promise<Who> {
  const r = await fetch(`${base}/auth/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]!;
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);
const one = async (q: string, p: unknown[] = []) => sql(async (tx) => (await tx.query(q, p)).rows[0]);
const ports = {
  recordOutcome: (tx: Tx, actor: string, rfqId: string, input: any) => (input.outcome === 'won' ? recordOutcome(tx, actor, rfqId, { outcome: 'won', how: input.how, quoteId: input.quoteId }) : cancelRfq(tx, actor, rfqId, { reasonCode: 'customer_cancelled' })),
  pauseRfq: (tx: Tx, actor: string, rfqId: string, o: any) => pauseRfq(tx, actor, rfqId, o), resumeRfq: (tx: Tx, actor: string, rfqId: string) => resumeRfq(tx, actor, rfqId),
};
const onAnswer: AnswerHook = (tx, a) => handleWhatsAppAnswer(tx, a, { reader: null, ports, now: new Date() });
/** The worker's customer-line pass: files first (through the hardened Graph source, from the stand-in), then the chats (the rules read: no model). */
async function work() {
  await fetchPendingMedia(appDb(), tenant, { source: new GraphMediaSource(), store: files, scanner: { id: 'test-scan', scan: async () => ({ clean: true, result: 'clean' }) } });
  return sql((tx) => processPending(tx, { reader: null, now: new Date(), force: true, onAnswer }));
}
const files = sealedObjectStore(new MemoryObjectStore());   // round 5.2: every stored file is sealed
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lineView = async (which: 'customer' | 'staff') => (await call('GET', '/settings/whatsapp', admin)).json.lines[which];

beforeAll(async () => {
  meta = await startMetaStandin();
  st = standin(meta.url);
  // the code under test talks to the stand-in (outside production only), and may download files from its host
  process.env.WA_GRAPH_BASE = meta.graph;
  process.env.WA_MEDIA_HOSTS = meta.host;
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 stand-in quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), reader, files: { store: files, scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.WA_WEBHOOK_BASE = base;   // the public address the Admin gives Meta
  const c = await bootCompany(appDb(), { name: 'Gulf Example Freight LLC', country: 'QA', ownerEmail: 'owner@standin.test', alsoCoordinator: false });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  admin = await signIn(c.adminEmail);
  const owner = await signIn('owner@standin.test');
  expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).status).toBe(200);
  for (const [email, name] of [['omar@standin.test', 'Omar Coordinator'], ['sara@standin.test', 'Sara Coordinator']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
  }
  [omar, sara] = [await signIn('omar@standin.test'), await signIn('sara@standin.test')];
  await sql((tx) => tx.query(`UPDATE company_setting SET whatsapp_quiet_minutes = 0, aqeel_enabled = true, timezone = 'Asia/Qatar', working_days = '{0,1,2,3,4,5,6}', working_start = '00:00', working_end = '23:59'`));
});
afterAll(async () => {
  delete process.env.WA_GRAPH_BASE; delete process.env.WA_MEDIA_HOSTS; delete process.env.WA_WEBHOOK_BASE; delete process.env.E2E_FAKE_SEND; delete process.env.E2E_FAKE_SIGNOFF_PASSED;
  server?.close();
  await meta?.close();
  setPdfRendererForTests(null);
  await sql(async (tx) => { await tx.query(`UPDATE rfq_lane SET origin_locode = NULL, dest_locode = NULL`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('the Admin connects both lines (the connection screen) and Meta (the stand-in) is synced', () => {
  it('[standin:connect] the secrets are sealed and never shown back; Meta\'s handshake passes with the verify token; Sync pulls the templates and the number; each line goes on only after it', async () => {
    expect((await call('PUT', '/settings/whatsapp/line', sara, CUST)).status).toBe(403);   // the Admin's only
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'customer', phoneNumberId: CUST.phoneNumberId })).status).toBe(422);   // a new line needs all five
    for (const l of [CUST, STAFF]) {
      const r = await call('PUT', '/settings/whatsapp/line', admin, l);
      expect(r.status, r.text).toBe(200);
      expect(r.text).not.toContain(l.accessToken);
      expect(r.text).not.toContain(l.appSecret);
      expect(r.text).not.toContain(l.verifyToken);
    }
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'staff', phoneNumberId: CUST.phoneNumberId })).status).toBe(409);   // two lines, two numbers
    const c = await lineView('customer');
    expect(c).toMatchObject({ status: 'pending', enabled: false, tokenSet: true, appSecretSet: true, verifyTokenSet: true, wabaId: CUST.wabaId });
    expect(c.webhookUrl).toMatch(new RegExp(`^${base}/webhooks/whatsapp/[A-Za-z0-9_-]{43}$`));
    // sealed in the database, bound to the row
    const row = await one(`SELECT token_sealed, app_secret_sealed, verify_hash, webhook_key_sealed FROM whatsapp_connection WHERE purpose = 'customer'`);
    for (const v of [row.token_sealed, row.app_secret_sealed, row.webhook_key_sealed]) { expect(v).toMatch(/^v3\./); expect(v).not.toContain(CUST.accessToken); }
    expect(row.verify_hash).toMatch(/^[0-9a-f]{64}$/);
    // the line cannot go on before Meta answered a sync
    expect((await call('PATCH', '/settings/whatsapp', admin, { line: 'customer', enabled: true })).json.error.code).toBe('not_synced');
    // Meta (the stand-in) is given what the Admin gave it: the handshake reaches MARSA and passes
    const s = await lineView('staff');
    expect((await st.line({ phoneNumberId: CUST.phoneNumberId, wabaId: CUST.wabaId, token: CUST.accessToken, appSecret: CUST.appSecret, webhookUrl: c.webhookUrl, verifyToken: CUST.verifyToken, displayPhone: '+974 4000 1001', verifiedName: 'Gulf Example Freight' })).handshake).toBe('ok');
    expect((await st.line({ phoneNumberId: STAFF.phoneNumberId, wabaId: STAFF.wabaId, token: STAFF.accessToken, appSecret: STAFF.appSecret, webhookUrl: s.webhookUrl, verifyToken: 'not-the-verify-token' })).handshake).toMatch(/failed \(403\)/);
    expect((await st.line({ phoneNumberId: STAFF.phoneNumberId, wabaId: STAFF.wabaId, token: STAFF.accessToken, appSecret: STAFF.appSecret, webhookUrl: s.webhookUrl, verifyToken: STAFF.verifyToken, displayPhone: '+974 4000 1002' })).handshake).toBe('ok');
    // the templates as submitted (the record's words), approved as Utility; one account for both numbers, so each line hears every template event (WHATSAPP-TEMPLATES 5, K5)
    await st.templates([...submitted(CUST.wabaId, CUSTOMER_TEMPLATES, { notify: false }), ...submitted(STAFF.wabaId, STAFF_LINE_TEMPLATES as Record<string, { body: string; button: string | null }>, { notify: false })]);
    for (const line of ['customer', 'staff'] as const) {
      const r = await call('POST', '/settings/whatsapp/sync', admin, { line });
      expect(r.status, r.text).toBe(200);
      expect(r.json.synced.held).toEqual([]);
    }
    const cv = await lineView('customer');
    expect(cv).toMatchObject({ status: 'connected', verifiedName: 'Gulf Example Freight', numberQuality: 'green', messagingLimit: 'TIER_250', lastFour: '1001' });
    expect(cv.templates.map((t: { name: string; sendable: boolean }) => [t.name, t.sendable])).toEqual(Object.keys(CUSTOMER_TEMPLATES).map((n) => [n, true]));
    // the staff line lists the sixteen it can send: never spot_sanctions_review (the sanctions alert never goes on the staff line)
    const staffNames = (await lineView('staff')).templates.map((t: { name: string; sendable: boolean }) => t);
    expect(staffNames).toHaveLength(16);
    expect(staffNames.map((t: { name: string }) => t.name)).not.toContain('spot_sanctions_review');
    expect(staffNames.every((t: { sendable: boolean }) => t.sendable)).toBe(true);
    // only our names are kept: a staff template never lands on the customer line
    expect(await one(`SELECT count(*)::int AS n FROM wa_template t JOIN whatsapp_connection c ON c.id = t.connection_id WHERE c.purpose = 'customer' AND t.name LIKE 'spot_rfq_%'`)).toMatchObject({ n: 0 });
    for (const line of ['customer', 'staff'] as const) expect((await call('PATCH', '/settings/whatsapp', admin, { line, enabled: true })).status).toBe(200);
    // a wrong token: Meta's 401 is the Admin's plain message, and nothing changes
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'customer', accessToken: 'EAAwrong-token-0123456789abcdef' })).status).toBe(200);
    expect((await call('POST', '/settings/whatsapp/sync', admin, { line: 'customer' })).json.error.code).toBe('meta_token');
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'customer', accessToken: CUST.accessToken })).status).toBe(200);
    expect((await lineView('customer')).status).toBe('pending');   // a new token is unproven until the next sync (W3 4.5)
    expect((await call('POST', '/settings/whatsapp/sync', admin, { line: 'customer' })).status).toBe(200);
    expect((await lineView('customer')).status).toBe('connected');
  });
});

describe('the customer line against the stand-in', () => {
  let rfqId = '', quoteId = '';
  it('[standin:customer] a chat in becomes an RFQ; the quotation goes out through the one Send route (the PDF uploaded, the two buttons); the delivered status comes back; Accept comes back as a plain yes', async () => {
    // a known customer contact (a person confirms the number once), as in round 4.3
    const contactId = await sql(async (tx) => {
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, created_by, name_confirmed, account_owner_id) VALUES (app_current_tenant(), 'Dunefield Example Imports', 'dunefield example imports', 'user:x', true, $1) RETURNING id`, [omar.id])).rows[0].id;
      return (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, phone) VALUES (app_current_tenant(), $1, 'Rana Example', '+974 5557 0001') RETURNING id`, [cust])).rows[0].id as string;
    });
    expect((await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, profileName: 'Rana', text: 'Good morning' })).webhook.status).toBe(200);
    await work();
    const party = await one(`SELECT id FROM wa_party WHERE number_hmac = $1`, [numberHmac(BUYER)]);
    expect((await call('POST', `/inbox/whatsapp/parties/${party.id}/contact`, omar, { contactId })).status).toBe(200);
    // the enquiry in two fragments, as people write on WhatsApp
    await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, text: 'Need a price for 1 x 40HC' });
    const second = await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, text: 'Shanghai to Hamad please' });
    expect(second.webhook.status).toBe(200);
    await work();
    rfqId = (await one(`SELECT rfq_id FROM wa_message WHERE wamid = $1`, [second.wamid])).rfq_id;
    expect(rfqId).toBeTruthy();
    await sql(async (tx) => {
      const o = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['P'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [rfqId])).rows[0].id;
      await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfqId, o]);
    });
    const made = await call('POST', `/rfqs/${rfqId}/quotation`, omar, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false });
    expect(made.status, made.text).toBe(200);
    quoteId = made.json.quotation.id;
    const d = made.json.draft;
    expect(d.whatsapp).toMatchObject({ as: 'free', buttons: ['Accept', 'Ask a question'] });
    const sent = await call('POST', `/rfqs/${rfqId}/messages/${made.json.messageId}/send`, omar, { content_hash: d.hash });
    expect(sent.status, sent.text).toBe(200);
    // what reached Meta: an interactive message with the uploaded PDF as its header and the two reply buttons
    const out = (await st.outbox({ to: BUYER })).at(-1)!;
    expect(out).toMatchObject({ type: 'interactive', failed: null });
    expect(out.buttons.map((b) => b.title)).toEqual(['Accept', 'Ask a question']);
    expect(out.buttons[0]!.id).toBe(`quote:${quoteId}:1:${d.hash.slice(0, 12)}:accept`);
    expect(out.document?.filename).toMatch(/\.pdf$/);
    expect(Buffer.from(meta.media.get(out.document!.mediaId)!.bytes).toString()).toBe('%PDF-1.4 stand-in quotation');
    // Meta's delivery statuses come back, signed, and move our message forward (never back)
    await st.status(out.wamid, 'delivered');
    await st.status(out.wamid, 'sent');
    expect(await one(`SELECT status FROM wa_message WHERE wamid = $1`, [out.wamid])).toMatchObject({ status: 'delivered' });
    // the customer taps Accept: a plain yes (choice 3 not answered: it waits for the person)
    await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, type: 'interactive', buttonId: out.buttons[0]!.id, title: 'Accept', context: out.wamid });
    await work();
    expect(await one(`SELECT intent, plain_yes, source, handled_at FROM customer_answer WHERE rfq_id = $1 ORDER BY created_at DESC LIMIT 1`, [rfqId])).toMatchObject({ intent: 'accept', plain_yes: true, source: 'whatsapp_button', handled_at: null });
  });

  it('[standin:media] a photo is downloaded through the hardened source from the stand-in\'s short-lived address, scanned and kept sealed', async () => {
    const r = await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, type: 'image', file: 'photo', caption: 'Our cargo' });
    await work();
    expect(await one(`SELECT w.status, w.kind, w.size FROM wa_media w JOIN wa_message m ON m.id = w.message_id WHERE m.wamid = $1`, [r.wamid])).toMatchObject({ status: 'stored', kind: 'image' });
  });

  it('[standin:window-race] a reply MARSA thinks is inside the window but Meta does not: accepted, then failed by Meta\'s status (131047), and shown failed', async () => {
    const party = await one(`SELECT id FROM wa_party WHERE number_hmac = $1`, [numberHmac(BUYER)]);
    await st.window(CUST.phoneNumberId, BUYER, Date.now() - 25 * 3_600_000);   // at Meta the window has just closed
    const r = await call('POST', `/inbox/whatsapp/chats/${party.id}/reply`, omar, { text: 'Thank you, we will revert.', rfq: rfqId });
    expect(r.status, r.text).toBe(200);
    const out = (await st.outbox({ to: BUYER })).at(-1)!;
    expect(out.failed).toBe(131047);
    await wait(600);
    expect(await one(`SELECT status, error FROM wa_message WHERE wamid = $1`, [out.wamid])).toMatchObject({ status: 'failed', error: expect.stringMatching(/^131047/) });
  });

  it('[standin:template] outside the window only the approved template goes, checked by Meta: the parameters as the record has them', async () => {
    const party = await one(`SELECT id FROM wa_party WHERE number_hmac = $1`, [numberHmac(BUYER)]);
    await sql((tx) => tx.query(`UPDATE wa_party SET last_inbound_at = now() - interval '30 hours' WHERE id = $1`, [party.id]));
    expect((await call('POST', `/inbox/whatsapp/parties/${party.id}/opt-in`, omar, { source: 'in_writing' })).status).toBe(200);
    const nd = (await call('POST', `/inbox/whatsapp/rfqs/${rfqId}/need-details`, omar)).json.draft;
    const r = await call('POST', `/rfqs/${rfqId}/messages/${nd.id}/send`, omar, { content_hash: nd.hash });
    expect(r.status, r.text).toBe(200);
    expect(r.json.as).toBe('template');
    const out = (await st.outbox({ to: BUYER })).at(-1)!;
    const ref = (await one(`SELECT reference FROM rfq WHERE id = $1`, [rfqId])).reference;
    expect(out).toMatchObject({ type: 'template', failed: null, template: { name: 'spot_need_details', language: 'en', category: 'UTILITY', params: [ref] }, text: `About your request ${ref}: we need a few details to quote. Please reply here.` });
  });

  it('[standin:switch-off] Meta re-classifies a template as Marketing: it is held and not sent; an account restriction stops every template; only the Admin lifts either', async () => {
    const nd = async () => (await call('POST', `/inbox/whatsapp/rfqs/${rfqId}/need-details`, omar)).json.draft;
    const send = async () => { const d = await nd(); return call('POST', `/rfqs/${rfqId}/messages/${d.id}/send`, omar, { content_hash: d.hash }); };
    const before = (await st.outbox({ to: BUYER })).length;
    const w = await st.templates({ wabaId: CUST.wabaId, name: 'spot_need_details', category: 'MARKETING' });
    expect(w.webhooks.every((x) => x.status === 200)).toBe(true);
    expect((await send()).json.error.code).toBe('whatsapp_template_held');
    expect((await lineView('customer')).templates.find((t: { name: string }) => t.name === 'spot_need_details')).toMatchObject({ held: true, heldReason: 'reclassified', category: 'marketing', sendable: false });
    // Meta puts it back to Utility: still held until the Admin looks; a sync does not lift it either
    await st.templates({ wabaId: CUST.wabaId, name: 'spot_need_details', category: 'UTILITY' });
    expect((await call('POST', '/settings/whatsapp/sync', admin, { line: 'customer' })).status).toBe(200);
    expect((await send()).json.error.code).toBe('whatsapp_template_held');
    expect((await call('PATCH', '/settings/whatsapp', admin, { line: 'customer', release: ['spot_need_details'] })).status).toBe(200);
    // an account restriction: every template stops until the Admin allows them again
    expect((await st.account(CUST.phoneNumberId, 'ACCOUNT_RESTRICTION', 'RESTRICTED_BIZ_INITIATED_MESSAGING')).webhook.status).toBe(200);
    expect((await lineView('customer')).templatesAllowed).toBe(false);
    expect((await send()).json.error.code).toBe('whatsapp_templates_off');
    expect((await call('PATCH', '/settings/whatsapp', sara, { line: 'customer', allowTemplates: true })).status).toBe(403);
    expect((await call('PATCH', '/settings/whatsapp', admin, { line: 'customer', allowTemplates: true })).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await st.outbox({ to: BUYER })).length).toBe(before + 1);   // only the one the Admin allowed again
    // a RED quality rating found by a sync (no webhook) holds it too
    await st.templates({ wabaId: CUST.wabaId, name: 'spot_need_details', quality: 'RED', notify: false });
    expect((await call('POST', '/settings/whatsapp/sync', admin, { line: 'customer' })).json.synced.held).toEqual(['spot_need_details']);
    expect((await send()).json.error.code).toBe('whatsapp_template_held');
  });
});

describe('the staff line against the stand-in', () => {
  it('[standin:staff] a coordinator links with the one-time code; asks a question and confirms the act by button; an alert copy arrives, in the window as words and outside it as the approved template', async () => {
    const code = (await call('POST', '/me/whatsapp/link-code', sara)).json.code as string;
    // an unlinked number gets nothing back
    await st.inbound({ phoneNumberId: STAFF.phoneNumberId, from: '97455579999', text: 'hello?' });
    expect(await st.outbox({ to: '97455579999' })).toEqual([]);
    expect((await st.inbound({ phoneNumberId: STAFF.phoneNumberId, from: SARA_PHONE, text: `link ${code}` })).webhook.status).toBe(200);
    const linked = await st.outbox({ to: SARA_PHONE });
    expect(linked.at(-2)).toMatchObject({ type: 'text', text: expect.stringMatching(/^Linked to MARSA Spot as Sara Coordinator/) });
    // round 5.0 (decision 51): then the first update question, asked once, with its quick replies
    const ask = linked.at(-1)!;
    expect(ask.type).toBe('interactive');
    expect(ask.buttons.map((b) => b.id)).toEqual(['ask:rfq_new:on', 'ask:rfq_new:off', 'ask:rfq_new:rest']);
    // a question: the planner proposes a claim, which comes as a confirm button; nothing happens before the press
    const free = await sql(async (tx) => {
      const r = (await tx.query(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id) VALUES (app_current_tenant(), 'RFQ-2026-7701', NULL, NULL) RETURNING id`)).rows[0].id as string;
      await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_text, dest_text) VALUES (app_current_tenant(), $1, 1, 'FCL', 'Shanghai', 'Doha')`, [r]);
      return r;
    });
    planned = { calls: [{ tool: 'propose_claim', args: [{ name: 'ref', value: 'RFQ-2026-7701' }] }], none: '' };
    await st.inbound({ phoneNumberId: STAFF.phoneNumberId, from: SARA_PHONE, text: 'claim RFQ-2026-7701' });
    const card = (await st.outbox({ to: SARA_PHONE })).at(-1)!;
    expect(card.type).toBe('interactive');
    expect(card.buttons[0]!.id).toMatch(/^press:[0-9a-f-]{36}:confirm$/);
    expect((await one(`SELECT assignee_id FROM rfq WHERE id = $1`, [free])).assignee_id).toBeNull();
    await st.inbound({ phoneNumberId: STAFF.phoneNumberId, from: SARA_PHONE, type: 'interactive', buttonId: card.buttons[0]!.id, title: card.buttons[0]!.title, context: card.wamid });
    expect((await one(`SELECT assignee_id FROM rfq WHERE id = $1`, [free])).assignee_id).toBe(sara.id);
    expect((await st.outbox({ to: SARA_PHONE })).at(-1)!.text).toBe('Done.');
    // an alert copy: answered "on" from the phone (the question asked after the link), raised, sent by the worker's dispatcher through the staff door to the stand-in
    await st.inbound({ phoneNumberId: STAFF.phoneNumberId, from: SARA_PHONE, type: 'interactive', buttonId: ask.buttons[0]!.id, title: ask.buttons[0]!.title, context: ask.wamid });   // "Yes, send it"
    expect(await one(`SELECT value FROM user_choice WHERE user_id = $1 AND key = 'wa_alert_rfq_new'`, [sara.id])).toMatchObject({ value: 'on' });
    await wait(5);
    const alert = (ref: string, id: string) => sql((tx) => tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'rfq_new', $2, $3)`, [sara.id, id, `${ref}: an alert row with a Name and USD 5,000`]));
    await alert('RFQ-2026-7701', free);
    await sql((tx) => dispatchStaff(tx, new GraphStaffTransport(), new Date()));
    expect((await st.outbox({ to: SARA_PHONE })).at(-1)).toMatchObject({ type: 'text', text: `RFQ RFQ-2026-7701 is now yours in MARSA Spot. Open MARSA Spot to start on it.\nhttps://spot.example/inbox?rfq=${free}` });
    // outside her window: the approved staff template, with the reference only (Meta checks the parameter count)
    const r2 = await sql(async (tx) => (await tx.query(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id) VALUES (app_current_tenant(), 'RFQ-2026-7702', $1, $1) RETURNING id`, [sara.id])).rows[0].id as string);
    await sql((tx) => tx.query(`UPDATE whatsapp_identity SET last_inbound_at = now() - interval '2 days' WHERE user_id = $1`, [sara.id]));
    await wait(5);
    await alert('RFQ-2026-7702', r2);
    await sql((tx) => dispatchStaff(tx, new GraphStaffTransport(), new Date(Date.now() + 61 * 60_000)));
    const t = (await st.outbox({ to: SARA_PHONE })).at(-1)!;
    expect(t).toMatchObject({ type: 'template', failed: null, template: { name: 'spot_rfq_new', params: ['RFQ-2026-7702'], category: 'UTILITY' }, text: 'RFQ RFQ-2026-7702 is now yours in MARSA Spot. Open MARSA Spot to start on it.' });
    expect(JSON.stringify(await st.outbox({ phoneNumberId: STAFF.phoneNumberId }))).not.toMatch(/a Name|5,000/);
    // nothing of the staff line ever went to a customer number, nor anything of the customer line to a staff number
    expect((await st.outbox({ phoneNumberId: STAFF.phoneNumberId })).every((m) => m.to !== BUYER)).toBe(true);
    expect((await st.outbox({ phoneNumberId: CUST.phoneNumberId })).every((m) => m.to !== SARA_PHONE)).toBe(true);
  });
});

describe('a changed token or account is unproven until the next sync (W3 4.5)', () => {
  it('[standin:resync] a new access token marks the line pending: nothing is sent on it until Meta answers a sync; another account switches the line off and its templates to pending', async () => {
    const party = await one(`SELECT id FROM wa_party WHERE number_hmac = $1`, [numberHmac(BUYER)]);
    await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, text: 'Any news?' });   // the window is open
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'customer', accessToken: CUST.accessToken })).status).toBe(200);
    expect(await lineView('customer')).toMatchObject({ status: 'pending', enabled: true });   // still on: it keeps receiving
    const before = (await st.outbox({ to: BUYER })).length;
    expect((await call('POST', `/inbox/whatsapp/chats/${party.id}/reply`, omar, { text: 'One moment please.' })).json.error.code).toBe('not_configured');
    const optIn = await one(`SELECT opt_in_at, opt_in_source, opt_in_by FROM wa_party WHERE id = $1`, [party.id]);
    // a photo while pending: the download waits and NO try is counted (a GET sends nothing); it is stored after the sync
    const photo = await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, type: 'image', file: 'photo' });
    for (let i = 0; i < 6; i++) await work();
    expect(await one(`SELECT w.status, w.tries FROM wa_media w JOIN wa_message m ON m.id = w.message_id WHERE m.wamid = $1`, [photo.wamid])).toMatchObject({ status: 'pending', tries: 0 });
    // a customer STOP while pending is applied at once
    await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, text: 'STOP' });
    expect((await one(`SELECT stopped_at FROM wa_party WHERE id = $1`, [party.id])).stopped_at).not.toBeNull();
    await st.inbound({ phoneNumberId: CUST.phoneNumberId, from: BUYER, text: 'Sorry, wrong button. Any news?', at: Date.now() + 2000 });   // they wrote again after the STOP: a person may answer
    // an account restriction while pending: the line stays 'pending' (the restriction is kept: templates stay off), and "Allow templates again" does not make it 'connected' without a sync
    await st.account(CUST.phoneNumberId, 'ACCOUNT_RESTRICTION');
    expect(await lineView('customer')).toMatchObject({ status: 'pending', templatesAllowed: false });
    expect((await call('PATCH', '/settings/whatsapp', admin, { line: 'customer', allowTemplates: true })).status).toBe(200);
    expect(await lineView('customer')).toMatchObject({ status: 'pending', templatesAllowed: true });
    expect((await st.outbox({ to: BUYER })).length).toBe(before);
    // the staff line likewise: its door refuses before Meta
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'staff', accessToken: STAFF.accessToken })).status).toBe(200);
    const n = (await st.outbox({ to: SARA_PHONE })).length;
    await st.inbound({ phoneNumberId: STAFF.phoneNumberId, from: SARA_PHONE, text: 'STOP' });
    expect((await st.outbox({ to: SARA_PHONE })).length).toBe(n);
    expect(await one(`SELECT count(*)::int AS n FROM wa_staff_out WHERE reason = 'not_synced'`)).toMatchObject({ n: 1 });
    expect((await one(`SELECT stopped_at FROM whatsapp_identity WHERE user_id = $1`, [sara.id])).stopped_at).not.toBeNull();   // a staff STOP while pending still holds
    // a sync proves the token: sending works again
    for (const line of ['customer', 'staff'] as const) expect((await call('POST', '/settings/whatsapp/sync', admin, { line })).status).toBe(200);
    expect((await lineView('customer')).status).toBe('connected');
    expect(await one(`SELECT opt_in_at, opt_in_source, opt_in_by FROM wa_party WHERE id = $1`, [party.id])).toEqual(optIn);   // a sync leaves the opt-in as it was
    await work();
    expect(await one(`SELECT w.status FROM wa_media w JOIN wa_message m ON m.id = w.message_id WHERE m.wamid = $1`, [photo.wamid])).toMatchObject({ status: 'stored' });
    expect((await call('POST', `/inbox/whatsapp/chats/${party.id}/reply`, omar, { text: 'One moment please.' })).status).toBe(200);
    expect((await st.outbox({ to: BUYER })).length).toBe(before + 1);
    // another WhatsApp Business Account: like another number, the line goes off and its templates are pending until a sync
    expect((await call('PUT', '/settings/whatsapp/line', admin, { line: 'customer', wabaId: '8880009999' })).status).toBe(200);
    const v = await lineView('customer');
    expect(v).toMatchObject({ status: 'pending', enabled: false, wabaId: '8880009999' });
    expect(v.templates.every((t: { status: string; sendable: boolean }) => t.status === 'pending' && !t.sendable)).toBe(true);
    expect((await call('PATCH', '/settings/whatsapp', admin, { line: 'customer', enabled: true })).json.error.code).toBe('not_synced');
  });
  it('[standin:no-public-address] with no public address the screen shows no webhook address, and says why (in production only WA_WEBHOOK_BASE counts: whatsapp-webhook-base.unit.test.ts)', async () => {
    const was = { base: process.env.WA_WEBHOOK_BASE, api: process.env.API_URL };
    delete process.env.WA_WEBHOOK_BASE; delete process.env.API_URL;
    try { expect(await lineView('staff')).toMatchObject({ webhookUrl: null, webhookMissing: 'no_public_address' }); }
    finally { process.env.WA_WEBHOOK_BASE = was.base; if (was.api !== undefined) process.env.API_URL = was.api; }
    expect((await lineView('staff')).webhookUrl).toMatch(/\/webhooks\/whatsapp\//);
  });
});
