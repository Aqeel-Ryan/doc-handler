import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { typeOfPath } from '@marsa/kernel';
import { answerPairing, extractionV2Enabled, reconcileShipment, reextractShipment, setExtractionV2, submitFieldReview } from '../src/index.ts';
import { postprocessWith } from '../src/extract/postprocess.ts';
import { v2Spec } from '../src/extract-v2/spec.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';
import { invoice, layoutAndOutput, packing, packingBad, type DocStub } from './v2/synthetic.ts';

let db: Db;
let T: string;
beforeAll(async () => { db = await setupDb(); T = await newTenant(db); });
afterAll(async () => db.end());

const fieldsOf = (stub: DocStub) => {
  const { layout, output } = layoutAndOutput(stub);
  return Object.fromEntries(postprocessWith(v2Spec(stub.docType), layout, output).map((c) => [c.path, [c.raw, typeOfPath(c.path)!]])) as Parameters<typeof addDocument>[4];
};
const shipmentWith = async (...stubs: DocStub[]) => {
  const shipmentId = await newShipment(db, T);
  const docs = [];
  for (const s of stubs) docs.push(await addDocument(db, T, shipmentId, s.docType, fieldsOf(s)));
  return { shipmentId, docs };
};
const open = (shipmentId: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT rule_id, subject_key, owner_party_role, subject_document_id FROM finding WHERE shipment_id = $1 AND state = 'open' ORDER BY rule_id, subject_key`, [shipmentId])).rows);

describe('extraction v2 switch', () => {
  it('is OFF for a new company, and turning it on or off is audited', async () => {
    expect(await extractionV2Enabled(db, T)).toBe(false);
    await setExtractionV2(db, T, true, 'user:test');
    expect(await extractionV2Enabled(db, T)).toBe(true);
    await setExtractionV2(db, T, false, 'user:test');
    expect(await extractionV2Enabled(db, T)).toBe(false);
    const n = await withTenant(db, T, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action LIKE 'settings.extraction_v2_%'`)).rows[0].n);
    expect(n).toBe(2);
  });
});

describe('with v2 OFF nothing changes', () => {
  it('v2 checks are not run, even when the documents carry lines, legs and containers', async () => {
    const { shipmentId } = await shipmentWith(invoice, packingBad);
    await reconcileShipment(makeDeps(db), T, shipmentId);
    expect((await open(shipmentId)).filter((f) => f.rule_id.startsWith('V2.'))).toEqual([]);
    const tasks = await withTenant(db, T, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM review_task WHERE kind = 'pairing'`)).rows[0].n);
    expect(tasks).toBe(0);
  });
});

describe('with v2 ON', () => {
  it('opens findings on the right document, once; a corrected value resolves them', async () => {
    await setExtractionV2(db, T, true, 'user:test');
    const deps = makeDeps(db);
    const { shipmentId, docs } = await shipmentWith(invoice, packingBad);
    const first = await reconcileShipment(deps, T, shipmentId);
    const v2 = (await open(shipmentId)).filter((f) => f.rule_id.startsWith('V2.'));
    expect(v2.map((f) => f.rule_id).sort()).toEqual(['V2.line.qty', 'V2.line.weight', 'V2.totals.weight']);
    expect(v2.every((f) => f.owner_party_role === 'shipper' && f.subject_document_id === docs[1]!.documentId)).toBe(true);
    expect(first.opened.length).toBeGreaterThanOrEqual(3);
    const again = await reconcileShipment(deps, T, shipmentId);
    expect(again.opened).toEqual([]);
    // the shipper's corrected copy: fix the wrong quantity and weight, as a person confirming the right value would.
    // Container 2 (210 kg) is wrong too: with the total corrected to 600 kg the containers would add up to 610 kg.
    await submitFieldReview(deps, T, docs[1]!.documentId, [{ path: 'packing.lines[0].quantity', value: '100' }, { path: 'packing.lines[2].gross_weight_kg', value: '400 KGS' }, { path: 'cargo.gross_weight_kg', value: '600 KGS' }, { path: 'cargo.containers[1].weight_kg', value: '200 KGS' }], 'user:test');
    expect((await open(shipmentId)).filter((f) => f.rule_id.startsWith('V2.'))).toEqual([]);
  });

  it('a pairing question becomes a task; the answer is stored and closes it', async () => {
    await setExtractionV2(db, T, true, 'user:test');
    const deps = makeDeps(db);
    const twin = { ...packing, groups: { ...packing.groups, 'packing.lines': [...packing.groups!['packing.lines']!, { ...packing.groups!['packing.lines']![0]!, line_no: '' }].map((l, i) => (i === 0 ? { ...l, line_no: '' } : l)) } };
    const { shipmentId, docs } = await shipmentWith(invoice, twin);
    await reconcileShipment(deps, T, shipmentId);
    const task = async () => withTenant(db, T, async (tx) => (await tx.query(`SELECT state, reason FROM review_task WHERE document_id = $1 AND kind = 'pairing' ORDER BY created_at DESC LIMIT 1`, [docs[1]!.documentId])).rows[0]);
    const t = await task();
    expect(t.state).toBe('open');
    const item = t.reason.items[0];
    expect(item.why).toBe('ambiguous');
    await answerPairing(deps, T, docs[1]!.documentId, t.reason.items.map((q: { invoiceLine: number; candidates: number[] }) => ({ invoiceLine: q.invoiceLine, packingLine: q.candidates[0]! })), 'user:test');
    expect((await task()).state).toBe('cancelled');
    const decided = await withTenant(db, T, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM pairing_decision WHERE document_id = $1`, [docs[1]!.documentId])).rows[0].n);
    expect(decided).toBe(t.reason.items.length);
  });

  it('a pairing answer is only accepted on a packing list', async () => {
    const { docs } = await shipmentWith(invoice);
    await expect(answerPairing(makeDeps(db), T, docs[0]!.documentId, [{ invoiceLine: 0, packingLine: 0 }], 'user:test')).rejects.toThrow(/packing list/);
  });
});

describe('reading again is only ever on request, with a cost note', () => {
  it('queues one extraction per current document and says how many calls', async () => {
    const { shipmentId } = await shipmentWith(invoice, packing);
    const queued: string[] = [];
    const deps = { ...makeDeps(db), queue: { enqueue: async (j: { type: string }) => { queued.push(j.type); } } };
    expect(queued).toEqual([]);
    const r = await reextractShipment(deps as never, T, shipmentId, 'user:test');
    expect(r.queued).toBe(2);
    expect(queued).toEqual(['extract', 'extract']);
    expect(r.note).toContain('2 calls');
  });
});
