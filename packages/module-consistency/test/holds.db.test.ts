import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { RULES_DIR } from '../src/factory.ts';
import { loadRules } from '../src/reconcile/rules-loader.ts';
import { acceptAgreeingHolds, triageHolds } from '../src/review/holds.ts';
import { reconcileShipment } from '../src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

let db: Db;
let T: string;
const rules = loadRules(RULES_DIR);
const now = new Date('2026-11-10T08:00:00Z');

async function hold(documentId: string, path: string, reasons = ['model: likely']) {
  await withTenant(db, T, (tx) => tx.query(
    `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', $2)`,
    [documentId, JSON.stringify({ reason: 'critical_fields_below_threshold', message: 'Some critical fields need confirmation.', fields: [{ path, confidence: 0.85, reasons }] })]));
  await withTenant(db, T, (tx) => tx.query(`UPDATE document SET status = 'review' WHERE id = $1`, [documentId]));
}

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Holds');
});
afterAll(async () => db.end());

describe('held values and reconciliation (D-43)', () => {
  it('a held value that agrees is accepted for checking: its review item closes and the reason stays in the audit trail', async () => {
    const s = await newShipment(db, T);
    await addDocument(db, T, s, 'commercial_invoice', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
    await addDocument(db, T, s, 'final_bill_of_lading', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
    const pl = await addDocument(db, T, s, 'packing_list', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg', 0.85] }, 'review');
    await hold(pl.documentId, 'cargo.gross_weight_kg');
    const n = await withTenant(db, T, async (tx) => {
      const t = await triageHolds(tx, rules, now, T, s);
      expect(t.agrees.map((a) => a.path)).toEqual(['cargo.gross_weight_kg']);
      expect(t.check).toEqual([]);
      return acceptAgreeingHolds(tx, t, 'system:test');
    });
    expect(n).toBe(1);
    const after = await withTenant(db, T, async (tx) => ({
      task: (await tx.query(`SELECT state FROM review_task WHERE document_id = $1`, [pl.documentId])).rows[0].state,
      doc: (await tx.query(`SELECT status FROM document WHERE id = $1`, [pl.documentId])).rows[0].status,
      audit: (await tx.query(`SELECT data FROM audit_entry WHERE action = 'field.accepted_for_checking' AND entity_id = $1`, [pl.fieldIds['cargo.gross_weight_kg']])).rows[0]?.data,
    }));
    expect(after).toMatchObject({ task: 'done', doc: 'applied', audit: { hold_reasons: ['model: likely'], value: '171.000 KGS' } });
    // running it again changes nothing
    expect(await withTenant(db, T, async (tx) => acceptAgreeingHolds(tx, await triageHolds(tx, rules, now, T, s), 'system:test'))).toBe(0);
  });

  it('a held value that disagrees asks for a reading check, and never becomes a problem by itself (C4)', async () => {
    const s = await newShipment(db, T);
    await addDocument(db, T, s, 'commercial_invoice', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
    await addDocument(db, T, s, 'final_bill_of_lading', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
    const pl = await addDocument(db, T, s, 'packing_list', { 'cargo.gross_weight_kg': ['176.500 KGS', 'weight_kg', 0.85] }, 'review');
    await hold(pl.documentId, 'cargo.gross_weight_kg');
    const summary = await reconcileShipment(makeDeps(db, { now }), T, s);
    expect(summary.opened).toEqual([]);
    const t = await withTenant(db, T, (tx) => triageHolds(tx, rules, now, T, s));
    expect(t.check).toMatchObject([{ path: 'cargo.gross_weight_kg', why: 'disagrees', raw: '176.500 KGS' }]);
    expect(t.agrees).toEqual([]);
  });

  it('a document no rule compares is checked directly against the confident values on the others', async () => {
    const s = await newShipment(db, T);
    await addDocument(db, T, s, 'commercial_invoice', { 'cargo.gross_weight_kg': ['24,680.00 kg', 'weight_kg'] });
    await addDocument(db, T, s, 'packing_list', { 'cargo.gross_weight_kg': ['24,680.00 kg', 'weight_kg'] });
    const q = await addDocument(db, T, s, 'quotation', { 'cargo.gross_weight_kg': ['24,680.00 kg', 'weight_kg', 0.85] }, 'review');
    await hold(q.documentId, 'cargo.gross_weight_kg');
    const t = await withTenant(db, T, (tx) => triageHolds(tx, rules, now, T, s));
    expect(t.agrees.map((a) => a.docType)).toEqual(['quotation']);
    expect(t.check).toEqual([]);
  });

  it('a held value no other document carries asks for a reading check', async () => {
    const s = await newShipment(db, T);
    const bc = await addDocument(db, T, s, 'booking_confirmation', { 'cutoffs.vgm': ['09/10/2026 16:00', 'datetime', 0.9] }, 'review');
    await hold(bc.documentId, 'cutoffs.vgm', ['day/month order not provable from this document']);
    const t = await withTenant(db, T, (tx) => triageHolds(tx, rules, now, T, s));
    expect(t.check).toMatchObject([{ path: 'cutoffs.vgm', why: 'only_document' }]);
  });
});
