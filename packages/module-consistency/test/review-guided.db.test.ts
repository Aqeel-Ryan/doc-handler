import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { queries, reconcileShipment, submitFieldReview } from '../src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

let db: Db;
let T: string;
beforeAll(async () => { db = await setupDb(); T = await newTenant(db); });
afterAll(async () => db.end());

/** A document in review with an open extraction_review task, as extraction leaves it. */
async function inReview(shipmentId: string, docType: 'commercial_invoice' | 'packing_list', fields: Parameters<typeof addDocument>[4]) {
  const d = await addDocument(db, T, shipmentId, docType, fields, 'review');
  await withTenant(db, T, async (tx) => {
    await tx.query(`UPDATE extracted_field SET is_critical = true WHERE document_version_id = $1 AND path LIKE 'cargo.%'`, [d.versionId]);
    await tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', '{}')`, [d.documentId]);
  });
  return d;
}
/** As extraction leaves a value it could not parse: the text as printed, no normalised value, low certainty. */
async function unparsed(fieldId: string, raw: string) {
  await withTenant(db, T, (tx) => tx.query(`UPDATE extracted_field SET value_raw = $2, value_norm = NULL, confidence = 0.4 WHERE id = $1`, [fieldId, raw]));
}
const openTasks = (documentId: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT kind FROM review_task WHERE document_id = $1 AND state = 'open'`, [documentId])).rows);

describe('guided review: items and closing', () => {
  it('lists each document with something open, with the values to confirm by name and page', async () => {
    const s = await newShipment(db, T);
    const d = await inReview(s, 'commercial_invoice', {
      'refs.invoice_no': ['INV-77', 'reference', 0.99], 'cargo.gross_weight_kg': ['171 KGS', 'weight_kg', 0.5], 'cargo.hs_codes[0]': ['8708.29', 'hs_code', 0.6],
    });
    await withTenant(db, T, (tx) => tx.query(`UPDATE extracted_field SET page = 2 WHERE id = $1`, [d.fieldIds['cargo.gross_weight_kg']]));
    const [item] = await queries.reviewItems(db, T, { shipmentId: s });
    expect(item).toMatchObject({ document_id: d.documentId, document_no: 'INV-77', doc_type: 'commercial_invoice' });
    expect(item!.values.map((v) => v.label).sort()).toEqual(['Gross weight', 'HS code']); // one value on the document: the singular label (docs/reference/WORDING.md)
    expect(item!.values.find((v) => v.label === 'Gross weight')!.page).toBe(2);
  });

  it('saving the last value of an item closes it: the next item comes first and the finished one never comes back', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const a = await inReview(s, 'commercial_invoice', { 'cargo.gross_weight_kg': ['171 KGS', 'weight_kg', 0.5] });
    const b = await inReview(s, 'packing_list', { 'cargo.gross_weight_kg': ['171 KGS', 'weight_kg', 0.5] });
    expect((await queries.reviewItems(db, T, { shipmentId: s })).map((i) => i.document_id)).toEqual([a.documentId, b.documentId]);
    const r = await submitFieldReview(deps, T, a.documentId, [{ path: 'cargo.gross_weight_kg' }], 'user:test');
    expect(r).toMatchObject({ closed: true, openTasks: 0 });
    expect((await queries.reviewItems(db, T, { shipmentId: s })).map((i) => i.document_id)).toEqual([b.documentId]);
    expect(await queries.reviewItems(db, T, { documentId: a.documentId })).toEqual([]);
    // again, and after a reconcile: still gone
    await reconcileShipment(deps, T, s);
    expect((await queries.reviewItems(db, T, { shipmentId: s })).map((i) => i.document_id)).toEqual([b.documentId]);
  });

  it('a value the person confirms satisfies the "could not be checked" task raised for it', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'commercial_invoice', { 'cargo.gross_weight_kg': ['171 KGS', 'weight_kg', 0.5], 'commercial.currency': ['XXX', 'currency', 0.99] });
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'manual_verification', $2)`,
      [d.documentId, JSON.stringify({ kind: 'cannot_verify', message: 'commercial.currency: XXX not in the loaded currency subset' })]));
    expect((await openTasks(d.documentId)).map((t) => t.kind).sort()).toEqual(['extraction_review', 'manual_verification']);
    const r = await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.gross_weight_kg' }, { path: 'commercial.currency' }], 'user:test');
    expect(r.closed).toBe(true);
  });

  it('a document with nothing read lists the critical values to type in', async () => {
    const s = await newShipment(db, T);
    const d = await addDocument(db, T, s, 'packing_list', {}, 'review');
    await withTenant(db, T, (tx) => tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', '{"reason":"extraction_unavailable"}')`, [d.documentId]));
    const [item] = await queries.reviewItems(db, T, { documentId: d.documentId });
    expect(item!.values).toEqual([]);
    expect(item!.to_enter.map((e) => e.label)).toContain('Gross weight');
  });
});

describe('an invalid HS code is a problem on the shipment, never a block on confirming', () => {
  it('confirms a 3-digit HS code, closes the item, and opens "HS code 123 on Commercial invoice has 3 digits; expected 4, 6, 8 or 12"', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'commercial_invoice', { 'cargo.hs_codes[0]': ['123456', 'hs_code', 0.6] });
    await unparsed(d.fieldIds['cargo.hs_codes[0]']!, '123');
    const r = await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.hs_codes[0]' }], 'user:test');
    expect(r.closed).toBe(true);
    await withTenant(db, T, async (tx) => {
      const f = (await tx.query(`SELECT value_raw, value_norm, confidence FROM extracted_field WHERE document_version_id = $1 AND path = 'cargo.hs_codes[0]' AND superseded_at IS NULL`, [d.versionId])).rows[0];
      expect(f).toMatchObject({ value_raw: '123', confidence: 1 });
    });
    await reconcileShipment(deps, T, s);
    const found = await withTenant(db, T, async (tx) => (await tx.query(`SELECT rule_id, title, state, evidence FROM finding WHERE shipment_id = $1 AND state = 'open'`, [s])).rows);
    const f = found.find((x) => x.rule_id === 'R9.hs_code_format');
    expect(f?.title).toBe('HS code 123 on Commercial invoice has 3 digits; expected 4, 6, 8 or 12');
  });

  it('a well-formed code raises nothing, and correcting a bad one resolves the problem', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'commercial_invoice', { 'cargo.hs_codes[0]': ['12345', 'hs_code', 0.6] });
    await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.hs_codes[0]' }], 'user:test');
    await reconcileShipment(deps, T, s);
    const open = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT rule_id FROM finding WHERE shipment_id = $1 AND state = 'open' AND rule_id = 'R9.hs_code_format'`, [s])).rows);
    expect(await open()).toHaveLength(1);
    await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.hs_codes[0]', value: '870829' }], 'user:test');
    await reconcileShipment(deps, T, s);
    expect(await open()).toHaveLength(0);
  });

  it('a container number with a typo can be confirmed too (the ISO 6346 rule reports it)', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'packing_list', { 'cargo.containers[0].number': ['KOCU4905694', 'container_no', 0.5] });
    await unparsed(d.fieldIds['cargo.containers[0].number']!, 'KOCU49056');
    const r = await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.containers[0].number' }], 'user:test');
    expect(r.closed).toBe(true);
  });
});

describe('review: several containers on one document', () => {
  const current = (versionId: string) => withTenant(db, T, async (tx) => (await tx.query(
    `SELECT path, value_raw FROM extracted_field WHERE document_version_id = $1 AND superseded_at IS NULL ORDER BY path`, [versionId])).rows as Array<{ path: string; value_raw: string }>);
  const twoContainers = {
    'cargo.containers[0].number': ['MSKU1234565', 'container_no', 0.99], 'cargo.containers[0].weight_kg': ['18,500 KGS', 'weight_kg', 0.99],
    'cargo.containers[1].number': ['MSKU2345671', 'container_no', 0.99], 'cargo.containers[1].weight_kg': ['19,200 KGS', 'weight_kg', 0.99],
  } as Parameters<typeof addDocument>[4];

  it('removing a container removes all its values at once, keeps the others, and is audited', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'packing_list', twoContainers);
    // a value decided on the removed container in the same save is not written back
    await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.containers[1].weight_kg', value: '1 KGS' }, { path: 'cargo.containers[1]', removeItem: true }], 'user:test');
    expect((await current(d.versionId)).map((r) => r.path)).toEqual(['cargo.containers[0].number', 'cargo.containers[0].weight_kg']);
    const audits = await withTenant(db, T, async (tx) => (await tx.query(
      `SELECT data FROM audit_entry WHERE action = 'review.item_removed' AND entity_id = $1`, [d.documentId])).rows);
    expect(audits).toHaveLength(1);
    expect(audits[0].data).toMatchObject({ item: 'cargo.containers[1]' });
    expect(audits[0].data.removed.map((x: { path: string }) => x.path).sort()).toEqual(['cargo.containers[1].number', 'cargo.containers[1].weight_kg']);
  });

  it('only an item of a group can be removed, and only one that has values', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'packing_list', twoContainers);
    await expect(submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.gross_weight_kg', removeItem: true }], 'user:test')).rejects.toThrow(/only an item of a group/);
    await expect(submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.containers[5]', removeItem: true }], 'user:test')).rejects.toThrow(/nothing to remove/);
  });

  it('a container the reading missed is added with its number first, then its figures', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    const d = await inReview(s, 'packing_list', twoContainers);
    await expect(submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.containers[2].weight_kg', value: '5,000 KGS' }], 'user:test')).rejects.toThrow(/cargo\.containers\[2\]: enter the Container no\. first/);
    await submitFieldReview(deps, T, d.documentId, [
      { path: 'cargo.containers[2].number', value: 'TGHU3456780' }, { path: 'cargo.containers[2].weight_kg', value: '5,000 KGS' }, { path: 'cargo.containers[2].volume_cbm', value: '12.5 CBM' },
    ], 'user:test');
    const rows = await current(d.versionId);
    expect(rows.filter((r) => r.path.startsWith('cargo.containers[2].'))).toEqual([
      { path: 'cargo.containers[2].number', value_raw: 'TGHU3456780' }, { path: 'cargo.containers[2].volume_cbm', value_raw: '12.5 CBM' }, { path: 'cargo.containers[2].weight_kg', value_raw: '5,000 KGS' },
    ]);
    // a value added later to a container that now exists needs no number in the same save
    await submitFieldReview(deps, T, d.documentId, [{ path: 'cargo.containers[2].hs_code', value: '0808.10' }], 'user:test');
    expect((await current(d.versionId)).some((r) => r.path === 'cargo.containers[2].hs_code')).toBe(true);
  });
});
