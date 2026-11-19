import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { examplesFor, queries, submitFieldReview } from '../src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

/** A person's confirmation or correction is kept as an example for THEIR company only, with where the value was read. */
let db: Db;
let A: string, B: string;
beforeAll(async () => { db = await setupDb(); A = await newTenant(db, 'EvidenceA'); B = await newTenant(db, 'EvidenceB'); });
afterAll(async () => db.end());

async function doc(tenant: string) {
  const s = await newShipment(db, tenant);
  const d = await addDocument(db, tenant, s, 'packing_list', { 'cargo.gross_weight_kg': ['GROSS 176.500 KGS', 'weight_kg', 0.6], 'cargo.package_count': ['50 CARTONS', 'integer', 0.6] }, 'review');
  await withTenant(db, tenant, (tx) => tx.query(
    `UPDATE extracted_field SET snippet = $2, page = 1, bbox = $3 WHERE id = $1`, [d.fieldIds['cargo.gross_weight_kg'], '(Gross weight) ⏎ GROSS 176.500 KGS ⏎ (Net)', JSON.stringify({ x0: 0.1, y0: 0.2, x1: 0.4, y1: 0.25 })]));
  return d;
}

describe('evidence and examples', () => {
  it('the snippet and the box are in the review data and the field provenance', async () => {
    const d = await doc(A);
    const review = await queries.documentForReview(db, A, d.documentId);
    const f = review!.fields.find((x: { path: string }) => x.path === 'cargo.gross_weight_kg')!;
    expect(f.snippet).toContain('Gross weight');
    expect(f.bbox).toMatchObject({ x0: 0.1 });
    const prov = await queries.fieldProvenance(db, A, d.fieldIds['cargo.gross_weight_kg']!);
    expect(prov!.field.snippet).toContain('Gross weight');
  });

  it('a correction is stored with what was read and where; a confirmation is stored as such; the evidence follows the new row', async () => {
    const deps = makeDeps(db);
    const d = await doc(A);
    await submitFieldReview(deps, A, d.documentId, [{ path: 'cargo.gross_weight_kg', value: '171.000 KGS' }, { path: 'cargo.package_count' }], 'user:reviewer');
    const rows = (await withTenant(db, A, (tx) => tx.query(`SELECT path, read_value, correct_value, outcome, snippet, page, created_by FROM extraction_example WHERE document_version_id = $1 ORDER BY path`, [d.versionId]))).rows;
    expect(rows).toEqual([
      { path: 'cargo.gross_weight_kg', read_value: 'GROSS 176.500 KGS', correct_value: '171.000 KGS', outcome: 'corrected', snippet: '(Gross weight) ⏎ GROSS 176.500 KGS ⏎ (Net)', page: 1, created_by: 'user:reviewer' },
      { path: 'cargo.package_count', read_value: '50 CARTONS', correct_value: '50 CARTONS', outcome: 'confirmed', snippet: null, page: null, created_by: 'user:reviewer' },
    ]);
    const now = (await withTenant(db, A, (tx) => tx.query(`SELECT snippet FROM extracted_field WHERE document_version_id = $1 AND path = 'cargo.gross_weight_kg' AND superseded_at IS NULL`, [d.versionId]))).rows[0];
    expect(now.snippet).toContain('Gross weight'); // the corrected value still shows what the page said around the original read
  });

  it('examplesFor returns this company\'s corrections only, newest first, and never another company\'s', async () => {
    const mine = await withTenant(db, A, (tx) => examplesFor(tx, 'packing_list', 'cargo.gross_weight_kg'));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => e.outcome === 'corrected')).toBe(true);
    expect(mine[0]).toMatchObject({ read_value: 'GROSS 176.500 KGS', correct_value: '171.000 KGS' });
    expect(await withTenant(db, B, (tx) => examplesFor(tx, 'packing_list', 'cargo.gross_weight_kg'))).toEqual([]);
    // and B's own correction is B's alone
    const deps = makeDeps(db);
    const d = await doc(B);
    await submitFieldReview(deps, B, d.documentId, [{ path: 'cargo.gross_weight_kg', value: '999.000 KGS' }], 'user:b');
    expect((await withTenant(db, B, (tx) => examplesFor(tx, 'packing_list', 'cargo.gross_weight_kg'))).map((e) => e.correct_value)).toEqual(['999.000 KGS']);
    expect((await withTenant(db, A, (tx) => examplesFor(tx, 'packing_list', 'cargo.gross_weight_kg'))).map((e) => e.correct_value)).not.toContain('999.000 KGS');
  });

  it('the examples go with the document they came from', async () => {
    const d = await doc(A);
    await submitFieldReview(makeDeps(db), A, d.documentId, [{ path: 'cargo.package_count', value: '51 CARTONS' }], 'user:x');
    expect(Number((await withTenant(db, A, (tx) => tx.query(`SELECT count(*) AS n FROM extraction_example WHERE document_version_id = $1`, [d.versionId]))).rows[0].n)).toBe(1);
    await withTenant(db, A, async (tx) => {
      await tx.query(`DELETE FROM extracted_field WHERE document_version_id = $1`, [d.versionId]);
      await tx.query(`DELETE FROM review_task WHERE document_id = $1`, [d.documentId]);
      await tx.query(`DELETE FROM document_version WHERE id = $1`, [d.versionId]);
    });
    expect(Number((await withTenant(db, A, (tx) => tx.query(`SELECT count(*) AS n FROM extraction_example WHERE document_version_id = $1`, [d.versionId]))).rows[0].n)).toBe(0);
  });
});
