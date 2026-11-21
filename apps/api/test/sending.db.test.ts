import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { googleConfig, replyDetector, startMailbox, syncMailbox } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

// Sample PDFs are local data, kept out of git (CI has none): tests that need them are skipped without them.
const havePdf = fs.existsSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf'));

/**
 * Sending: nothing sends without a person pressing Send; Sandbox redirects to the Owner; idempotency;
 * a changed message is refused; new recipients need a tick; hourly cap; pause; Live needs the Owner and
 * a typed confirmation; replies are detected. Against a local fake Google only.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, deps: Deps, fake: FakeGoogle;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: { id: string; email: string }, doc: { id: string; email: string };
let O: Client, D: Client;
let shipmentId: string, findingId: string, mailboxId: string;
const customer = `buyer@cust${run}.example.test`;

async function connect(c: Client, purpose: 'read' | 'send') {
  const url = new URL((await c.post('/mail/google/connect', { purpose })).body.url);
  return c.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') });
}
const prepare = (c: Client, o: Partial<{ to: string[]; cc: string[]; subject: string; body: string; key: string }> = {}) => c.post('/messages/prepare', {
  finding_id: findingId, to: o.to ?? [customer], cc: o.cc ?? [], subject: o.subject ?? 'Packing list count', body: o.body ?? 'Could you confirm the carton count?',
  idempotency_key: o.key ?? randomUUID(),
});
const audits = (action: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = $1 ORDER BY id`, [action])).rows);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Send');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  fake = await new FakeGoogle().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(deps);
  owner = await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  doc = await newUser(db, T, 'operations', { email: `doc.${run}@example.test` });
  O = await new Client(api.base).signIn(owner.email);
  D = await new Client(api.base).signIn(doc.email);
  fake.address = doc.email;
  shipmentId = (await D.post('/shipments', { reference: `SND-${run}` })).body.id;
  findingId = await withTenant(db, T, async (tx) => {
    await tx.query(`UPDATE shipment SET direction = 'import' WHERE id = $1`, [shipmentId]);
    return (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', 'Packages differ', 'detail', 'consignee', '[]') RETURNING id`,
      [shipmentId, `f-${run}`])).rows[0].id;
  });
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('sending needs its own consent', () => {
  it('read access alone cannot send; "Allow MARSA to send" asks Google for the send permission only then', async () => {
    expect((await connect(D, 'read')).status).toBe(200);
    mailboxId = (await D.get('/mail/status')).body.mailbox.id;
    expect((await prepare(D)).body.message).toMatch(/Allow MARSA to send/);
    const url = new URL((await D.post('/mail/google/connect', { purpose: 'send' })).body.url);
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.send');
    fake.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
    expect((await D.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') })).body.purpose).toBe('send');
    expect((await D.get('/mail/status')).body.mailbox.send_allowed).toBe(true);
  });
});

describe('nothing sends without a person pressing Send', () => {
  it('preparing sends nothing; a service login can neither prepare nor send', async () => {
    const p = await prepare(D);
    expect(p.status).toBe(200);
    expect(fake.sent).toHaveLength(0);
    const svc = await O.post('/team/service-accounts', { name: `bot-${run}`, permissions: ['shipment.view', 'shipment.create', 'document.upload'] });
    const call = (path: string, body: unknown) => fetch(`${api.base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${svc.body.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await call('/messages/prepare', { finding_id: findingId, to: [customer], subject: 's', body: 'b', idempotency_key: randomUUID() })).status).toBe(403);
    expect((await call(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash })).status).toBe(403);
    expect(fake.sent).toHaveLength(0);
  });
});

describe('Sandbox (on by default)', () => {
  it('is on for a new company, whatever the environment says', async () => {
    process.env.SANDBOX_MODE = 'off';
    expect((await D.get('/me')).body.sandbox).toBe(true);
    delete process.env.SANDBOX_MODE;
  });

  it('delivers only to the Owner, with [SANDBOX] in the subject; the confirm screen says so; the send is recorded', async () => {
    const p = await prepare(D, { cc: [`colleague@cust${run}.example.test`] });
    expect(p.body).toMatchObject({ sandbox: true, delivered_to: [owner.email], delivered_subject: '[SANDBOX] Packing list count', delivered_cc: [], from: doc.email });
    expect(p.body.new_recipients).toEqual([customer, `colleague@cust${run}.example.test`]);
    expect((await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash })).status).toBe(409); // new recipients not ticked
    const s = await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true });
    expect(s.body).toMatchObject({ status: 'sent', sandbox: true, delivered_to: [owner.email] });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.raw).toMatch(new RegExp(`^To: ${owner.email}$`, 'm'));
    expect(fake.sent[0]!.raw).toMatch(/^Subject: \[SANDBOX\] Packing list count$/m);
    expect(fake.sent[0]!.raw).not.toContain(customer);
    const [a] = await audits('message.sent');
    expect(a.actor).toBe(`user:${doc.id}`);
    expect(a.data).toMatchObject({ sandbox: true, mailbox: doc.email, to: [customer], content_hash: p.body.content_hash, provider_message_id: fake.sent[0]!.id });
    const recorded = (await D.get(`/shipments/${shipmentId}/messages`)).body;
    expect(recorded[0]).toMatchObject({ subject: 'Packing list count', sandbox: true });
  });

  it('Today shows it under Waiting on others: "Sent on <date>. No reply yet."', async () => {
    const w = (await D.get('/home')).body.waiting as Array<{ text: string }>;
    expect(w.some((x) => /^Sent on \d{1,2} \w{3} \d{4}\. No reply yet\.$/.test(x.text))).toBe(true);
  });
});

describe('safety', () => {
  it('a double click or a retry cannot send twice', async () => {
    const before = fake.sent.length;
    const p = await prepare(D);
    const body = { content_hash: p.body.content_hash, acknowledge_new_recipients: true };
    const [a, b] = await Promise.all([D.post(`/messages/${p.body.id}/send`, body), D.post(`/messages/${p.body.id}/send`, body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const retry = await D.post(`/messages/${p.body.id}/send`, body);
    expect(retry.body.status).toBe('sent');
    expect(fake.sent.length - before).toBe(1);
    const usedKey = await withTenant(db, T, async (tx) => (await tx.query(`SELECT idempotency_key FROM outbound_message WHERE id = $1`, [p.body.id])).rows[0].idempotency_key);
    expect((await prepare(D, { key: usedKey })).status).toBe(409);
  });

  it('the server sends only what was shown: a different hash is refused (and audited)', async () => {
    const before = fake.sent.length;
    const p = await prepare(D);
    const r = await D.post(`/messages/${p.body.id}/send`, { content_hash: 'f'.repeat(64), acknowledge_new_recipients: true });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/changed after you reviewed it/);
    await withTenant(db, T, (tx) => tx.query(`UPDATE outbound_message SET body = 'tampered' WHERE id = $1`, [p.body.id]));
    expect((await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true })).status).toBe(409);
    expect(fake.sent.length).toBe(before);
    expect((await audits('permission.denied')).some((x) => x.data.reason === 'content_hash_mismatch')).toBe(true);
  });

  it('a recipient already seen on this shipment needs no tick', async () => {
    const p = await prepare(D, { to: [customer] }); // sent to before (recorded as a recipient on this shipment)
    expect(p.body.new_recipients).toEqual([]);
  });

  it('hourly cap per mailbox', async () => {
    await withTenant(db, T, (tx) => tx.query(`UPDATE mailbox SET hourly_send_cap = 2 WHERE id = $1`, [mailboxId]));
    const p = await prepare(D);
    const r = await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true });
    expect(r.status).toBe(429);
    await withTenant(db, T, (tx) => tx.query(`UPDATE mailbox SET hourly_send_cap = 20 WHERE id = $1`, [mailboxId]));
  });

  it('"Pause sending": the person for their own mailbox, the Owner for any', async () => {
    expect((await O.post(`/mailboxes/${mailboxId}/send-pause`, { paused: true })).status).toBe(200);
    expect((await prepare(D)).body.message).toMatch(/paused/);
    expect((await D.post(`/mailboxes/${mailboxId}/send-pause`, { paused: false })).status).toBe(200);
  });
});

describe('Live', () => {
  it('only the Owner, only with the typed confirmation, audited; then mail goes to the real recipient', async () => {
    expect((await D.post('/settings/sandbox', { sandbox: false, confirm: 'SEND TO CUSTOMERS' })).status).toBe(403);
    expect((await O.post('/settings/sandbox', { sandbox: false })).status).toBe(400);
    expect((await O.post('/settings/sandbox', { sandbox: false, confirm: 'send to customers' })).status).toBe(400);
    expect((await O.post('/settings/sandbox', { sandbox: false, confirm: 'SEND TO CUSTOMERS' })).body.sandbox).toBe(false);
    expect((await audits('settings.live_on'))).toHaveLength(1);
    const p = await prepare(D, { subject: 'Live one' });
    expect(p.body).toMatchObject({ sandbox: false, delivered_to: [customer], delivered_subject: 'Live one' });
    await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true });
    expect(fake.sent.at(-1)!.raw).toMatch(new RegExp(`^To: ${customer}$`, 'm'));
    expect((await O.post('/settings/sandbox', { sandbox: true })).body.sandbox).toBe(true);
  });

  it('a message prepared in one mode cannot be sent after the mode changed', async () => {
    const p = await prepare(D);
    await O.post('/settings/sandbox', { sandbox: false, confirm: 'SEND TO CUSTOMERS' });
    expect((await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true })).body.message).toMatch(/Sandbox mode changed/);
    await O.post('/settings/sandbox', { sandbox: true });
  });
});

describe.skipIf(!havePdf)('reply detection', () => {
  it('a reply to a message sent through MARSA marks it replied and files its attachments on the shipment', async () => {
    const sent = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM outbound_message WHERE status = 'sent' ORDER BY sent_at LIMIT 1`)).rows[0]);
    expect(sent.rfc_message_id).toMatch(/^<.+@.+>$/);
    await startMailbox(deps, T, mailboxId, 0, `user:${doc.id}`);
    const pdf = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf'));
    const raw = [`Message-ID: <answer-${run}@cust.example.test>`, `In-Reply-To: ${sent.rfc_message_id}`, `References: ${sent.rfc_message_id}`, 'Date: Wed, 21 Oct 2026 10:00:00 +0300',
      `From: ${customer}`, `To: ${doc.email}`, 'Subject: Re: Packing list count', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="R"', '',
      '--R\r\nContent-Type: text/plain\r\n\r\nCorrected list attached.\r\n--R\r\nContent-Type: application/pdf; name="pl-fixed.pdf"\r\nContent-Disposition: attachment; filename="pl-fixed.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n'
        + Buffer.concat([pdf, Buffer.from(`\n%${run}\n`)]).toString('base64') + '\r\n--R--'].join('\r\n');
    fake.add(raw, { threadId: sent.thread_id });
    const r = await syncMailbox(deps, googleConfig()!, T, mailboxId, new Date(), replyDetector(deps));
    expect(r).toMatchObject({ processed: 1, attachmentsAdded: 1 });
    const after = await withTenant(db, T, async (tx) => (await tx.query(`SELECT replied_at FROM outbound_message WHERE id = $1`, [sent.id])).rows[0]);
    expect(after.replied_at).not.toBeNull();
    expect((await audits('message.reply_received'))[0].data).toMatchObject({ from: customer });
    const docs = await withTenant(db, T, async (tx) => (await tx.query(`SELECT v.filename FROM document d JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1`, [shipmentId])).rows);
    expect(docs.map((d) => d.filename)).toContain('pl-fixed.pdf');
  });

  it('nothing was ever sent except by Send, and no other mailbox write happened', () => {
    expect(fake.forbiddenWrites()).toEqual([]);
    expect(fake.requests.filter((x) => x.path.endsWith('/messages/send')).length).toBe(fake.sent.length);
  });
});
