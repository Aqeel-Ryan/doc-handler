import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { handleInboundMail, hashId, requestHash, type MailText } from '@marsa/module-workflow';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The request MARSA drafts to a supplier whose invoice matches no job goes out like every other message: a person's own mailbox, the content hash of what they read, the ApprovalGate, one claim,
 * the thread. Its recipient is one of the supplier's SAVED contacts, never an address taken from an incoming mail; with none saved a task asks for one. The supplier's reply finds the invoice by the thread.
 */
const run = randomUUID().slice(0, 8);
const NOW = new Date('2026-11-29T10:00:00Z');
let db: Db, T: string, fake: FakeGraph, api: Awaited<ReturnType<typeof startApi>>, A: Client, O: Client, accId: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let n = 0;
const invoice = async (supplier: string) => (await A.post('/invoices/purchase', { supplier_kind: 'terminal', supplier_name: supplier, invoice_no: `RQ-${run}-${++n}`, currency: 'SAR', lines: [{ description: 'Terminal handling', amount: 1000 }] })).body.id as string;
const one = async (id: string) => (await A.get(`/invoices/purchase/${id}`)).body;
const tasks = (id: string) => sql(async (t) => (await t.query(`SELECT title FROM user_task WHERE link = $1 AND status = 'open'`, [`/invoices/${id}`])).rows.map((r) => r.title as string));

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'SupplierRequest');
  fake = await new FakeGraph().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db, () => NOW));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  const a = await newUser(db, T, 'staff', { department: 'accounts', email: `acc.${run}@us.example` }); accId = a.id;
  A = await new Client(api.base).signIn(a.email);
  fake.address = a.email; fake.grantedScope += ' https://graph.microsoft.com/Mail.Send';
  const url = new URL((await A.post('/mail/microsoft/connect', { purpose: 'send' })).body.url);
  expect((await A.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
}, 120_000);
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('2. the request to a supplier', () => {
  it('with no saved contact the draft has no recipient and a task asks for one; an address from a mail is never used', async () => {
    const id = await invoice('Nobody Known Ltd');
    const inv = await one(id);
    expect(inv.supplier_request).toMatchObject({ status: 'draft', to_addrs: [] });
    expect(await tasks(id)).toContain('Nobody Known Ltd invoice ' + inv.invoice_no + ' matches no job: add a contact at Nobody Known Ltd to ask');
    const send = await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: inv.supplier_request.content_hash });
    expect(send.status).toBe(400);
    expect(fake.sent).toHaveLength(0);
    // an address that is not a saved contact (as if lifted from an incoming mail) is refused
    expect((await A.post(`/invoices/purchase/${id}/request/recipients`, { emails: ['billing@from-an-email.example'] })).status).toBe(400);
  });

  it('one saved contact is the recipient; the person reads the request, approves it with its hash, and it is sent from their own mailbox', async () => {
    const id = await invoice('Gulf Port Services');
    expect((await A.post('/suppliers/contacts', { supplier_name: 'Gulf Port Services', name: 'Billing desk', email: 'Billing@gulfport.example' })).status).toBe(200);
    const inv = await one(id);
    // the contact was saved after the draft: the draft takes it as its recipient
    expect(inv.supplier_request.to_addrs).toEqual(['billing@gulfport.example']);
    expect(inv.supplier_request.content_hash).toBe(requestHash(inv.supplier_request));
    // a hash of something else (the text changed under them) is refused, and nothing is sent
    expect((await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: 'a'.repeat(64) })).status).toBe(409);
    expect(fake.sent).toHaveLength(0);
    const sent = await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: inv.supplier_request.content_hash });
    expect(sent.status).toBe(200);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.raw).toMatch(/Subject: Your invoice .*which shipment is it for/i);
    expect(fake.sent[0]!.raw).toMatch(/To: billing@gulfport\.example/i);
    const after = await one(id);
    expect(after.supplier_request).toMatchObject({ status: 'sent' });
    // the same request cannot go twice
    expect((await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: inv.supplier_request.content_hash })).status).toBe(409);
    expect(fake.sent).toHaveLength(1);
    const approvals = (await sql((t) => t.query(`SELECT status FROM approval WHERE subject_type = 'supplier_request' AND subject_id = (SELECT id::text FROM supplier_request_draft WHERE invoice_id = $1)`, [id]))).rows;
    expect(approvals.map((r) => r.status)).toEqual(['consumed']);
  });

  it('with several saved contacts the person chooses; the supplier’s reply, found by the thread and not by the sender, tells Accounts and lands in the Inbox', async () => {
    await A.post('/suppliers/contacts', { supplier_name: 'Two Contacts Ltd', email: 'a@twocontacts.example' });
    await A.post('/suppliers/contacts', { supplier_name: 'Two Contacts Ltd', email: 'b@twocontacts.example' });
    const id = await invoice('Two Contacts Ltd');
    expect((await one(id)).supplier_request.to_addrs).toEqual([]);                      // two: nobody is picked for them
    expect(await tasks(id)).toContainEqual(expect.stringMatching(/choose who to ask at Two Contacts Ltd/));
    expect((await A.post(`/invoices/purchase/${id}/request/recipients`, { emails: ['b@twocontacts.example'] })).status).toBe(200);
    const inv = await one(id);
    expect(inv.supplier_request.to_addrs).toEqual(['b@twocontacts.example']);
    const before = fake.sent.length;
    expect((await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: inv.supplier_request.content_hash })).status).toBe(200);
    const mailId = fake.sent[before]!.internetMessageId as string;
    // the supplier replies from ANOTHER address of theirs, in the thread
    const mail: MailText = { messageId: `<reply-${run}@twocontacts.example>`, from: 'accounts@twocontacts.example', fromName: null, to: [`acc.${run}@us.example`], date: NOW, subject: `Re: ${inv.supplier_request.subject}`, body: 'The bill of lading is SWB-2026-1234.', inReplyTo: [mailId], references: [mailId] } as MailText;
    const out = await handleInboundMail(db, T, mail, { reader: null, now: NOW, mailbox: { address: `acc.${run}@us.example`, userId: accId } } as never);
    expect(out).toMatchObject({ kind: 'triage', why: expect.stringMatching(/answer from Two Contacts Ltd/) });
    expect((await one(id)).supplier_request.replied_at).toBeTruthy();
    expect(await tasks(id)).toContainEqual(expect.stringMatching(/Two Contacts Ltd answered about invoice/));
    // and the address the reply came from is NOT now a contact
    expect((await O.get('/suppliers')).body.find((s: { name: string }) => s.name === 'Two Contacts Ltd').contacts.map((c: { email: string }) => c.email).sort()).toEqual(['a@twocontacts.example', 'b@twocontacts.example']);
    void hashId;
  });

  it('a second request about the same invoice continues the first one’s thread (Re:, with its Message-ID)', async () => {
    const id = await invoice('Threaded Ltd');
    await A.post('/suppliers/contacts', { supplier_name: 'Threaded Ltd', email: 'ops@threaded.example' });
    const first = await one(id);
    const n0 = fake.sent.length;
    expect((await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: first.supplier_request.content_hash })).status).toBe(200);
    // a person asks again: a new draft on the same invoice (the first was sent)
    await sql((t) => t.query(`INSERT INTO supplier_request_draft (tenant_id, invoice_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, ARRAY['ops@threaded.example'], $2, 'Still waiting for the bill of lading number.', 'user:test')`, [id, first.supplier_request.subject]));
    const second = (await sql((t) => t.query(`SELECT to_addrs, subject, body FROM supplier_request_draft WHERE invoice_id = $1 AND status = 'draft'`, [id]))).rows[0];
    expect((await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: requestHash(second) })).status).toBe(200);
    expect(fake.sent[n0 + 1]!.raw).toMatch(/Subject: Re: /);
    expect(fake.sent[n0 + 1]!.raw).toContain(`In-Reply-To: ${fake.sent[n0]!.internetMessageId}`);
  });

  it('a company without Accounts cannot send one (the route is Accounts-only)', async () => {
    const t2 = await newTenant(db, 'NoAcc');
    await withTenant(db, t2, (t) => t.query(`UPDATE tenant_entitlement SET enabled = false, status = 'off' WHERE module = 'accounts'`));
    const c = await new Client(api.base).signIn((await newUser(db, t2, 'owner')).email);
    expect([402, 403]).toContain((await c.post(`/invoices/purchase/${randomUUID()}/request/send`, { content_hash: 'a'.repeat(64) })).status);
  });
});

describe('4. the request to a supplier is worded by an email template', () => {
  const oldWords = (supplier: string, no: string) => `Dear ${supplier} team,\n\nWe received your invoice ${no} but cannot tell which shipment it is for. Please send us the bill of lading number or the customs declaration number (and the container number, if you have it) it relates to, and we will match and process it.\n\nThank you.`;
  const recorded = (id: string) => sql(async (t) => (await t.query(`SELECT template, blocked_fields FROM supplier_request_draft WHERE invoice_id = $1`, [id])).rows[0]);
  it('with no template the request is word for word what it was before; the company’s template changes only the words and is recorded on the draft', async () => {
    const plain = await invoice('Template Ltd');
    const inv = await one(plain);
    expect(inv.supplier_request.body).toBe(oldWords('Template Ltd', inv.invoice_no));
    expect(inv.supplier_request.subject).toBe(`Your invoice ${inv.invoice_no}: which shipment is it for?`);
    expect(await recorded(plain)).toMatchObject({ template: [expect.objectContaining({ source: 'code' })], blocked_fields: [] });
    expect((await O.req('PUT', '/settings/email-templates/supplier_request/en/company', { subject: 'Invoice {{invoice_number}}: which shipment?', body: 'Hello {{supplier_name}} team, which shipment is {{invoice_number}} for?' })).status).toBe(200);
    const id = await invoice('Template Two Ltd');
    const two = await one(id);
    expect(two.supplier_request.subject).toBe(`Invoice ${two.invoice_no}: which shipment?`);
    expect(two.supplier_request.body).toBe(`Hello Template Two Ltd team, which shipment is ${two.invoice_no} for?`);
    expect(await recorded(id)).toMatchObject({ template: [expect.objectContaining({ source: 'company', lang: 'en' })] });
    // English only: there is no Arabic template for a supplier
    expect((await O.req('PUT', '/settings/email-templates/supplier_request/ar/company', { subject: 'x', body: 'y' })).status).toBe(400);
    await O.req('DELETE', '/settings/email-templates/supplier_request/en/company');
  });
  it('a required field a template could not fill blocks the send, names the field, and sends nothing', async () => {
    const id = await invoice('Blocked Ltd');
    await A.post('/suppliers/contacts', { supplier_name: 'Blocked Ltd', email: 'ops@blocked.example' });
    await sql((t) => t.query(`UPDATE supplier_request_draft SET blocked_fields = ARRAY['invoice_number'] WHERE invoice_id = $1`, [id]));
    const inv = await one(id);
    const before = fake.sent.length;
    const r = await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: inv.supplier_request.content_hash });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/cannot be sent yet: a field its template needs is empty \(“The supplier’s invoice number”\)\. Correct the invoice or the template, then ask again\./);
    expect(fake.sent.length).toBe(before);
  });
  it('the sender’s signature is on a request to a supplier too: written onto the draft, read again, then sent once', async () => {
    expect((await A.req('PUT', '/settings/email-signature', { signature: 'Accounts desk — Noor\nDirect 4455 1111' })).status).toBe(200);
    const id = await invoice('Signed Ltd');
    await A.post('/suppliers/contacts', { supplier_name: 'Signed Ltd', email: 'billing@signed.example' });
    const first = await one(id);
    const before = fake.sent.length;
    const r = await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: first.supplier_request.content_hash });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Your signature was added at the end of this message/);
    expect(fake.sent.length).toBe(before);
    const second = await one(id);
    expect(second.supplier_request.body).toBe(`${oldWords('Signed Ltd', second.invoice_no)}\n\nAccounts desk — Noor\nDirect 4455 1111`);
    expect(second.supplier_request.content_hash).not.toBe(first.supplier_request.content_hash);
    expect((await A.post(`/invoices/purchase/${id}/request/send`, { content_hash: second.supplier_request.content_hash })).status).toBe(200);
    const raw = fake.sent[before]!.raw;
    const text = Buffer.from(raw.split('\r\n\r\n').slice(1).join('').replace(/\s+/g, ''), 'base64').toString('utf8').replace(/\r\n/g, '\n');
    expect(text).toBe(second.supplier_request.body);
    expect(text.match(/Accounts desk — Noor/g)).toHaveLength(1);
  });
});
