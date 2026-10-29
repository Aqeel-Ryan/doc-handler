import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { queries } from '@marsa/module-consistency';

const { homeData } = queries;
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The compose form and its one send dialog (U5): the message is what was shown, attachments included
 * (content hash), Bcc never appears in the headers, a size limit, a changed file is refused, a saved
 * draft, Copy, and everything the send flow already guaranteed. Against a local fake Google only.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, deps: ReturnType<typeof testDeps>, fake: FakeGoogle;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: { id: string; email: string }, doc: { id: string; email: string }, other: { id: string; email: string };
let O: Client, D: Client, X: Client;
let shipmentId: string, findingId: string, otherShipmentDoc: string;
const customer = `buyer@cust${run}.example.test`;
const pdf = Buffer.from('%PDF-1.4 compose test file\n');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function addDocument(shipment: string, name: string, bytes: Buffer, sizeOverride?: number) {
  const key = `compose/${randomUUID()}`;
  const stored = await deps.store.put(key, new Uint8Array(bytes), 'application/pdf');
  return withTenant(db, T, async (tx) => {
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`c:${key}`])).rows[0].id;
    const d = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, status) VALUES (app_current_tenant(), $1, 'packing_list', 'applied') RETURNING id`, [shipment])).rows[0].id as string;
    const v = (await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, object_version_id, filename, mime_type, size_bytes, envelope_id, malware_scan)
      VALUES (app_current_tenant(), $1, 1, $2, $3, $4, $5, 'application/pdf', $6, $7, 'skipped_dev') RETURNING id`, [d, sha(bytes), key, stored.versionId ?? null, name, sizeOverride ?? bytes.length, env])).rows[0].id as string;
    return { id: d, versionId: v };
  });
}
const form = (o: Partial<{ to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; attachment_ids: string[]; mailbox_id: string }> = {}) => ({
  finding_id: findingId, to: o.to ?? [customer], cc: o.cc ?? [], bcc: o.bcc ?? [], subject: o.subject ?? 'Packing list count', body: o.body ?? 'Could you confirm the carton count?',
  attachment_ids: o.attachment_ids ?? [], ...(o.mailbox_id ? { mailbox_id: o.mailbox_id } : {}), idempotency_key: randomUUID(),
});
const prepare = (c: Client, o: Parameters<typeof form>[0] = {}) => c.post('/messages/prepare', form(o));
const send = (c: Client, p: { body: { id: string; content_hash: string } }, tick = true) => c.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: tick });
const audits = (action: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = $1 ORDER BY id`, [action])).rows);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Compose');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  fake = await new FakeGoogle().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(deps);
  owner = await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  doc = await newUser(db, T, 'documentation', { email: `doc.${run}@example.test` });
  other = await newUser(db, T, 'documentation', { email: `other.${run}@example.test` });
  O = await new Client(api.base).signIn(owner.email);
  D = await new Client(api.base).signIn(doc.email);
  X = await new Client(api.base).signIn(other.email);
  fake.address = doc.email;
  // connect Google for D with the send permission
  for (const purpose of ['read', 'send'] as const) {
    const url = new URL((await D.post('/mail/google/connect', { purpose })).body.url);
    if (purpose === 'send') fake.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
    await D.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') });
  }
  shipmentId = (await D.post('/shipments', { reference: `CMP-${run}` })).body.id;
  const otherShipment = (await D.post('/shipments', { reference: `CMP-OTHER-${run}` })).body.id;
  otherShipmentDoc = (await addDocument(otherShipment, 'elsewhere.pdf', Buffer.from('other'))).id;
  findingId = await withTenant(db, T, async (tx) => {
    await tx.query(`UPDATE shipment SET direction = 'import' WHERE id = $1`, [shipmentId]);
    return (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', 'Packages differ', 'detail', 'consignee', '[]') RETURNING id`,
      [shipmentId, `f-${run}`])).rows[0].id;
  });
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('the form: From, To, Cc, Bcc, Subject, Body, Attachments', () => {
  it('opens with the draft, the person\'s mailboxes and this shipment\'s documents', async () => {
    const d1 = await addDocument(shipmentId, 'packing-list.pdf', pdf);
    const c = (await D.get(`/findings/${findingId}/compose`)).body;
    expect(c.mailboxes).toHaveLength(1);
    expect(c.mailboxes[0]).toMatchObject({ address: doc.email, can_send: true });
    expect(c.documents.map((x: { id: string }) => x.id)).toContain(d1.id);
    expect(c.documents.map((x: { id: string }) => x.id)).not.toContain(otherShipmentDoc);
    expect(c.max_attachment_bytes).toBe(18 * 1024 * 1024);
    expect(c.bcc).toEqual([]);
  });

  it('every address is validated: To, Cc and Bcc', async () => {
    for (const field of ['to', 'cc', 'bcc'] as const) {
      const r = await prepare(D, { [field]: ['not an address'] } as never);
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/not an email address/);
    }
  });

  it('an attachment must be a document of this shipment; the total has a limit that is shown', async () => {
    expect((await prepare(D, { attachment_ids: [otherShipmentDoc] })).status).toBe(400);
    const big = await addDocument(shipmentId, 'huge.pdf', Buffer.from('x'), 19 * 1024 * 1024);
    const r = await prepare(D, { attachment_ids: [big.id] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/limit is 18\.0 MB/);
    const ok = await addDocument(shipmentId, 'small.pdf', pdf);
    expect((await prepare(D, { attachment_ids: [ok.id] })).status).toBe(200);
  });
});

describe('Send: one dialog, and exactly what it showed goes out', () => {
  it('Sandbox: the dialog data names From, To, Cc, Bcc, Subject, attachments; delivery goes to the Owner only with the files attached; Bcc is not in any header', async () => {
    const att = await addDocument(shipmentId, 'booking.pdf', pdf);
    const p = await prepare(D, { cc: [`cc@cust${run}.example.test`], bcc: [`secret@cust${run}.example.test`], attachment_ids: [att.id] });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({
      from: doc.email, to: [customer], cc: [`cc@cust${run}.example.test`], bcc: [`secret@cust${run}.example.test`], subject: 'Packing list count',
      sandbox: true, delivered_to: [owner.email], delivered_subject: '[SANDBOX] Packing list count',
    });
    expect(p.body.attachments).toEqual([{ document_id: att.id, filename: 'booking.pdf', size_bytes: pdf.length }]);
    expect(p.body.new_recipients).toEqual([customer, `cc@cust${run}.example.test`, `secret@cust${run}.example.test`]);
    const before = fake.sent.length;
    expect((await send(D, p, false)).status).toBe(409); // the new-recipient tick
    expect(fake.sent.length).toBe(before);
    const s = await send(D, p, true);
    expect(s.body).toMatchObject({ status: 'sent', sandbox: true });
    const raw = fake.sent[before]!.raw;
    expect(raw).toMatch(new RegExp(`^To: ${owner.email}$`, 'm'));
    expect(raw).toMatch(/^Content-Type: multipart\/mixed; boundary=/m);
    expect(raw).toMatch(/filename="booking\.pdf"/);
    expect(raw).toContain(pdf.toString('base64'));
    expect(raw).not.toMatch(/^Bcc:/m);
    expect(raw).not.toContain(`secret@cust${run}`);
    expect(raw).not.toContain(customer);
    const [a] = (await audits('message.sent')).slice(-1);
    expect(a!.data).toMatchObject({ bcc: [`secret@cust${run}.example.test`], attachments: [{ filename: 'booking.pdf', sha256: sha(pdf) }] });
  });

  it('a different attachment, a different Bcc, or a different body is a different content hash', async () => {
    const a = await addDocument(shipmentId, 'a.pdf', pdf);
    const b = await addDocument(shipmentId, 'b.pdf', Buffer.from('another file'));
    const hashes = new Set<string>();
    for (const o of [{}, { attachment_ids: [a.id] }, { attachment_ids: [b.id] }, { bcc: [`x@cust${run}.example.test`] }, { body: 'changed' }]) hashes.add((await prepare(D, o as never)).body.content_hash);
    expect(hashes.size).toBe(5);
  });

  it('presenting another hash is refused and sends nothing; so is a file that changed after it was reviewed', async () => {
    const before = fake.sent.length;
    const p = await prepare(D);
    expect((await D.post(`/messages/${p.body.id}/send`, { content_hash: 'f'.repeat(64), acknowledge_new_recipients: true })).status).toBe(409);
    const att = await addDocument(shipmentId, 'will-change.pdf', pdf);
    const q = await prepare(D, { attachment_ids: [att.id] });
    await withTenant(db, T, (tx) => tx.query(`UPDATE document_version SET content_sha256 = $2 WHERE id = $1`, [att.versionId, 'a'.repeat(64)]));
    const r = await send(D, q);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/will-change\.pdf changed after you reviewed it/);
    expect(fake.sent.length).toBe(before);
  });

  it('a double click sends once; the saved draft is gone after a send', async () => {
    await D.post(`/findings/${findingId}/message-draft`, { to: [customer], subject: 'draft', body: 'text' });
    expect((await D.get(`/findings/${findingId}/compose`)).body.saved).toBe(true);
    const before = fake.sent.length;
    const p = await prepare(D);
    const [x, y] = await Promise.all([send(D, p), send(D, p)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(fake.sent.length).toBe(before + 1);
    expect((await D.get(`/findings/${findingId}/compose`)).body.saved).toBe(false);
  });

  it('Live: To and Cc get the message; Bcc goes in the Gmail header only then; Sandbox is switched back on', async () => {
    expect((await O.post('/settings/sandbox', { sandbox: false, confirm: 'SEND TO CUSTOMERS' })).status).toBe(200);
    try {
      const before = fake.sent.length;
      const p = await prepare(D, { cc: [`cc2@cust${run}.example.test`], bcc: [`blind@cust${run}.example.test`] });
      expect(p.body).toMatchObject({ sandbox: false, delivered_to: [customer] });
      expect((await send(D, p)).status).toBe(200);
      const raw = fake.sent[before]!.raw;
      expect(raw).toMatch(new RegExp(`^To: ${customer}$`, 'm'));
      expect(raw).toMatch(new RegExp(`^Cc: cc2@cust${run}.example.test$`, 'm'));
      expect(raw).toMatch(new RegExp(`^Bcc: blind@cust${run}.example.test$`, 'm'));
    } finally {
      await O.post('/settings/sandbox', { sandbox: true });
    }
    expect((await D.get('/me')).body.sandbox).toBe(true);
  });

  it('only a person with a connected, allowed mailbox can send; someone else\'s mailbox cannot be chosen', async () => {
    // X has no mailbox: nothing to send from
    const r = await X.post('/messages/prepare', form());
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/Connect your mailbox/);
    const mine = (await D.get(`/findings/${findingId}/compose`)).body.mailboxes[0].id;
    expect((await X.post('/messages/prepare', form({ mailbox_id: mine }))).status).toBe(409);
  });
});

describe('Edit keeps the draft; Copy moves the problem to Waiting on others', () => {
  it('Save keeps it for that person only, with the chosen attachments', async () => {
    const att = await addDocument(shipmentId, 'saved.pdf', pdf);
    expect((await D.post(`/findings/${findingId}/message-draft`, { to: [customer], cc: [], bcc: [`bb@cust${run}.example.test`], subject: 'My subject', body: 'My text', attachment_ids: [att.id] })).status).toBe(200);
    const mine = (await D.get(`/findings/${findingId}/compose`)).body;
    expect(mine).toMatchObject({ saved: true, subject: 'My subject', body: 'My text', bcc: [`bb@cust${run}.example.test`], attachment_ids: [att.id] });
    const theirs = (await O.get(`/findings/${findingId}/compose`)).body;
    expect(theirs.saved).toBe(false);
    expect(theirs.subject).not.toBe('My subject');
    expect((await D.post(`/findings/${findingId}/message-draft`, { to: [], attachment_ids: [otherShipmentDoc] })).status).toBe(400);
  });

  it('Copy records "Copied" and the problem waits: "You copied this message on <date>. The problem is still open."', async () => {
    expect((await D.post(`/findings/${findingId}/draft/copy`, { text: 'Hello, please confirm the carton count.' })).status).toBe(200);
    const [a] = (await audits('draft.copied')).slice(-1);
    expect(a!.actor).toBe(`user:${doc.id}`);
    expect(a!.entity_id).toBe(findingId);
    const h = await homeData(deps, T, new Date(), `user:${doc.id}`, 'Asia/Qatar');
    const w = h.waiting.find((x) => x.finding_id === findingId);
    expect(w?.kind).toBe('copied');
    expect(w?.text).toMatch(/^You copied this message on \d{1,2} \w{3} \d{4}\. The problem is still open\.$/);
    // the shipment shows the draft as copied, and the problem is no longer under "needs you"
    expect(h.problems.some((p) => p.finding_id === findingId)).toBe(false);
    const file = (await D.get(`/shipments/${shipmentId}`)).body;
    expect(file.findings.find((f: { id: string }) => f.id === findingId).draft.approved_at).not.toBeNull();
  });

  it('Copy needs an open problem the person can see', async () => {
    expect((await D.post(`/findings/${randomUUID()}/draft/copy`, { text: 'x' })).status).toBe(404);
    expect((await D.post(`/findings/${findingId}/draft/copy`, {})).status).toBe(400);
  });
});
