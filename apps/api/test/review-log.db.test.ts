// THE REVIEW LOG (learning, round L1; docs/plans/LEARNING.md section 2 and 3.1, docs/records/LEARNING-RECONCILE.md).
// One test per hook: the person's action through the real API route, then EXACTLY the rows it must leave. Then the properties of the log itself: tenancy, append-only, size, rollback, no mail that is not an RFQ,
// no row for a system actor, `seen` decided by the server, several answers in one request, and the accuracy report with its roles.
// The Send route uses the FAKE door (E2E_FAKE_SEND=1): nothing here talks to a mail server.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { recordReview, reviewAccuracy, sealedObjectStore } from '@spot/kernel';
import { pauseRfq } from '@spot/outcome/service';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { InboxNotFound, type MailReadPort } from '@spot/mail/inbox';
import type { MailItem } from '@spot/mail';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', tenant = '', tenantB = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, sara: Who, omar: Who;
let ownerB: Who, adminB: Who, saraB: Who, omarB: Who, minaB: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && (t.startsWith('{') || t.startsWith('[')) ? JSON.parse(t) : null, text: t, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sqlIn = <T>(t: string, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), t, fn);
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));

// ── the fake mailboxes (as in make-rfq-f2) ──
interface Held { id: string; subject: string; from: string; text: string }
const held = new Map<string, Held[]>();
const items = new Map<string, MailItem>();
const portOf = (mailboxId: string): MailReadPort => {
  const full = (m: Held) => ({ id: m.id, threadId: null, folderId: 'INBOX', subject: m.subject, from: { name: null, address: m.from }, preview: '', receivedAt: new Date().toISOString(), hasAttachments: false, read: true, flagged: false,
    to: [], cc: [], messageIdHeader: `<${m.id}@t>`, html: null, text: m.text, remoteImagesBlocked: 0, imagesShown: false, attachments: [] });
  return {
    provider: 'google', folders: async () => [{ id: 'INBOX', name: 'Inbox', kind: 'inbox' as const, unread: 0, total: 0 }],
    list: async () => ({ items: (held.get(mailboxId) ?? []).map(full), nextCursor: null }),
    message: async (id: string) => { const m = (held.get(mailboxId) ?? []).find((x) => x.id === id); if (!m) throw new InboxNotFound('gone'); return full(m); },
    conversation: async () => { throw new Error('not used'); }, attachment: async () => { throw new Error('not used'); }, findByMessageId: async () => null, changes: async () => ({ token: 't', newCount: 0, newest: [], unread: 0 }),
  } as MailReadPort;
};
const mailItem = (mailboxId: string, providerId: string, o: { subject: string; text: string; from: string }): MailItem => ({
  mailboxId, provider: 'google', providerId, messageId: `<${providerId}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: o.from, name: 'Buyer' }, replyTo: null, to: ['rfq@reviewlog.test'], cc: [], subject: o.subject, receivedAt: new Date(), text: o.text,
  attachments: [], rawHeaders: {}, senderCheck: { verified: true },
} as unknown as MailItem);
const reader = { id: 'fake', failures: 0, async readJson(t: { name: string; text: string }) {
  if (t.name !== 'enquiry') return null;
  const b = { is_enquiry: false, customer_name: '', contact_name: '', contact_email: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0, weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'likely', unsure_fields: [] };
  return /Shanghai/.test(t.text) ? { ...b, is_enquiry: true, mode: 'FCL', origin: 'Shanghai', destination: 'Doha', container_type: '40HC', container_count: 1, goods: 'tiles' } : b;
} };

const PLACES = [['CNSHA', 'CN', 'Shanghai', '1-------'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['QADOH', 'QA', 'Doha', '1--45---'], ['CNSGH', 'CN', 'Shanghai', '12345---']] as const;
beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  const app = await createApp({
    db: appDb(), now: () => new Date(), reader: reader as never, files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never },
    readAttachment: async () => ({ text: '', scanned: false }),
    fetchOriginal: async (_db, mb, ref) => items.get(`${mb}:${ref}`) ?? null,
    inbox: { withPort: (async (_db: unknown, mailboxId: string, _o: unknown, run: (p: MailReadPort) => Promise<unknown>) => run(portOf(mailboxId))) as never, manage: async () => undefined },
  });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Review Log Freight', country: 'QA', ownerEmail: 'owner@reviewlog.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@reviewlog.test');
  admin = await signIn(c.adminEmail);
  expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).status).toBe(200);   // the Owner SETS a default markup (a new company has none: MARSA supplies no figure)
  for (const [email, name, role] of [['sara@reviewlog.test', 'Sara Coordinator', 'coordinator'], ['omar@reviewlog.test', 'Omar Coordinator', 'coordinator'], ['mina@reviewlog.test', 'Mina Manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    const w = await signIn(email);
    if (email.startsWith('sara')) sara = w; else if (email.startsWith('omar')) omar = w;
  }
  // the second company
  const b = await bootCompany(appDb(), { name: 'Review Log Other Freight', country: 'QA', ownerEmail: 'owner@reviewlog-b.test' });
  tenantB = b.tenantId;
  await acceptInvite(appDb(), b.inviteToken, 'Bea Owner', PW);
  ownerB = await signIn('owner@reviewlog-b.test');
  adminB = await signIn(b.adminEmail);
  for (const [email, name, role] of [['sara@reviewlog-b.test', 'Sara B', 'coordinator'], ['omar@reviewlog-b.test', 'Omar B', 'coordinator'], ['mina@reviewlog-b.test', 'Mina B', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenantB, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    const w = await signIn(email);
    if (email.startsWith('sara')) saraB = w; else if (email.startsWith('omar')) omarB = w; else minaB = w;
  }
  await sql(async (q) => {
    await q(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@reviewlog.test', true)`, [sara.id]);
    await q(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'common', 'google', 'rfq@reviewlog.test', false)`, [owner.id]);
  });
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  for (const t of [tenant, tenantB]) await sqlIn(t, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

let n = 0;
const uniq = () => `${Date.now().toString(36)}${++n}`;
const form = (extra: Record<string, unknown> = {}) => {
  const u = uniq();
  return {
    customer: { name: `Log Trading ${u}`, email: `ahmed@log-${u}.test`, contactName: 'Ahmed' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
  };
};
const LINE = '2 x 40HC tiles from Shanghai to Hamad FOB';
const imageRead = { fields: { origin: { evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }, destination: { evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }, goods: { evidence: LINE, filename: 'photo.jpg' }, incoterm: { evidence: LINE } } };
const newPartner = async (label: string) => (await sql((q) => q(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:test') RETURNING id`, [`${label} ${uniq()}`, `${label.toLowerCase()}${uniq()}`, `${label.toLowerCase()}-${uniq()}@partner.test`]))).rows[0]!.id as string;
const newRfq = async (who: Who = sara, body: Record<string, unknown> = form()) => { const r = await call('POST', '/rfqs', who, body); expect(r.status, r.text).toBeLessThan(300); return r.json.id as string; };

interface Row { id: number; kind: string; field: string | null; user_id: string; via: string; rfq_id: string | null; ctx_type: string | null; ctx_id: string | null; system_answer: any; person_answer: any; agreed: boolean | null; seen: boolean; evidence: string | null }
const COLS = 'id, kind, field, user_id, via, rfq_id, ctx_type, ctx_id, system_answer, person_answer, agreed, seen, evidence';
/** The rows of one RFQ, oldest first. */
const rowsOf = (rfqId: string, kind?: string): Promise<Row[]> => sql(async (q) => (await q(`SELECT ${COLS} FROM review_log WHERE rfq_id = $1 ${kind ? 'AND kind = $2' : ''} ORDER BY id`, kind ? [rfqId, kind] : [rfqId])).rows as Row[]);
const maxId = (): Promise<number> => sql(async (q) => Number((await q(`SELECT coalesce(max(id), 0) AS m FROM review_log`)).rows[0]!.m));
const since = (after: number, extra = ''): Promise<Row[]> => sql(async (q) => (await q(`SELECT ${COLS} FROM review_log WHERE id > $1 ${extra} ORDER BY id`, [after])).rows as Row[]);
const shape = (rows: Row[]) => rows.map((r) => `${r.kind}${r.field ? `:${r.field}` : ''}`);

/** An RFQ that needs every answer of "Check the request": name unconfirmed, address typed, fields read from an image, a possible duplicate hold. */
async function rfqNeedingEverything(read: Record<string, unknown> = imageRead, extra: Record<string, unknown> = {}): Promise<{ id: string; customerId: string; partner: string }> {
  const first = await newRfq();
  const id = await newRfq(sara, { ...form(), ...extra, imageRead: read });
  const partner = await newPartner('Seaway');
  const customerId = await sql(async (q) => {
    await q(`UPDATE rfq SET possible_duplicate_of = $2, hold_released_at = NULL WHERE id = $1`, [id, first]);
    const c = (await q(`SELECT customer_id FROM rfq WHERE id = $1`, [id])).rows[0]!.customer_id as string;
    await q(`UPDATE customer SET name_confirmed = false WHERE id = $1`, [c]);
    return c;
  });
  return { id, customerId, partner };
}
/** An RFQ with two typed quotes (Alpha 900, Beta 1100) and one read from an image (Img 1000, unconfirmed). The comparison is built. */
async function rfqForReview(opts: { withImage?: boolean; compare?: boolean } = {}) {
  const id = await newRfq();
  await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
  const quoteIds: Record<string, string> = {};
  const partners: Record<string, string> = {};
  for (const [name, amount] of [['Alpha', 900], ['Beta', 1100]] as const) {
    const p = (await call('POST', '/partners', sara, { name: `${name} Lines ${uniq()}`, emails: [`rates@${name.toLowerCase()}-${uniq()}.test`] })).json;
    const r = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency: 'USD', unit_amount: amount, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct' });
    expect(r.status, r.text).toBe(200);
    quoteIds[name] = r.json.quoteId; partners[name] = p.id;
  }
  if (opts.withImage) {
    const p = await newPartner('Img'); partners.Img = p;
    quoteIds.Img = (await sql((q) => q(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, total_amount, unit, transit_days, valid_until, routing, source, confidence, read_from_image, image_files)
      VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 1000, 'lump_sum', 25, '2099-01-01', 'direct', 'read', 'unsure', true, '[]') RETURNING id`, [id, p]))).rows[0]!.id as string;
  }
  let options: Array<Record<string, any>> = [];
  if (opts.compare !== false) { const run = await call('POST', `/rfqs/${id}/compare/run`, sara); expect(run.status, run.text).toBe(200); options = run.json.options; }
  return { id, quoteIds, partners, options };
}
const quotation = { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false };
const optionFor = (options: Array<Record<string, any>>, quoteId: string) => options.find((o) => (o.partnerQuoteIds as string[]).length === 1 && o.partnerQuoteIds[0] === quoteId)!;
/** An RFQ of sara's with a chosen, complete, eligible option (cost 1000), ready for a quotation and for Send. */
async function rfqWithOption(): Promise<string> {
  const id = await newRfq();
  expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);
  await sql(async (q) => {
    const o = (await q(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Some Partner'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [id])).rows[0]!.id;
    await q(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, o]);
  });
  return id;
}
const mailbox = async () => (await sql((q) => q(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [sara.id, `box-${uniq()}@reviewlog.test`]))).rows[0]!.id as string;
/** A stored Possible RFQ mark (sign codes only) for a mail of the fake mailbox. */
async function storedMark(box: string, ref: string, signs: string[], kind = 'other') {
  const ledger = (await sql((q) => q(`INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, received_at, provider_ref, outcome, reason) VALUES (app_current_tenant(), $1, $2, now(), $3, 'person', 'possible RFQ: sign_unsettled') RETURNING id`, [box, `k-${ref}`, ref]))).rows[0]!.id;
  await sql((q) => q(`INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, provider_ref, kind, received_at, reason, signs) VALUES (app_current_tenant(), $1, $2, $3, $4, now(), 'It needs a person.', $5)`, [ledger, box, ref, kind, signs]));
}
const SENDER = 'secret.sender@elsewhere-reviewlog.test', SUBJECT = 'SECRET-SUBJECT quote for tiles';

// ═══════════════════════════ (a) one test per hook ═══════════════════════════
describe('the hooks: each review point writes its own row(s), in the service, after the action', () => {
  it('[hook:place] POST /places/confirm: kind place, the LOCODE the person confirmed, the resolver\'s suggestion as the system answer', async () => {
    const before = await maxId();
    const r = await call('POST', '/places/confirm', sara, { written: 'Hamad Harbour', locode: 'QAHMD' });
    expect(r.status, r.text).toBe(200);
    const rows = await since(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'place', field: 'locode', user_id: sara.id, rfq_id: null, via: 'web', ctx_type: null, person_answer: 'QAHMD' });   // the screen sends no partner or customer today (ctx is optional in saveCompanyAlias)
    expect(rows[0]!.seen).toBe(rows[0]!.system_answer !== null);
    expect(rows[0]!.agreed).toBe(rows[0]!.system_answer === null ? null : rows[0]!.system_answer === 'QAHMD');
    // the Settings list is a manual entry, not a review
    const mid = await maxId();
    expect((await call('POST', '/settings/aliases', sara, { written: 'Another harbour', locode: 'QAHMD' })).status).toBe(201);
    expect(await since(mid)).toHaveLength(0);
  });

  it('[hook:place] the place rows carry the context the SERVER worked out: a lane place of an RFQ has the RFQ and its customer, a quote\'s stop-short place has the RFQ and the quote\'s partner, company level has none; the body never carries an id', async () => {
    const id = await newRfq();
    const customer = (await sql((q) => q(`SELECT customer_id FROM rfq WHERE id = $1`, [id]))).rows[0]!.customer_id as string;
    const p = await newPartner('Stopper');
    const qid = (await sql((q) => q(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, total_amount, unit, valid_until, routing, source, confidence)
      VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 1000, 'lump_sum', '2099-01-01', 'direct', 'read', 'unsure') RETURNING id`, [id, p]))).rows[0]!.id as string;
    // a lane place of the RFQ
    let before = await maxId();
    let r = await call('POST', `/rfqs/${id}/places/confirm`, sara, { written: `Lane Harbour ${uniq()}`, locode: 'QAHMD' });
    expect(r.status, r.text).toBe(200);
    let rows = await since(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'place', field: 'locode', user_id: sara.id, rfq_id: id, ctx_type: 'customer', ctx_id: customer, via: 'web', person_answer: 'QAHMD' });
    // a quote's stop-short (coverage) place: the partner of that quote
    before = await maxId();
    r = await call('POST', `/rfqs/${id}/quotes/${qid}/places/confirm`, sara, { written: `Stop Harbour ${uniq()}`, locode: 'QAHMD' });
    expect(r.status, r.text).toBe(200);
    rows = await since(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'place', rfq_id: id, ctx_type: 'partner', ctx_id: p, person_answer: 'QAHMD' });
    // no RFQ: none
    before = await maxId();
    expect((await call('POST', '/places/confirm', sara, { written: `Plain Harbour ${uniq()}`, locode: 'QAHMD' })).status).toBe(200);
    rows = await since(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'place', rfq_id: null, ctx_type: null, ctx_id: null });
    // the RFQ must be the person's, and the quote must be this RFQ's: nothing is written otherwise (404, never a row)
    const other = await newRfq(omar);
    before = await maxId();
    expect((await call('POST', `/rfqs/${other}/places/confirm`, sara, { written: `Nope ${uniq()}`, locode: 'QAHMD' })).status).toBe(404);
    expect((await call('POST', `/rfqs/${other}/quotes/${qid}/places/confirm`, omar, { written: `Nope ${uniq()}`, locode: 'QAHMD' })).status).toBe(404);   // a quote of another RFQ
    expect((await call('POST', `/rfqs/${id}/quotes/00000000-0000-4000-8000-000000000000/places/confirm`, sara, { written: `Nope ${uniq()}`, locode: 'QAHMD' })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/places/confirm`, sara, { written: `Bad ${uniq()}`, locode: 'XX' })).status).toBe(400);
    expect(await since(before)).toHaveLength(0);
  });

  it('[hook:customer_name] POST /rfqs/:id/customer-name: "this name is right" (agreed) and a corrected name (not agreed)', async () => {
    const a = await newRfq(), b = await newRfq();
    await sql(async (q) => { await q(`UPDATE customer SET name_confirmed = false WHERE id IN (SELECT customer_id FROM rfq WHERE id = ANY($1))`, [[a, b]]); });
    const nameA = (await sql((q) => q(`SELECT c.name FROM rfq r JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [a]))).rows[0]!.name as string;
    expect((await call('POST', `/rfqs/${a}/customer-name`, sara, {})).status).toBe(200);
    const ra = await rowsOf(a);
    expect(ra).toHaveLength(1);
    expect(ra[0]).toMatchObject({ kind: 'customer_name', field: 'name', user_id: sara.id, agreed: true, seen: true, ctx_type: 'customer', system_answer: nameA, person_answer: nameA });
    expect((await call('POST', `/rfqs/${b}/customer-name`, sara, { name: `Corrected Name ${uniq()}` })).status).toBe(200);
    const rb = await rowsOf(b);
    expect(rb).toHaveLength(1);
    expect(rb[0]).toMatchObject({ kind: 'customer_name', agreed: false, seen: true });
    expect(rb[0]!.person_answer).toMatch(/^Corrected Name/);
  });

  it('[hook:customer_address] POST /rfqs/:id/customer-address/confirm', async () => {
    const id = await newRfq();
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'customer_address', field: 'address', user_id: sara.id, agreed: true, seen: true, ctx_type: 'customer' });
    expect(JSON.stringify(rows[0])).not.toMatch(/@/);   // the address itself is not in the row
  });

  it('[hook:customer_pick] POST /rfqs/:id/customer (pickCustomer in the intake service): the customer, and the contact when one was chosen; an unknown customer leaves nothing', async () => {
    const id = await newRfq();
    const old = (await sql((q) => q(`SELECT customer_id FROM rfq WHERE id = $1`, [id]))).rows[0]!.customer_id as string;
    const other = (await call('POST', '/customers', sara, { name: `Pick Co ${uniq()}`, contacts: [{ name: 'Mona', email: `mona@pick-${uniq()}.test` }] })).json;
    expect((await call('POST', `/rfqs/${id}/customer`, sara, { customerId: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
    expect(await rowsOf(id)).toHaveLength(0);
    const contactId = (await sql((q) => q(`SELECT id FROM customer_contact WHERE customer_id = $1`, [other.id]))).rows[0]!.id as string;
    expect((await call('POST', `/rfqs/${id}/customer`, sara, { customerId: other.id, contactId })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['customer_pick:customer', 'customer_pick:contact']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, ctx_type: 'customer', ctx_id: other.id, system_answer: old, person_answer: other.id, agreed: false, seen: true });
    expect(rows[1]).toMatchObject({ person_answer: contactId });
  });

  it('[hook:possible_make_rfq] POST /inbox/:box/messages/:id/make-rfq on a stored Possible RFQ: the sign codes only, no sender, subject or text', async () => {
    const box = await mailbox();
    const text = 'Please quote 1 x 40HC from Shanghai to Doha tiles.';
    held.set(box, [{ id: 'mk-1', subject: SUBJECT, from: SENDER, text }]);
    items.set(`${box}:mk-1`, mailItem(box, 'mk-1', { subject: SUBJECT, text, from: SENDER }));
    await storedMark(box, 'mk-1', ['shipping_words']);
    const made = await call('POST', `/inbox/${box}/messages/mk-1/make-rfq`, sara);
    expect(made.status, made.text).toBe(200);
    const rows = await rowsOf(made.json.id);
    expect(shape(rows)).toEqual(['possible_make_rfq:make_rfq']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, ctx_type: 'mailbox', ctx_id: box, system_answer: ['other', 'shipping_words'], person_answer: 'rfq', agreed: false, seen: true });
    expect(JSON.stringify(rows[0])).not.toMatch(/secret|elsewhere|Shanghai|tiles/i);
  });

  it('[hook:possible_not_for_us] POST /inbox/:box/messages/:id/not-for-us and its undo (personal mailbox, and the common mailbox): sign codes only', async () => {
    const box = await mailbox();
    held.set(box, [{ id: 'nf-1', subject: SUBJECT, from: SENDER, text: 'SECRET-BODY' }]);
    await storedMark(box, 'nf-1', ['route', 'price_ask']);
    const before = await maxId();
    expect((await call('POST', `/inbox/${box}/messages/nf-1/not-for-us`, sara)).status).toBe(200);
    expect((await call('POST', `/inbox/${box}/messages/nf-1/not-for-us/undo`, sara)).status).toBe(200);
    const rows = await since(before);
    expect(shape(rows)).toEqual(['possible_not_for_us:not_for_us', 'possible_not_for_us:undo']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, rfq_id: null, ctx_type: 'mailbox', ctx_id: box, system_answer: ['other', 'route', 'price_ask'], person_answer: 'not_for_us', agreed: false, seen: true });
    expect(rows[1]).toMatchObject({ person_answer: 'undo' });
    expect(JSON.stringify(rows)).not.toMatch(/secret|elsewhere/i);
    // the common mailbox: the shared dismissal, any coordinator undoes it
    const common = (await sql((q) => q(`SELECT id FROM mailbox WHERE kind = 'common'`))).rows[0]!.id as string;
    held.set(common, [{ id: 'nf-2', subject: SUBJECT, from: SENDER, text: 'x' }]);
    await storedMark(common, 'nf-2', ['shipping_words']);
    const mid = await maxId();
    const nf = await call('POST', `/inbox/${common}/messages/nf-2/not-for-us`, sara); expect(nf.status, nf.text).toBe(200);
    expect((await call('POST', `/inbox/${common}/messages/nf-2/not-for-us/undo`, omar)).status).toBe(200);   // any coordinator undoes it
    const shared = await since(mid);
    expect(shared.map((r) => [r.kind, r.field, r.user_id])).toEqual([['possible_not_for_us', 'not_for_us', sara.id], ['possible_not_for_us', 'undo', omar.id]]);
  });

  it('[hook:partner_reply_link] POST /inbox/:box/messages/:id/link-rfq and the partner panel\'s not-for-us: ids only; the person\'s answer is the RFQ', async () => {
    const box = await mailbox();
    const rfq = await newRfq();
    const partner = await newPartner('Replier');
    const partnerMail = (await sql((q) => q(`SELECT emails[1] AS e FROM freight_partner WHERE id = $1`, [partner]))).rows[0]!.e as string;
    held.set(box, [{ id: 'pl-1', subject: SUBJECT, from: partnerMail, text: 'USD 1000 per container' }, { id: 'pl-2', subject: SUBJECT, from: partnerMail, text: 'unrelated' }]);
    items.set(`${box}:pl-1`, mailItem(box, 'pl-1', { subject: SUBJECT, text: 'USD 1000 per container', from: partnerMail }));
    await storedMark(box, 'pl-1', ['known_partner', 'partner_reply_unlinked']);
    await storedMark(box, 'pl-2', ['known_partner', 'partner_reply_unlinked']);
    const before = await maxId();
    const linked = await call('POST', `/inbox/${box}/messages/pl-1/link-rfq`, sara, { rfqId: rfq });
    expect(linked.status, linked.text).toBe(200);
    const rows = await rowsOf(rfq, 'partner_reply_link');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'linked', user_id: sara.id, ctx_type: 'partner', ctx_id: partner, person_answer: rfq, system_answer: null, agreed: null, seen: false });
    expect((await call('POST', `/inbox/${box}/messages/pl-2/not-for-us`, sara)).status).toBe(200);
    const all = await since(before, `AND kind = 'partner_reply_link'`);
    expect(all.map((r) => r.field)).toEqual(['linked', 'not_for_us']);
    expect(all[1]).toMatchObject({ ctx_type: 'mailbox', ctx_id: box, rfq_id: null, person_answer: 'not_for_us' });
    expect(JSON.stringify(all)).not.toMatch(/secret|USD 1000|unrelated/i);
  });

  it('[hook:assignment] POST /rfqs/:id/claim and /pass-on: system = how it was assigned', async () => {
    const id = await newRfq();
    await sql(async (q) => { await q(`UPDATE rfq SET assignee_id = NULL, assigned_how = NULL WHERE id = $1`, [id]); });
    expect((await call('POST', `/rfqs/${id}/claim`, sara)).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/pass-on`, sara, { toUserId: omar.id })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['assignment:claim', 'assignment:pass_on']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, system_answer: 'unassigned', person_answer: 'claimed', agreed: null });
    expect(rows[1]).toMatchObject({ user_id: sara.id, system_answer: 'claimed', person_answer: 'passed_on', agreed: false });
    // a refused claim (already held) leaves nothing
    const mid = await maxId();
    expect((await call('POST', `/rfqs/${id}/claim`, sara)).status).toBeGreaterThanOrEqual(400);
    expect(await since(mid)).toHaveLength(0);
  });

  it('[hook:quote_words] PATCH .../quotes/:qid: one row per changed WORDS field, the reader\'s value against the corrected one', async () => {
    const id = await newRfq();
    const partner = await newPartner('Wordy');
    const q = (await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1500, unit: 'per_container', routing: 'direct' })).json.quoteId as string;
    const mid = await maxId();
    const r = await call('PATCH', `/rfqs/${id}/sourcing/quotes/${q}`, sara, { currency: 'EUR', routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(r.status, r.text).toBe(200);
    const rows = await since(mid);
    expect(shape(rows)).toEqual(['quote_words:currency', 'quote_words:routing', 'quote_words:via_port']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, rfq_id: id, ctx_type: 'partner', ctx_id: partner, system_answer: 'USD', person_answer: 'EUR', agreed: false, seen: true });
    expect(rows[1]).toMatchObject({ system_answer: 'direct', person_answer: 'via_hub' });
    expect(rows[2]).toMatchObject({ system_answer: null, person_answer: 'Jebel Ali', agreed: null, seen: false });
    // nothing changed: no row
    const m2 = await maxId();
    expect((await call('PATCH', `/rfqs/${id}/sourcing/quotes/${q}`, sara, { currency: 'EUR' })).status).toBe(200);
    expect(await since(m2)).toHaveLength(0);
  });

  it('[hook:quote_figures] PATCH .../quotes/:qid: amounts, days and dates are quote_figures', async () => {
    const id = await newRfq();
    const partner = await newPartner('Figgy');
    const q = (await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1500, unit: 'per_container', transit_days: 20, valid_until: '2099-01-01' })).json.quoteId as string;
    const mid = await maxId();
    expect((await call('PATCH', `/rfqs/${id}/sourcing/quotes/${q}`, sara, { unit_amount: 1480, transit_days: 22, valid_until: '2099-02-01' })).status).toBe(200);
    const rows = await since(mid);
    expect(shape(rows)).toEqual(['quote_figures:unit_amount', 'quote_figures:transit_days', 'quote_figures:valid_until']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, ctx_type: 'partner', ctx_id: partner, system_answer: 1500, person_answer: 1480, agreed: false });
    expect(rows[2]).toMatchObject({ system_answer: '2099-01-01', person_answer: '2099-02-01' });
  });

  it('[hook:quote_by_hand] POST .../sourcing/quotes: a typed price (logged only)', async () => {
    const id = await newRfq();
    const partner = await newPartner('Hand');
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1500, unit: 'per_container' })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'quote_by_hand', field: null, user_id: sara.id, ctx_type: 'partner', ctx_id: partner, system_answer: null, agreed: null, seen: false, person_answer: { currency: 'USD', unit_amount: 1500, unit: 'per_container' } });
  });

  it('[hook:reply_option] POST .../replies/:rid/pick: the option the person picked (price-bearing, logged only); a refused pick leaves nothing', async () => {
    const id = await newRfq();
    const p = await newPartner('Picker');
    const note = JSON.stringify({ options: [{ currency: 'USD', unit_amount: 3.7, unit: 'per_container', label: '3.700' }, { currency: 'USD', unit_amount: 3700, unit: 'per_container', label: '3,700' }], why: 'two readings', reason: 'ambiguous_figure' });
    const rid = (await sql((q) => q(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, body, outcome, read_by, note) VALUES (app_current_tenant(), $1, $2, 'pasted', 'USD 3.700 per container', 'options', 'rules', $3) RETURNING id`, [id, p, note]))).rows[0]!.id as string;
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, { index: 9 })).status).toBe(400);
    expect(await rowsOf(id)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies/${rid}/pick`, sara, { index: 1 })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'reply_option', field: 'ambiguous_figure', user_id: sara.id, ctx_type: 'partner', ctx_id: p, system_answer: null, person_answer: { option: 1, currency: 'USD', unit_amount: 3700, unit: 'per_container' } });
  });

  it('[hook:coverage] POST /rfqs/:id/compare/choose: one row per coverage answer, the pre-answer (null when none) against the answer', async () => {
    const a = await rfqForReview();
    const opt = optionFor(a.options, a.quoteIds.Alpha!);
    expect((await call('POST', `/rfqs/${a.id}/compare/choose`, sara, { optionId: opt.id, coverage: { answer: 'yes' } })).status).toBe(200);
    const rows = await rowsOf(a.id, 'coverage');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'covers_destination', user_id: sara.id, ctx_type: 'partner', ctx_id: a.partners.Alpha, system_answer: 'yes', person_answer: 'yes', agreed: true, seen: true });
  });

  it('[hook:option_choice] compare/choose: the suggested option against the chosen one (price-bearing, logged only)', async () => {
    const a = await rfqForReview();
    const cmp = (await call('GET', `/rfqs/${a.id}/compare`, sara)).json;
    const suggested = (cmp.options as Array<Record<string, any>>).find((o) => o.suggested)?.id ?? null;
    const other = (cmp.options as Array<Record<string, any>>).find((o) => o.id !== suggested)!;
    expect((await call('POST', `/rfqs/${a.id}/compare/choose`, sara, { optionId: other.id, coverage: { answer: 'yes' } })).status).toBe(200);
    const rows = await rowsOf(a.id, 'option_choice');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: null, user_id: sara.id, system_answer: suggested, person_answer: other.id, agreed: suggested === null ? null : false, seen: suggested !== null });
  });

  it('[hook:incomplete_ack] compare/choose of an incomplete option: the components the person acknowledged; a complete option writes none', async () => {
    const b = await rfqForReview();
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [b.id]); });
    const options = (await call('POST', `/rfqs/${b.id}/compare/run`, sara)).json.options as Array<Record<string, any>>;
    const inc = options.find((o) => !o.complete)!;
    const base = (await rowsOf(b.id)).length;   // the two typed quotes of the fixture
    expect((await call('POST', `/rfqs/${b.id}/compare/choose`, sara, { optionId: inc.id, coverage: { answer: 'yes' } })).status).toBe(422);   // not acknowledged: refused, and nothing written
    expect(await rowsOf(b.id)).toHaveLength(base);
    expect((await call('POST', `/rfqs/${b.id}/compare/choose`, sara, { optionId: inc.id, coverage: { answer: 'yes' }, acknowledgedReasons: ['destination'] })).status).toBe(200);
    const rows = await rowsOf(b.id, 'incomplete_ack');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: sara.id, system_answer: null, person_answer: ['destination'], agreed: null });
    const c = await rfqForReview();
    expect((await call('POST', `/rfqs/${c.id}/compare/choose`, sara, { optionId: c.options[0]!.id, coverage: { answer: 'yes' } })).status).toBe(200);
    expect(await rowsOf(c.id, 'incomplete_ack')).toHaveLength(0);
  });

  it('[hook:second_lane] POST /rfqs/:id/reviews/:rid/answer', async () => {
    const id = await newRfq();
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
    const p = (await call('POST', '/partners', sara, { name: `Short Lines ${uniq()}`, emails: [`rates@short-${uniq()}.test`] })).json;
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency: 'USD', unit_amount: 800, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct', coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'rate to Jebel Ali only' } })).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).status).toBe(200);
    const review = (await call('GET', `/rfqs/${id}/lanes-review`, sara)).json.reviews[0];
    const mid = await maxId();
    expect((await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'maybe' })).status).toBe(400);
    expect(await since(mid)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'one_lane_enough' })).status).toBe(200);
    const rows = await rowsOf(id, 'second_lane');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'price_stops_short', user_id: sara.id, ctx_type: 'partner', ctx_id: p.id, system_answer: null, person_answer: 'one_lane_enough', agreed: null, seen: false });
  });

  it('[hook:markup] POST /rfqs/:id/quotation: the suggested percent against the one used (logged only)', async () => {
    const id = await rfqWithOption();
    const mid = await maxId();
    expect((await call('POST', `/rfqs/${id}/quotation`, sara, { language: 'en' })).status).toBe(400);   // the margin is never defaulted: refused, nothing written
    expect(await since(mid)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 15, language: 'en', showRouting: false })).status).toBe(200);
    const rows = await rowsOf(id, 'markup');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'draft', user_id: sara.id, ctx_type: 'customer', system_answer: 12, person_answer: 15, agreed: false, seen: true });
  });

  it('[hook:duplicate_hold] POST /rfqs/:id/release-hold', async () => {
    const { id } = await rfqNeedingEverything();
    expect((await call('POST', `/rfqs/${id}/release-hold`, sara, { note: 'no' })).status).toBe(400);
    expect(await rowsOf(id)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${id}/release-hold`, sara, { note: 'Not a duplicate: a different shipment' })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'duplicate_hold', user_id: sara.id, ctx_type: 'customer', system_answer: 'possible_duplicate', person_answer: 'not_duplicate', agreed: false, seen: true });
    expect(JSON.stringify(rows[0])).not.toMatch(/different shipment/);   // the note is not in the row
  });

  it('[hook:image_words] POST /rfqs/:id/confirm-image: one row per word field read; the edited one is not agreed', async () => {
    const { id } = await rfqNeedingEverything();
    expect((await call('POST', `/rfqs/${id}/confirm-image`, sara, { fields: { goods: 'Marble tiles' } })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['image_words:origin', 'image_words:destination', 'image_words:goods', 'image_words:incoterm']);
    expect(rows.map((r) => r.agreed)).toEqual([true, true, false, true]);
    expect(rows[2]).toMatchObject({ user_id: sara.id, system_answer: 'Tiles', person_answer: 'Marble tiles', seen: true, evidence: LINE });
    expect(rows[0]).toMatchObject({ system_answer: 'Shanghai', person_answer: 'Shanghai' });
  });

  it('[hook:image_figures] POST /rfqs/:id/confirm-image (numbers and dates) and POST .../quotes/:qid/confirm-image (the quote\'s figures)', async () => {
    const { id } = await rfqNeedingEverything({ fields: { weight_kg: { evidence: 'Weight 24000 kg' }, ready_date: { evidence: 'ready 2099-03-01' } } }, { cargo: { goods: 'Tiles', weightKg: '24000', readyDate: '2099-03-01' } });
    expect((await call('POST', `/rfqs/${id}/confirm-image`, sara, { fields: { weight_kg: 23000 } })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['image_figures:weight_kg', 'image_figures:ready_date']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, system_answer: 24000, person_answer: 23000, agreed: false });
    expect(rows[1]).toMatchObject({ system_answer: '2099-03-01', person_answer: '2099-03-01', agreed: true });
    // the quote read from an image
    const a = await rfqForReview({ withImage: true, compare: false });
    const mid = await maxId();
    expect((await call('POST', `/rfqs/${a.id}/sourcing/quotes/${a.quoteIds.Img}/confirm-image`, sara, { figures: { unit_amount: 800 } })).status).toBe(200);
    const q = await since(mid);
    expect(shape(q)).toEqual(['image_words:currency', 'image_words:unit', 'image_figures:unit_amount', 'image_figures:transit_days', 'image_figures:valid_until']);
    expect(q.map((r) => r.agreed)).toEqual([true, true, false, true, true]);
    expect(q[2]).toMatchObject({ user_id: sara.id, rfq_id: a.id, ctx_type: 'partner', ctx_id: a.partners.Img, system_answer: 1000, person_answer: 800 });
  });

  it('[hook:sanctions_decision] POST /sanctions/hits/:id/decide (the named reviewer): codes only, no party name; a refusal leaves nothing', async () => {
    const CSV = 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,individual,Mohammed Al Rashid,محمد الراشد,Abu Rashid,QA,1970-01-01,P1234567,SYNTHETIC test entry\n';
    expect((await call('POST', '/sanctions/lists/import', admin, { name: 'Gulf Watch', format: 'csv', content: CSV, listDate: '2026-11-10' })).status).toBe(200);
    expect((await call('PATCH', `/sanctions/reviewers/${omar.id}`, owner, { sanctionsReviewer: true })).status).toBe(200);
    const id = await newRfq(sara, { ...form(), customer: { name: 'Mohammed Al Rashid Trading', email: `ops@rashid-${uniq()}.test`, contactName: 'Ahmed' } });
    expect((await call('POST', `/rfqs/${id}/sanctions/screen`, sara)).status).toBe(200);
    const hit = (await call('GET', `/rfqs/${id}/sanctions`, sara)).json.openHits[0];
    const mid = await maxId();
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, omar, { decision: 'not_same', note: 'short' })).status).toBe(400);
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, sara, { decision: 'not_same', note: 'Not allowed to decide.' })).status).toBe(403);
    expect(await since(mid)).toHaveLength(0);
    expect((await call('POST', `/sanctions/hits/${hit.id}/decide`, omar, { decision: 'not_same', note: 'Different person: checked.' })).status).toBe(200);
    const rows = await rowsOf(id, 'sanctions_decision');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: omar.id, system_answer: 'possible_match', person_answer: 'not_same', agreed: false, seen: true });
    expect(JSON.stringify(rows[0])).not.toMatch(/Rashid|Different person/);
  });

  it('[hook:send] POST /rfqs/:id/messages/:mid/send (a message the product prepared): one row; a refused send writes none', async () => {
    const id = await rfqWithOption();
    const d = await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: true });
    expect(d.status, d.text).toBe(200);
    const mid = await maxId();
    const stale = await call('POST', `/rfqs/${id}/messages/${d.json.messageId}/send`, sara, { content_hash: 'f'.repeat(64) });
    expect(stale.status).toBeGreaterThanOrEqual(400);
    expect((await since(mid)).filter((r) => r.kind === 'send')).toHaveLength(0);
    const ok = await call('POST', `/rfqs/${id}/messages/${d.json.messageId}/send`, sara, { content_hash: d.json.draft.hash });
    expect(ok.status, ok.text).toBe(200);
    const rows = await rowsOf(id, 'send');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'quotation', user_id: sara.id, system_answer: null, person_answer: 'sent', agreed: null, seen: false });
  });

  it('[hook:quote_lanes] POST .../quotes/:qid/lanes: the lane(s) the person said a price covers', async () => {
    const id = await newRfq();
    const truck = { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1, truckType: 'Box' } };
    expect((await call('POST', `/rfqs/${id}/lanes`, sara, truck)).status).toBe(201);
    const lanes = (await sql((q) => q(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id]))).rows.map((r) => r.id as string);
    const p = await newPartner('Laner');
    const qid = (await sql((q) => q(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, total_amount, unit, valid_until, routing, source, confidence, needs_lane)
      VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 1000, 'lump_sum', '2099-01-01', 'direct', 'read', 'unsure', true) RETURNING id`, [id, p]))).rows[0]!.id as string;
    const mid = await maxId();
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes/${qid}/lanes`, sara, { laneIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBeGreaterThanOrEqual(400);
    expect(await since(mid)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes/${qid}/lanes`, sara, { laneIds: [lanes[0]!] })).status).toBe(200);
    const rows = await rowsOf(id, 'quote_lanes');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ field: 'lane_ids', user_id: sara.id, ctx_type: 'partner', ctx_id: p, system_answer: null, person_answer: [lanes[0]], agreed: null, seen: false });
  });

  it('[hook:customer_answer] handled, amendment apply / dismiss, cancellation confirm / resume', async () => {
    const seed = async (rfq: string, kind: 'change' | 'cancel') => sql(async (q) => {
      const a = (await q(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by) VALUES (app_current_tenant(), $1, $2, 'rules') RETURNING id`, [rfq, kind])).rows[0]!.id as string;
      const p = (await q(`INSERT INTO amendment_proposal (tenant_id, rfq_id, answer_id, kind, changes) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [rfq, a, kind, JSON.stringify(kind === 'change' ? { containers: { from: 2, to: 3 } } : {})])).rows[0]!.id as string;
      return { a, p };
    });
    const x = await newRfq(); const s1 = await seed(x, 'change');
    expect((await call('POST', `/rfqs/${x}/amendments/${s1.p}/apply`, sara, {})).status).toBe(200);
    const y = await newRfq(); const s2 = await seed(y, 'change');
    expect((await call('POST', `/rfqs/${y}/amendments/${s2.p}/dismiss`, sara, {})).status).toBe(200);
    expect((await call('POST', `/rfqs/${y}/answers/${s2.a}/handled`, sara, {})).status).toBe(409);   // dismiss already handled it: refused, no row
    const z = await newRfq(); const s3 = await seed(z, 'change');
    expect((await call('POST', `/rfqs/${z}/answers/${s3.a}/handled`, sara, {})).status).toBe(200);
    const c1 = await newRfq(); await sql(async (q) => { await q(`INSERT INTO amendment_proposal (tenant_id, rfq_id, kind) VALUES (app_current_tenant(), $1, 'cancel')`, [c1]); await q(`UPDATE rfq SET status = 'paused', paused_at = now(), paused_by = 'system:automation' WHERE id = $1`, [c1]); });
    const pid1 = (await sql((q) => q(`SELECT id FROM amendment_proposal WHERE rfq_id = $1`, [c1]))).rows[0]!.id as string;
    expect((await call('POST', `/rfqs/${c1}/cancellation/confirm`, sara, {})).status).toBe(200);
    const c2 = await newRfq(); await sql(async (q) => { await q(`INSERT INTO amendment_proposal (tenant_id, rfq_id, kind) VALUES (app_current_tenant(), $1, 'cancel')`, [c2]); await q(`UPDATE rfq SET status = 'paused', paused_at = now(), paused_by = 'system:automation' WHERE id = $1`, [c2]); });
    expect((await call('POST', `/rfqs/${c2}/cancellation/resume`, sara, {})).status).toBe(200);
    expect(pid1).toBeTruthy();
    expect(shape(await rowsOf(x))).toEqual(['customer_answer:amend_apply']);
    expect((await rowsOf(x))[0]).toMatchObject({ user_id: sara.id, system_answer: 'proposed_change', person_answer: 'applied', agreed: true, seen: true });
    expect(shape(await rowsOf(y))).toEqual(['customer_answer:amend_dismiss']);
    expect((await rowsOf(y))[0]).toMatchObject({ person_answer: 'dismissed', agreed: false });
    expect((await rowsOf(z))[0]).toMatchObject({ kind: 'customer_answer', field: 'handled', person_answer: 'handled', system_answer: null, seen: false });
    expect(shape(await rowsOf(c1, 'customer_answer'))).toEqual(['customer_answer:cancel_confirm']);
    expect(shape(await rowsOf(c2, 'customer_answer'))).toEqual(['customer_answer:cancel_resume']);
  });

  it('[hook:outcome] won / lost / pause / resume / reopen; a refused outcome leaves nothing', async () => {
    const id = await newRfq();
    const mid = await maxId();
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'lost' })).status).toBeGreaterThanOrEqual(400);   // a lost RFQ needs a reason
    expect(await since(mid)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${id}/pause`, sara, {})).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/resume`, sara)).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'lost', reason_code: 'price' })).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/reopen`, sara, {})).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'won' })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['outcome:pause', 'outcome:resume', 'outcome:lost', 'outcome:reopen', 'outcome:won']);
    expect(rows[2]).toMatchObject({ user_id: sara.id, system_answer: null, person_answer: { outcome: 'lost', reason: 'price' }, agreed: null, seen: false });
    expect(rows[3]!.person_answer).toEqual({ reopened: 'lost' });
  });

  it('[hook:parties] PUT /rfqs/:id/parties: one row per party changed or cleared; an unchanged party writes nothing', async () => {
    const id = await newRfq();
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { consignee: { name: 'Acme Imports LLC' } })).status).toBe(200);
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { consignee: { name: 'Acme Imports LLC' }, shipper: { name: 'Shanghai Tiles Co' } })).status).toBe(200);
    expect((await call('PUT', `/rfqs/${id}/parties`, sara, { consignee: null })).status).toBe(200);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['parties:consignee', 'parties:shipper', 'parties:consignee']);
    expect(rows[0]).toMatchObject({ user_id: sara.id, ctx_type: 'customer', system_answer: null, person_answer: 'Acme Imports LLC', agreed: null, seen: false });
    expect(rows[2]).toMatchObject({ system_answer: 'Acme Imports LLC', person_answer: null, agreed: false, seen: true });
  });
});

// ═══════════════════════════ (d) several answers in one request: one row per review, in order ═══════════════════════════
describe('merged screens: one row per underlying review, in order', () => {
  it('POST /rfqs/:id/check-request (name + address + image + release + start)', async () => {
    const { id, partner } = await rfqNeedingEverything();
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { start: { partnerIds: [partner] }, release: { note: 'Not a duplicate: a different shipment' }, image: { confirm: true, fields: { goods: 'Marble tiles' } }, address: { confirm: true }, name: { confirm: true } });
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toEqual(['name', 'address', 'image', 'release', 'start']);
    const rows = await rowsOf(id);
    expect(shape(rows)).toEqual(['customer_name:name', 'customer_address:address', 'image_words:origin', 'image_words:destination', 'image_words:goods', 'image_words:incoterm', 'duplicate_hold']);
    expect(new Set(rows.map((x) => x.user_id))).toEqual(new Set([sara.id]));
    expect(rows.map((x) => x.id)).toEqual([...rows.map((x) => x.id)].sort((a, b) => a - b));
  });

  it('POST /rfqs/:id/review-price (image figures, option with coverage and the tick, markup)', async () => {
    const a = await rfqForReview({ withImage: true });
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [a.id]); });
    await call('POST', `/rfqs/${a.id}/compare/run`, sara);
    const r = await call('POST', `/rfqs/${a.id}/review-price`, sara, { images: [{ quoteId: a.quoteIds.Img!, figures: { unit_amount: 900 } }], option: { quoteIds: [a.quoteIds.Img!] }, acknowledgedReasons: ['destination', 'destination:not_included'], coverage: { answer: 'yes' }, quotation });   // round 5.0: the image quote says nothing of the destination charges: the person answers (DESTINATION-CHARGES.md row Q2)
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toEqual(['images', 'option', 'quotation']);
    const rows = (await rowsOf(a.id)).filter((x) => x.kind !== 'quote_by_hand');   // the typed quotes of the fixture are their own rows
    expect(shape(rows)).toEqual(['image_words:currency', 'image_words:unit', 'image_figures:unit_amount', 'image_figures:transit_days', 'image_figures:valid_until', 'coverage:covers_destination', 'option_choice', 'incomplete_ack', 'markup:draft']);
    expect(rows[2]).toMatchObject({ agreed: false, system_answer: 1000, person_answer: 900 });
    expect(rows[8]).toMatchObject({ system_answer: 12, person_answer: 12.5 });
    expect(new Set(rows.map((x) => x.user_id))).toEqual(new Set([sara.id]));
  });
});

// ═══════════════════════════ (e) a rolled-back action writes no row ═══════════════════════════
describe('a refused or rolled-back request leaves no review row', () => {
  it('check-request refused at start: the rows of its earlier answers are rolled back too', async () => {
    const { id } = await rfqNeedingEverything();
    await sql(async (q) => { await q(`UPDATE rfq_lane SET origin_locode = NULL, origin_text = NULL WHERE rfq_id = $1`, [id]); });
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { name: { confirm: true }, address: { confirm: true }, image: { confirm: true }, release: { note: 'Not a duplicate' }, start: {} });
    expect(r.status, r.text).toBe(409);
    expect(r.json.error.params.answer).toBe('start');
    expect(await rowsOf(id)).toHaveLength(0);
  });

  it('review-price refused at the quotation (name not confirmed): the choice, the coverage and the image rows are rolled back', async () => {
    const c = await rfqForReview({ withImage: true });
    await sql(async (q) => { await q(`UPDATE customer SET name_confirmed = false WHERE id = (SELECT customer_id FROM rfq WHERE id = $1)`, [c.id]); });
    const base = (await rowsOf(c.id)).length;
    const r = await call('POST', `/rfqs/${c.id}/review-price`, sara, { images: [{ quoteId: c.quoteIds.Img!, figures: { unit_amount: 700 } }], option: { quoteIds: [c.quoteIds.Img!] }, coverage: { answer: 'yes' }, quotation });
    expect(r.status, r.text).toBe(409);
    expect(r.json.error).toMatchObject({ code: 'not_ready', params: { answer: 'quotation' } });
    expect(await rowsOf(c.id)).toHaveLength(base);
  });
});

// ═══════════════════════════ (b) tenants ═══════════════════════════
describe('a second company reads none of the first company\'s rows', () => {
  it('RLS: the rows of one company are invisible to the other, in SQL and in the accuracy report', async () => {
    const rfqB = await newRfq(saraB, { ...form() });
    expect((await call('POST', `/rfqs/${rfqB}/customer-address/confirm`, saraB)).status).toBe(200);
    const inA = (await sql((q) => q(`SELECT count(*)::int AS n FROM review_log`))).rows[0]!.n as number;
    expect(inA).toBeGreaterThan(20);
    const inB = (await sqlIn(tenantB, (tx) => tx.query(`SELECT kind, tenant_id FROM review_log`))).rows;
    expect(inB.map((r) => r.kind)).toEqual(['customer_address']);
    expect(new Set(inB.map((r) => r.tenant_id))).toEqual(new Set([tenantB]));
    expect((await sqlIn(tenantB, (tx) => tx.query(`SELECT 1 FROM review_log WHERE rfq_id IS NOT NULL AND rfq_id <> $1`, [rfqB]))).rowCount).toBe(0);
    const repA = (await call('GET', '/reports/accuracy', owner)).json, repB = (await call('GET', '/reports/accuracy', ownerB)).json;
    expect(repB.rows.map((r: { kind: string }) => r.kind)).toEqual(['customer_address']);
    expect(repA.rows.map((r: { kind: string }) => r.kind)).toContain('customer_name');
    // writing a row for the other company is refused by the table's own policy
    await expect(sqlIn(tenantB, (tx) => tx.query(`INSERT INTO review_log (tenant_id, kind, user_id) VALUES ($1, 'place', $2)`, [tenant, sara.id]))).rejects.toThrow();
  });
});

// ═══════════════════════════ (c) append-only ═══════════════════════════
describe('append-only: nobody changes or removes a review', () => {
  it('the app role cannot UPDATE, DELETE or TRUNCATE (no grant), and a trigger refuses even the table owner', async () => {
    for (const stmt of [`UPDATE review_log SET agreed = true`, `DELETE FROM review_log`, `TRUNCATE review_log`]) {
      await expect(sqlIn(tenant, (tx) => tx.query(stmt)), stmt).rejects.toThrow(/permission denied|append-only/i);
    }
    for (const stmt of [`UPDATE review_log SET agreed = true`, `DELETE FROM review_log`, `TRUNCATE review_log`]) {
      await expect(withTenant(ownerDb(), tenant, (tx) => tx.query(stmt)), `owner: ${stmt}`).rejects.toThrow(/append-only/);
    }
    expect((await sql((q) => q(`SELECT count(*)::int AS n FROM review_log`))).rows[0]!.n).toBeGreaterThan(0);
  });
});

// ═══════════════════════════ (f) size ═══════════════════════════
describe('no row holds more than 300 characters of text', () => {
  it('recordReview cuts every stored string to 300, and the table refuses a bigger evidence or answer on a direct INSERT', async () => {
    const big = 'M'.repeat(5000);
    const before = await maxId();
    await sqlIn(tenant, (tx) => recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'locode', systemAnswer: big, personAnswer: { a: big, list: [big, big], deep: { x: { y: { z: { w: big } } } } }, evidence: big }));
    const row = (await since(before))[0]!;
    expect(typeof row.system_answer).toBe('string');
    expect((row.system_answer as string).length).toBeLessThanOrEqual(300);
    expect(row.person_answer.a.length).toBeLessThanOrEqual(300);
    expect(row.person_answer.list.every((s: string) => s.length <= 300)).toBe(true);
    expect(row.evidence!.length).toBeLessThanOrEqual(300);
    const longest = (await sql((q) => q(`SELECT max(char_length(system_answer::text)) AS s, max(char_length(person_answer::text)) AS p, max(char_length(evidence)) AS e FROM review_log`))).rows[0]!;
    expect(Number(longest.s)).toBeLessThanOrEqual(1200);
    expect(Number(longest.p)).toBeLessThanOrEqual(1200);
    expect(Number(longest.e)).toBeLessThanOrEqual(300);
    const ins = (col: string, v: string) => sqlIn(tenant, (tx) => tx.query(`INSERT INTO review_log (tenant_id, kind, user_id, ${col}) VALUES (app_current_tenant(), 'place', $1, ${col === 'evidence' ? '$2' : '$2::jsonb'})`, [sara.id, v]));
    await expect(ins('evidence', 'x'.repeat(301))).rejects.toThrow(/check/i);
    await expect(ins('system_answer', JSON.stringify('x'.repeat(1300)))).rejects.toThrow(/check/i);
    await expect(ins('person_answer', JSON.stringify({ a: 'x'.repeat(1300) }))).rejects.toThrow(/check/i);
    await expect(ins('evidence', 'x'.repeat(300))).resolves.toBeTruthy();
  });
});

// ═══════════════════════════ (g) non-RFQ mail never reaches the log ═══════════════════════════
describe('mail that is not an RFQ, and mail the user wrote himself, leaves no row', () => {
  it('"Not for us" on a plain mail (no stored mark) writes no row; reading the list, the panel and the mail writes none; nothing of any sender or subject is in the log', async () => {
    const box = await mailbox();
    held.set(box, [{ id: 'plain-1', subject: 'Lunch on Thursday? SECRET-SUBJECT', from: 'friend@elsewhere-reviewlog.test', text: 'SECRET-BODY see you' }]);
    const mid = await maxId();
    expect((await call('GET', `/inbox/${box}/messages`, sara)).status).toBe(200);
    expect((await call('GET', `/inbox/panel?mailbox=${box}&message=plain-1`, sara)).status).toBeLessThan(500);
    expect((await call('GET', `/inbox/${box}/messages/plain-1`, sara)).status).toBe(200);
    expect((await call('POST', `/inbox/${box}/messages/plain-1/not-for-us`, sara)).status).toBe(200);
    expect((await call('POST', `/inbox/${box}/messages/plain-1/not-for-us/undo`, sara)).status).toBe(200);
    expect(await since(mid)).toHaveLength(0);
    // a Possible RFQ's row holds no sender, subject or text
    const all = (await sql((q) => q(`SELECT row_to_json(r)::text AS j FROM review_log r`))).rows.map((r) => r.j as string).join('\n');
    for (const secret of [SENDER, SUBJECT, 'SECRET-BODY', 'SECRET-SUBJECT', 'elsewhere-reviewlog', 'friend@']) expect(all, secret).not.toContain(secret);
    expect((await sql((q) => q(`SELECT count(*)::int AS n FROM review_log WHERE kind IN ('possible_not_for_us', 'possible_make_rfq') AND (evidence IS NOT NULL)`))).rows[0]!.n).toBe(0);
  });

  it('mail the user writes himself (decision 42) passes through no review point: no controller and no compose or send code writes the log, and the Send route logs only a product-prepared draft', async () => {
    const dir = join(__dirname, '../src/modules');
    const offenders: string[] = [];
    for (const m of readdirSync(dir)) for (const f of readdirSync(join(dir, m))) if (/controller\.ts$/.test(f) && /recordReview/.test(readFileSync(join(dir, m, f), 'utf8'))) offenders.push(`${m}/${f}`);
    expect(offenders, 'a controller writes the review log').toEqual([]);
    const compose = readFileSync(join(dir, 'inbox/compose.controller.ts'), 'utf8');
    expect(compose).not.toMatch(/recordSent|recordReview/);
  });
});

// ═══════════════════════════ (h) (i) the actor and `seen` ═══════════════════════════
describe('who is a reviewer, and who decides `seen`', () => {
  it('[h] a system:* actor writes no row, directly or through a service', async () => {
    const before = await maxId();
    const wrote = await sqlIn(tenant, (tx) => recordReview(tx, { kind: 'place', actor: 'system:intake', field: 'locode', systemAnswer: 'QAHMD', personAnswer: 'QAHMD' }));
    expect(wrote).toBe(false);
    for (const actor of ['system:automation', 'user:not-a-uuid', 'aqeel', '']) expect(await sqlIn(tenant, (tx) => recordReview(tx, { kind: 'place', actor, personAnswer: 'x' })), actor).toBe(false);
    const id = await newRfq();
    const m2 = await maxId();
    await sqlIn(tenant, (tx) => pauseRfq(tx, 'system:automation', id, { source: 'customer_cancellation' }));
    expect(await since(m2)).toHaveLength(0);
    expect((await since(before)).filter((r) => r.rfq_id === id)).toHaveLength(0);
  });

  it('[i] `seen` is decided by the server: true exactly when the system had an answer; a caller cannot pass it', async () => {
    const before = await maxId();
    await sqlIn(tenant, async (tx) => {
      await recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'a', systemAnswer: 'QAHMD', personAnswer: 'QAHMD' });
      await recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'b', systemAnswer: 'CNSHA', personAnswer: 'QAHMD' });
      await recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'c', personAnswer: 'QAHMD' });
      await recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'd', systemAnswer: null, personAnswer: 'QAHMD' });
      await recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'e', systemAnswer: 'CNSHA', personAnswer: 'QAHMD', seen: false } as never);
      await recordReview(tx, { kind: 'place', actor: `user:${sara.id}`, field: 'f', personAnswer: 'QAHMD', seen: true } as never);
    });
    const rows = await since(before);
    expect(rows.map((r) => [r.field, r.seen, r.agreed])).toEqual([['a', true, true], ['b', true, false], ['c', false, null], ['d', false, null], ['e', true, false], ['f', false, null]]);
    const unseen = (await sql((q) => q(`SELECT count(*)::int AS n FROM review_log WHERE seen AND system_answer IS NULL`))).rows[0]!.n;
    expect(unseen).toBe(0);
  });
});

// ═══════════════════════════ the accuracy report ═══════════════════════════
describe('reviewAccuracy and GET /reports/accuracy', () => {
  it('counts agreedSeen, agreedUnseen and corrected per kind; a coordinator\'s own counts see only their own rows and carry no bound', async () => {
    await sqlIn(tenantB, async (tx) => {
      const put = (user: string, kind: string, sys: unknown, person: unknown) => recordReview(tx, { kind: kind as never, actor: `user:${user}`, systemAnswer: sys, personAnswer: person });
      for (let i = 0; i < 3; i++) await put(saraB.id, 'coverage', 'yes', 'yes');          // agreed, seen
      await put(saraB.id, 'coverage', 'yes', 'no');                                       // corrected
      await put(saraB.id, 'coverage', null, 'yes');                                       // no system answer
      await put(omarB.id, 'coverage', 'no', 'no');                                        // another person's
      await put(omarB.id, 'coverage', 'yes', 'no');
      await tx.query(`INSERT INTO review_log (tenant_id, kind, user_id, system_answer, person_answer, agreed, seen) VALUES (app_current_tenant(), 'coverage', $1, '"yes"', '"yes"', true, false)`, [omarB.id]);   // agreed, not seen (answers withheld: a later round)
      await put(saraB.id, 'markup', 12, 12);
    });
    const all = await sqlIn(tenantB, (tx) => reviewAccuracy(tx));
    const cov = all.find((r) => r.kind === 'coverage')!;
    expect(cov).toMatchObject({ reviews: 8, withSystemAnswer: 7, agreedSeen: 4, agreedUnseen: 1, corrected: 2 });
    expect(cov.upperBound95).toBeGreaterThan(2 / 7);
    expect(all.find((r) => r.kind === 'markup')).toMatchObject({ reviews: 1, agreedSeen: 1, corrected: 0 });
    const mine = await sqlIn(tenantB, (tx) => reviewAccuracy(tx, { userId: saraB.id }));
    expect(mine.find((r) => r.kind === 'coverage')).toMatchObject({ reviews: 5, withSystemAnswer: 4, agreedSeen: 3, agreedUnseen: 0, corrected: 1, upperBound95: null });
    const theirs = await sqlIn(tenantB, (tx) => reviewAccuracy(tx, { userId: omarB.id }));
    expect(theirs.find((r) => r.kind === 'coverage')).toMatchObject({ reviews: 3, agreedSeen: 1, agreedUnseen: 1, corrected: 1 });
    expect(theirs.find((r) => r.kind === 'markup')).toBeUndefined();
    const none = await sqlIn(tenantB, (tx) => reviewAccuracy(tx, { from: new Date('2099-01-01') }));
    expect(none).toEqual([]);
  });

  it('GET /reports/accuracy: the Owner 200 with the company scope and bounds; a coordinator 200 with own scope and no bounds; Admin 403; Manager 403; no cookie 401', async () => {
    const o = await call('GET', '/reports/accuracy', ownerB);
    expect(o.status, o.text).toBe(200);
    expect(o.json.scope).toBe('company');
    const cov = o.json.rows.find((r: { kind: string }) => r.kind === 'coverage');
    expect(cov).toMatchObject({ reviews: 8, withSystemAnswer: 7, agreedSeen: 4, agreedUnseen: 1, corrected: 2 });
    expect(typeof cov.upperBound95).toBe('number');
    const c = await call('GET', '/reports/accuracy', saraB);
    expect(c.status, c.text).toBe(200);
    expect(c.json.scope).toBe('own');
    expect(c.json.rows.find((r: { kind: string }) => r.kind === 'coverage')).toMatchObject({ reviews: 5, corrected: 1, upperBound95: null });
    expect(c.json.rows.every((r: { upperBound95: number | null }) => r.upperBound95 === null)).toBe(true);
    expect((await call('GET', '/reports/accuracy', adminB)).status).toBe(403);
    expect((await call('GET', '/reports/accuracy', minaB)).status).toBe(403);
    expect((await call('GET', '/reports/accuracy')).status).toBe(401);
    expect((await call('GET', '/reports/accuracy?from=yesterday', ownerB)).status).toBe(400);
    expect((await call('GET', '/reports/accuracy?from=2099-01-01', ownerB)).json.rows).toEqual([]);
  });
});
