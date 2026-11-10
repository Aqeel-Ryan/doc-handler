import { randomUUID, createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { normaliseValue, type DocType, type FieldType } from '@marsa/kernel';
import { documentProblems, queries, reconcileShipment, requestDrafts, saveShipmentContact, setHandling, submitFieldReview, JobError } from '@marsa/module-consistency';
const { homeData } = queries;
import { newTenant, newUser, setupDb, testDeps } from './helpers.ts';

let db: Db, T: string, deps: ReturnType<typeof testDeps>;
beforeAll(async () => { db = await setupDb(); T = await newTenant(db, 'Review job'); deps = testDeps(db); (deps.queue as unknown as { handler: unknown }).handler = async () => {}; });
afterAll(async () => db.end());

const newShipment = () => withTenant(db, T, async (tx) => (await tx.query(
  `INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'import', 'LCL', 'KR', 'QA') RETURNING id`, [`J-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
async function addDoc(shipmentId: string, docType: DocType, fields: Record<string, [string, FieldType]>, schema?: string) {
  return withTenant(db, T, async (tx) => {
    const sha = createHash('sha256').update(randomUUID()).digest('hex');
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`j:${sha}`])).rows[0].id;
    const doc = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', 'review') RETURNING id`, [shipmentId, docType])).rows[0].id as string;
    const ver = (await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
      VALUES (app_current_tenant(), $1, 1, $2, 'k', $3, 'application/pdf', 1, $4, 'skipped_dev') RETURNING id`, [doc, sha, `${docType}.pdf`, env])).rows[0].id as string;
    const ext = schema ? (await tx.query(`INSERT INTO extraction (tenant_id, content_sha256, doc_type, schema_version, provider, model, prompt_version, status, raw_output) VALUES (app_current_tenant(), $1, $2, $3, 'test', 'test', 't', 'succeeded', '{}') RETURNING id`, [sha, docType, schema])).rows[0].id : null;
    for (const [path, [raw, type]] of Object.entries(fields)) {
      const n = normaliseValue(type, raw, { dateOrder: 'DMY' });
      if (!n.ok) throw new Error(n.error);
      await tx.query(`INSERT INTO extracted_field (tenant_id, document_version_id, extraction_id, path, value_raw, value_norm, value_type, confidence, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 0.99, 'llm')`, [ver, ext, path, raw, JSON.stringify(n.value), type]);
    }
    return { documentId: doc, versionId: ver };
  });
}

describe('the review knows what kind of file it is showing', () => {
  it('sends the file type with the document so the screen can show a PDF or an image, or say why not', async () => {
    const s = await newShipment();
    const d = await addDoc(s, 'packing_list', { 'cargo.package_count': ['50 CARTONS', 'integer'] });
    await withTenant(db, T, (tx) => tx.query(`UPDATE document_version SET mime_type = 'image/tiff', filename = 'scan.tif' WHERE document_id = $1`, [d.documentId]));
    const r = await queries.documentForReview(db, T, d.documentId);
    expect(r!.document).toMatchObject({ mime_type: 'image/tiff', filename: 'scan.tif' });
  });
});

describe('the review shows only what the document type can carry', () => {
  it('a value that is not on this document type never reaches Review', async () => {
    const s = await newShipment();
    const inv = await addDoc(s, 'commercial_invoice', { 'refs.invoice_no': ['INV-1', 'reference'], 'cutoffs.si': ['12-Sep-2026 10:00', 'datetime'], 'commercial.currency': ['USD', 'currency'] });
    const r = await queries.documentForReview(db, T, inv.documentId);
    const paths = r!.fields.map((f: { path: string }) => f.path);
    expect(paths).toContain('refs.invoice_no');
    expect(paths).not.toContain('cutoffs.si');
    expect(r!.expected).not.toContain('cutoffs.si');
  });
  it('expected values that were asked for and not found are named; optional ones are not', async () => {
    const s = await newShipment();
    const v2 = await addDoc(s, 'packing_list', { 'parties.consignee_name': ['QATAR SAMPLE IMPORTS WLL', 'party_name'], 'cargo.package_count': ['50 CARTONS', 'integer'] }, 'v2.0.0');
    const r = await queries.documentForReview(db, T, v2.documentId);
    expect(r!.catalogue.version).toBe('v2');
    expect(r!.catalogue.missing.sort()).toEqual(['cargo.gross_weight_kg', 'packing.lines', 'refs.invoice_no']);
    expect(r!.catalogue.missing).not.toContain('refs.document_no'); // optional
  });
  it('with the current extraction, a field it never asked for is not called "not on document"', async () => {
    const s = await newShipment();
    const v1 = await addDoc(s, 'packing_list', { 'parties.consignee_name': ['QATAR SAMPLE IMPORTS WLL', 'party_name'] }, 'v1.0.0');
    const r = await queries.documentForReview(db, T, v1.documentId);
    expect(r!.catalogue.version).toBe('v1');
    expect(r!.catalogue.missing).not.toContain('packing.lines'); // v1 has no lines
    expect(r!.catalogue.missing).toContain('refs.invoice_no'); // v1 does ask for it
  });
  it('a document nothing was read from keeps the values to type in (not "not on document")', async () => {
    const s = await newShipment();
    const none = await addDoc(s, 'packing_list', {});
    const r = await queries.documentForReview(db, T, none.documentId);
    expect(r!.catalogue.read).toBe(false);
    expect(r!.catalogue.missing).toEqual([]);
  });
});

describe('"Wrong on document" through to a drafted message', () => {
  it('marks the value, becomes a problem owned by the issuer, is decided, and drafts ONE message per party listing every problem', async () => {
    const s = await newShipment();
    const inv = await addDoc(s, 'commercial_invoice', { 'parties.consignee_name': ['QATAR SAMPLE IMPORTS WLL', 'party_name'], 'commercial.total_amount': ['15,900.00', 'money'], 'refs.invoice_no': ['INV-9', 'reference'], 'parties.shipper_name': ['NOVA GEAR TRADING CO LTD', 'party_name'] });
    await submitFieldReview(deps, T, inv.documentId, [{ path: 'commercial.total_amount', wrong: true }, { path: 'refs.invoice_no', wrong: true }, { path: 'parties.shipper_name' }], 'user:test');
    const problems = await documentProblems(deps, T, inv.documentId);
    expect(problems.map((p) => p.title).sort()).toEqual(['Invoice no. on the commercial invoice is wrong', 'Invoice total on the commercial invoice is wrong']);
    expect(problems.every((p) => p.owner_party_role === 'shipper' && p.handling === null)).toBe(true);
    // marking the same value again does not make a second problem
    await submitFieldReview(deps, T, inv.documentId, [{ path: 'commercial.total_amount', wrong: true }], 'user:test');
    expect(await documentProblems(deps, T, inv.documentId)).toHaveLength(2);
    // nothing to send yet
    expect(await requestDrafts(deps, T, inv.documentId)).toEqual([]);
    // step 2: ask for both; one is accepted only with a note
    await expect(setHandling(deps, T, problems[0]!.id, 'accept', '  ', 'user:test')).rejects.toBeInstanceOf(JobError);
    for (const p of problems) await setHandling(deps, T, p.id, 'ask', null, 'user:test');
    const [draft] = await requestDrafts(deps, T, inv.documentId);
    expect(await requestDrafts(deps, T, inv.documentId)).toHaveLength(1); // one party, one message
    expect(draft!.party_role).toBe('shipper');
    expect(draft!.party_name).toBe('NOVA GEAR TRADING CO LTD');
    expect(draft!.problems).toHaveLength(2);
    expect(draft!.subject).toBe('2 corrections to your documents (invoice INV-9)');
    expect(draft!.body).toContain('For invoice INV-9: there are 2 items on your documents to correct:');
    expect(draft!.body).toContain('- The commercial invoice shows the invoice no. as INV-9.');
    expect(draft!.body).toMatch(/- The commercial invoice shows the invoice total as 15,900\.00( [A-Z]{3})?\./);
    expect(draft!.body).not.toMatch(/%|tolerance/);
    expect(draft!.body.trim().split('\n').at(-1)).toMatch(/^Our ref: /);
    expect(draft!.to).toBeNull(); // the shipment has no contact for the shipper yet
    // step 3: pick a contact once and it is saved to the shipment
    await saveShipmentContact(deps, T, s, 'shipper', { name: 'Docs desk', email: 'Docs@Nova.example.test' }, 'user:test');
    expect((await requestDrafts(deps, T, inv.documentId))[0]).toMatchObject({ to: 'docs@nova.example.test', to_name: 'Docs desk' });
    await expect(saveShipmentContact(deps, T, s, 'shipper', { email: 'not an address' }, 'user:test')).rejects.toBeInstanceOf(JobError);
  });
  it('different parties get different messages; accepted and "we will fix it" problems are not in any request', async () => {
    const s = await newShipment();
    const pl = await addDoc(s, 'packing_list', { 'parties.consignee_name': ['QATAR SAMPLE IMPORTS WLL', 'party_name'], 'cargo.package_count': ['50 CARTONS', 'integer'], 'cargo.gross_weight_kg': ['600 KGS', 'weight_kg'] });
    await submitFieldReview(deps, T, pl.documentId, [{ path: 'cargo.package_count', wrong: true }, { path: 'cargo.gross_weight_kg', wrong: true }, { path: 'parties.consignee_name', wrong: true }], 'user:test');
    const ps = await documentProblems(deps, T, pl.documentId);
    expect(ps).toHaveLength(3);
    await setHandling(deps, T, ps[0]!.id, 'ask', null, 'user:test');
    await setHandling(deps, T, ps[1]!.id, 'internal', 'we will re-weigh', 'user:test');
    await setHandling(deps, T, ps[2]!.id, 'accept', 'consignee name is spelled this way on the LC', 'user:test');
    const drafts = await requestDrafts(deps, T, pl.documentId);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.problems.map((p) => p.id)).toEqual([ps[0]!.id]);
    const after = await documentProblems(deps, T, pl.documentId);
    expect(after.map((p) => p.id)).toContain(ps[1]!.id); // internal stays open
    expect(after.map((p) => p.id)).not.toContain(ps[2]!.id); // accepted is closed
    const state = await withTenant(db, T, async (tx) => (await tx.query(`SELECT state, state_note FROM finding WHERE id = $1`, [ps[2]!.id])).rows[0]);
    expect(state).toMatchObject({ state: 'accepted', state_note: 'consignee name is spelled this way on the LC' });
  });
});

describe('a request that names several problems', () => {
  it('shows every problem in it as waiting on the one reply', async () => {
    const s = await newShipment();
    const inv = await addDoc(s, 'commercial_invoice', { 'commercial.total_amount': ['1.00', 'money'], 'refs.invoice_no': ['X', 'reference'] });
    await submitFieldReview(deps, T, inv.documentId, [{ path: 'commercial.total_amount', wrong: true }, { path: 'refs.invoice_no', wrong: true }], 'user:test');
    const [a, b] = await documentProblems(deps, T, inv.documentId);
    const user = await newUser(db, T, 'documentation');
    await withTenant(db, T, async (tx) => {
      const mb = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address) VALUES (app_current_tenant(), $1, 'google', $2) RETURNING id`, [user.id, `box.${randomUUID().slice(0, 6)}@example.test`])).rows[0].id;
      await tx.query(`INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, also_finding_ids, mailbox_id, created_by, idempotency_key, status, from_addr, to_addrs, subject, body, content_hash, sandbox, delivered_to, delivered_subject, sent_at)
        VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'sent', 'a@example.test', '{b@example.test}', 's', 'b', 'h', true, '{a@example.test}', 's', now())`, [s, a!.id, [b!.id], mb, `user:${user.id}`, randomUUID()]);
    });
    const h = await homeData(deps, T, new Date(), `user:${user.id}`, 'Asia/Qatar');
    const ids = h.waiting.map((w) => w.finding_id);
    expect(ids).toContain(a!.id);
    expect(ids).toContain(b!.id);
    expect(h.problems.map((p) => p.finding_id)).not.toContain(b!.id);
  });
  it('a reconcile does not close a problem a person marked wrong on the document', async () => {
    const s = await newShipment();
    const inv = await addDoc(s, 'commercial_invoice', { 'commercial.total_amount': ['1.00', 'money'] });
    await submitFieldReview(deps, T, inv.documentId, [{ path: 'commercial.total_amount', wrong: true }], 'user:test');
    await reconcileShipment(deps, T, s);
    expect(await documentProblems(deps, T, inv.documentId)).toHaveLength(1);
  });
});
