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
    expect(item!.values.map((v) => v.label).sort()).toEqual(['Gross weight', 'HS code']); // one value on the document: the singular label (docs/WORDING.md)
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
