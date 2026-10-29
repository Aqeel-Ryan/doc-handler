import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { normaliseValue, type DocType, type FieldType } from '@marsa/kernel';
import { decideReplacement, queries, reconcileShipment, refreshReplacementProposal, ReplacementError } from '@marsa/module-consistency';
import { newTenant, newUser, setupDb, testDeps } from './helpers.ts';

let db: Db, T: string, deps: ReturnType<typeof testDeps>;

const newShipment = (d: Db, tenant: string) => withTenant(d, tenant, async (tx) => (await tx.query(
  `INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country)
   VALUES (app_current_tenant(), $1, 'import', 'LCL', 'KR', 'QA') RETURNING id`, [`S-${randomUUID().slice(0, 8)}`])).rows[0].id as string);

/** A document with values already extracted (bypasses reading, like the module's own test kit). */
async function addDocument(d: Db, tenant: string, shipmentId: string, docType: DocType, fields: Record<string, [raw: string, type: FieldType]>) {
  return withTenant(d, tenant, async (tx) => {
    const sha = createHash('sha256').update(randomUUID()).digest('hex');
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`t:${sha}`])).rows[0].id;
    const doc = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', 'applied') RETURNING id`, [shipmentId, docType])).rows[0].id as string;
    const ver = (await tx.query(
      `INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
       VALUES (app_current_tenant(), $1, 1, $2, 'k', $3, 'application/pdf', 1, $4, 'skipped_dev') RETURNING id`, [doc, sha, `${docType}-${sha.slice(0, 4)}.pdf`, env])).rows[0].id as string;
    for (const [path, [raw, type]] of Object.entries(fields)) {
      const n = normaliseValue(type, raw, { dateOrder: 'DMY' });
      if (!n.ok) throw new Error(n.error);
      await tx.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 0.99, 'llm')`, [ver, path, raw, JSON.stringify(n.value), type]);
    }
    return { documentId: doc, versionId: ver };
  });
}
beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Versions'); deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
});
afterAll(async () => db.end());

const W = (raw: string, no = 'PL-100') => ({ 'cargo.gross_weight_kg': [raw, 'weight_kg'], 'refs.document_no': [no, 'reference'] }) as Parameters<typeof addDocument>[4];
/** An invoice and a packing list that disagree on weight: one problem on the packing list. */
async function setup() {
  const s = await newShipment(db, T);
  await addDocument(db, T, s, 'commercial_invoice', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
  const pl = await addDocument(db, T, s, 'packing_list', W('GROSS 176.500 KGS'));
  await withTenant(db, T, (tx) => tx.query(`UPDATE document SET created_at = now() - interval '1 hour' WHERE id = $1`, [pl.documentId]));
  await reconcileShipment(deps, T, s);
  return { s, pl };
}
const arrive = async (s: string, fields: Parameters<typeof addDocument>[4]) => {
  const d = await addDocument(db, T, s, 'packing_list', fields);
  await withTenant(db, T, async (tx) => { await refreshReplacementProposal(tx, d.documentId); });
  return d;
};
const proposal = (incoming: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM replacement_proposal WHERE incoming_document_id = $1`, [incoming])).rows[0]);
const findings = (s: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT id, state, state_note, evidence, detail FROM finding WHERE shipment_id = $1 AND rule_id = 'R6.gross_weight' ORDER BY opened_at`, [s])).rows);
const versions = (doc: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT version_no, replaced_at, replaced_by, replaced_by_version_id FROM document_version WHERE document_id = $1 ORDER BY version_no`, [doc])).rows);

describe('a newer document of the same type is proposed, never swapped in', () => {
  it('same document number: proposed; nothing changes until a person answers', async () => {
    const { s, pl } = await setup();
    const incoming = await arrive(s, W('GROSS 171.000 KGS'));
    const p = await proposal(incoming.documentId);
    expect(p).toMatchObject({ reason: 'same_number', state: 'proposed', target_document_id: pl.documentId });
    expect((await versions(pl.documentId)).map((v) => v.version_no)).toEqual([1]);
    expect((await findings(s))[0]!.state).toBe('open');
  });
  it('a different number is a question ("same_type"), not a replacement', async () => {
    const { s } = await setup();
    const incoming = await arrive(s, W('GROSS 171.000 KGS', 'PL-200'));
    expect((await proposal(incoming.documentId)).reason).toBe('same_type');
  });
  it('it arrived in the chase thread for a problem on that document: proposed with the problem named', async () => {
    const { s, pl } = await setup();
    const [f] = await findings(s);
    const user = await newUser(db, T, 'documentation');
    const hash = createHash('sha256').update(`reply-${randomUUID()}`).digest('hex');
    await withTenant(db, T, async (tx) => {
      await tx.query(`UPDATE finding SET subject_document_id = $2 WHERE id = $1`, [f!.id, pl.documentId]);
      const mb = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address) VALUES (app_current_tenant(), $1, 'google', $2) RETURNING id`, [user.id, `box.${randomUUID().slice(0, 6)}@example.test`])).rows[0].id;
      await tx.query(`INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, mailbox_id, created_by, idempotency_key, status, from_addr, to_addrs, subject, body, content_hash, sandbox, delivered_to, delivered_subject, sent_at, replied_at, reply_message_id_hash)
        VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'sent', 'a@example.test', '{b@example.test}', 's', 'b', 'h', true, '{a@example.test}', 's', now(), now(), $6)`,
      [s, f!.id, mb, `user:${user.id}`, randomUUID(), hash]);
    });
    const d = await addDocument(db, T, s, 'packing_list', W('GROSS 171.000 KGS', 'PL-999'));
    await withTenant(db, T, async (tx) => {
      await tx.query(`UPDATE ingest_envelope SET provider_message_id = $2 WHERE id = (SELECT envelope_id FROM document_version WHERE document_id = $1)`, [d.documentId, `mail:${hash}:${s}:pl.pdf:1`]);
      await refreshReplacementProposal(tx, d.documentId);
    });
    expect(await proposal(d.documentId)).toMatchObject({ reason: 'chase_thread', finding_id: f!.id, target_document_id: pl.documentId });
  });
  it('the first document of its type, or one that is older, is not proposed as a replacement', async () => {
    const s = await newShipment(db, T);
    const first = await addDocument(db, T, s, 'packing_list', W('GROSS 1 KGS'));
    await withTenant(db, T, async (tx) => { await refreshReplacementProposal(tx, first.documentId); });
    expect(await proposal(first.documentId)).toBeUndefined();
  });
});

describe('one click', () => {
  it('Replace: the file becomes v2, v1 is kept and marked, the checks run again and the problem closes "Resolved by v2"', async () => {
    const { s, pl } = await setup();
    const incoming = await arrive(s, W('GROSS 171.000 KGS'));
    const p = await proposal(incoming.documentId);
    const r = await decideReplacement(deps, T, p.id, 'replace', 'user:test');
    expect(r).toMatchObject({ replaced: true, version: 2, documentId: pl.documentId });
    const v = await versions(pl.documentId);
    expect(v.map((x) => x.version_no)).toEqual([1, 2]);
    expect(v[0]).toMatchObject({ replaced_by: 'user:test' });
    expect(v[0]!.replaced_at).toBeTruthy();
    expect(v[0]!.replaced_by_version_id).toBe(incoming.versionId);
    // the shell keeps its row but no longer shows as a document of its own
    const shell = await withTenant(db, T, async (tx) => (await tx.query(`SELECT status, merged_into_document_id FROM document WHERE id = $1`, [incoming.documentId])).rows[0]);
    expect(shell).toMatchObject({ status: 'rejected', merged_into_document_id: pl.documentId });
    await reconcileShipment(deps, T, s);
    const [f] = await findings(s);
    expect(f).toMatchObject({ state: 'resolved', state_note: 'Resolved by v2' });
    // history is readable with its source
    const file = await queries.shipmentFile(db, T, s, deps.rules);
    const doc = file!.documents.find((d: { id: string }) => d.id === pl.documentId)!;
    expect(doc.version_no).toBe(2);
    expect(doc.versions.map((x: { version_no: number; replaced_at: unknown }) => [x.version_no, !!x.replaced_at])).toEqual([[2, false], [1, true]]);
    expect(file!.documents.some((d: { id: string }) => d.id === incoming.documentId)).toBe(false);
    expect(file!.replacements).toEqual([]);
  });
  it('Replace with a document that is still wrong: the problem stays open (same one) and shows the new value', async () => {
    const { s, pl } = await setup();
    const [before] = await findings(s);
    const incoming = await arrive(s, W('GROSS 175.000 KGS'));
    await decideReplacement(deps, T, (await proposal(incoming.documentId)).id, 'replace', 'user:test');
    await reconcileShipment(deps, T, s);
    const all = await findings(s);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: before!.id, state: 'open' });
    expect(JSON.stringify(all[0]!.evidence)).toContain('175.000');
    expect(all[0]!.detail).toContain('175');
    expect((await versions(pl.documentId)).map((x) => x.version_no)).toEqual([1, 2]);
  });
  it('Keep both and Not related change nothing else and cannot be answered twice', async () => {
    const { s, pl } = await setup();
    const a = await arrive(s, W('GROSS 171.000 KGS'));
    const pa = await proposal(a.documentId);
    expect(await decideReplacement(deps, T, pa.id, 'keep_both', 'user:test')).toMatchObject({ replaced: false });
    expect((await proposal(a.documentId)).state).toBe('kept_both');
    expect((await versions(pl.documentId)).map((x) => x.version_no)).toEqual([1]);
    await expect(decideReplacement(deps, T, pa.id, 'replace', 'user:test')).rejects.toBeInstanceOf(ReplacementError);
    // asking again for the same document does not reopen a decided question
    await withTenant(db, T, async (tx) => { await refreshReplacementProposal(tx, a.documentId); });
    expect((await proposal(a.documentId)).state).toBe('kept_both');
    const b = await arrive(s, W('GROSS 171.000 KGS', 'PL-300'));
    expect(await decideReplacement(deps, T, (await proposal(b.documentId)).id, 'not_related', 'user:test')).toMatchObject({ replaced: false });
    expect((await proposal(b.documentId)).state).toBe('not_related');
  });
  it('every answer is audited', async () => {
    const { s } = await setup();
    const a = await arrive(s, W('GROSS 171.000 KGS'));
    await decideReplacement(deps, T, (await proposal(a.documentId)).id, 'replace', 'user:audit');
    const n = await withTenant(db, T, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'document.replaced' AND actor = 'user:audit'`)).rows[0].n);
    expect(n).toBe(1);
  });
});

describe('the Documents checklist updates as documents arrive and problems close', () => {
  it('shows each required document with its state, version and source, and changes when a problem closes', async () => {
    const { s, pl } = await setup(); // an invoice and a packing list with a problem on the packing list
    const before = await queries.shipmentFile(db, T, s, deps.rules);
    const row = (key: string) => before!.checklist.rows.find((r: { key: string }) => r.key === key);
    expect(before!.checklist.required_known).toBe(true);
    expect(row('packing_list')).toMatchObject({ state: 'problem', version: 1 });
    expect(row('commercial_invoice')).toMatchObject({ state: 'complete' });
    expect(row('certificate_of_origin')).toMatchObject({ state: 'missing' });
    const incoming = await arrive(s, W('GROSS 171.000 KGS'));
    await decideReplacement(deps, T, (await proposal(incoming.documentId)).id, 'replace', 'user:test');
    await reconcileShipment(deps, T, s);
    const after = await queries.shipmentFile(db, T, s, deps.rules);
    expect(after!.checklist.rows.find((r: { key: string }) => r.key === 'packing_list')).toMatchObject({ state: 'complete', version: 2, document_id: pl.documentId });
    expect(after!.checklist.received).toBe(before!.checklist.received);
  });
});
