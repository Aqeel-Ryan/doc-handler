import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { assertMayMessage, OutboundBlocked } from '@marsa/kernel';
import { ingestUpload, queries, reconcileShipment, setFindingState, submitFieldReview } from '../src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb, weightMismatchShipment } from './testkit.ts';

let db: Db;
let T: string;
beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db);
});
afterAll(async () => db.end());

const openFindings = (s: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM finding WHERE shipment_id = $1 AND state = 'open'`, [s])).rows);

describe('reconcile produces a delta, never a fresh batch', () => {
  it('opens once; a re-run changes nothing', async () => {
    const deps = makeDeps(db);
    const { shipmentId } = await weightMismatchShipment(db, T);
    const first = await reconcileShipment(deps, T, shipmentId);
    expect(first.opened).toHaveLength(1);
    const second = await reconcileShipment(deps, T, shipmentId);
    expect(second).toMatchObject({ opened: [], reopened: [], resolved: [], unchanged: 1 });
    const [f] = await openFindings(shipmentId);
    expect(f.rule_id).toBe('R6.gross_weight');
    expect(f.subject_key).toBe('packing_list');
    expect(f.deadline_at.toISOString()).toBe('2026-01-14T21:00:00.000Z');
    expect(f.owner_party_role).toBe('shipper');
  });

  it('a corrected value closes the finding and cancels its cadence in the same transaction', async () => {
    const deps = makeDeps(db);
    const { shipmentId, packingList } = await weightMismatchShipment(db, T);
    await reconcileShipment(deps, T, shipmentId);
    const [f] = await openFindings(shipmentId);
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO scheduled_action (tenant_id, kind, idempotency_key, due_at, payload) VALUES (app_current_tenant(), 'chase', $1, now(), $2)`,
      [`chase:${f.id}:1`, JSON.stringify({ finding_id: f.id })]));
    await submitFieldReview(deps, T, packingList.documentId, [{ path: 'cargo.gross_weight_kg', value: '171.000 KGS' }], 'user:test');
    expect(await openFindings(shipmentId)).toHaveLength(0);
    await withTenant(db, T, async (tx) => {
      expect((await tx.query(`SELECT state FROM finding WHERE id = $1`, [f.id])).rows[0].state).toBe('resolved');
      expect((await tx.query(`SELECT state FROM scheduled_action WHERE payload->>'finding_id' = $1`, [f.id])).rows[0].state).toBe('cancelled');
    });
  });

  it('data dropping below the confidence threshold does NOT resolve an open finding', async () => {
    const deps = makeDeps(db);
    const { shipmentId, packingList } = await weightMismatchShipment(db, T);
    await reconcileShipment(deps, T, shipmentId);
    await withTenant(db, T, (tx) => tx.query(`UPDATE extracted_field SET confidence = 0.5 WHERE id = $1`, [packingList.fieldIds['cargo.gross_weight_kg']]));
    const r = await reconcileShipment(deps, T, shipmentId);
    expect(r.resolved).toHaveLength(0);
    expect(await openFindings(shipmentId)).toHaveLength(1);
  });

  it('a human verdict is never overwritten by a re-run', async () => {
    const deps = makeDeps(db);
    const { shipmentId } = await weightMismatchShipment(db, T);
    await reconcileShipment(deps, T, shipmentId);
    const [f] = await openFindings(shipmentId);
    await setFindingState(deps, T, f.id, 'accepted', 'user:test', 'shipper confirmed 176.5 includes pallet');
    const r = await reconcileShipment(deps, T, shipmentId);
    expect(r).toMatchObject({ opened: [], reopened: [] });
  });

  it('low-confidence discrepancies are suppressed and logged, never shown', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    await addDocument(db, T, s, 'final_bill_of_lading', { 'cargo.gross_weight_kg': ['171 KGS', 'weight_kg'] });
    await addDocument(db, T, s, 'packing_list', { 'cargo.gross_weight_kg': ['200 KGS', 'weight_kg', 0.85] }, 'review');
    const r = await reconcileShipment(deps, T, s);
    expect(r.opened).toHaveLength(0);
    expect(r.suppressed).toBe(1);
    await withTenant(db, T, async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM suppressed_candidate WHERE shipment_id = $1`, [s])).rows[0].n).toBe(1);
    });
  });
});

describe('retrospective isolation (SPEC §9) — every commit', () => {
  it('findings on a retrospective shipment are retrospective, absent from Today, and cannot be messaged', async () => {
    const deps = makeDeps(db);
    const { shipmentId } = await weightMismatchShipment(db, T, { retrospective: true });
    await reconcileShipment(deps, T, shipmentId);
    const [f] = await openFindings(shipmentId);
    expect(f.mode).toBe('retrospective');
    const today = await queries.today(db, T, deps.now());
    expect(today.find((x) => x.id === f.id)).toBeUndefined();
    const ship = await withTenant(db, T, async (tx) => (await tx.query(`SELECT is_retrospective FROM shipment WHERE id = $1`, [shipmentId])).rows[0]);
    expect(() => assertMayMessage({ finding: f, shipment: ship, recipientIsClient: true, humanApproved: true, tenantAutonomyGranted: true })).toThrow(OutboundBlocked);
  });
});

describe('calibration (SPEC §5.4)', () => {
  it('auto-disables a rule for the tenant above 15% false positives', async () => {
    const tenant = await newTenant(db, 'Calibration');
    const deps = makeDeps(db);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const { shipmentId } = await weightMismatchShipment(db, tenant);
      const r = await reconcileShipment(deps, tenant, shipmentId);
      ids.push(r.opened[0]!);
    }
    for (const id of ids.slice(0, 8)) await setFindingState(deps, tenant, id, 'accepted', 'user:t');
    await setFindingState(deps, tenant, ids[8]!, 'false_positive', 'user:t');
    const last = await setFindingState(deps, tenant, ids[9]!, 'false_positive', 'user:t');
    expect(last?.calibration).toMatchObject({ fpRate: 0.2, sample: 10, disabled: true });
    const { shipmentId } = await weightMismatchShipment(db, tenant);
    expect((await reconcileShipment(deps, tenant, shipmentId)).opened).toHaveLength(0);
  });

  it('accepted and waived do not count as false positives', async () => {
    const tenant = await newTenant(db, 'Calibration2');
    const deps = makeDeps(db);
    for (let i = 0; i < 10; i++) {
      const { shipmentId } = await weightMismatchShipment(db, tenant);
      const r = await reconcileShipment(deps, tenant, shipmentId);
      await setFindingState(deps, tenant, r.opened[0]!, i % 2 ? 'accepted' : 'waived', 'user:t');
    }
    const { shipmentId } = await weightMismatchShipment(db, tenant);
    expect((await reconcileShipment(deps, tenant, shipmentId)).opened).toHaveLength(1);
  });
});

describe('ingest', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const pdf = new Uint8Array(fs.readFileSync(path.join(root, 'test-corpus/documents/05_packing_list.pdf')));

  it('dedupes identical bytes by constraint and extracts once', async () => {
    const deps = makeDeps(db);
    deps.queue.handler = async (job) => { deps.jobs.push(job.type); }; // capture only
    const s = await newShipment(db, T);
    const a = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'pl.pdf', bytes: pdf, actor: 'user:t' });
    const b = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'pl-forwarded.pdf', bytes: pdf, actor: 'user:t' });
    expect(b).toMatchObject({ duplicate: true, documentId: a.documentId });
    expect(deps.jobs.filter((j) => j === 'extract')).toHaveLength(1);
    expect(deps.store.objects.size).toBeGreaterThan(0); // raw persisted
  });

  it('stores nothing for a duplicate upload', async () => {
    const deps = makeDeps(db);
    deps.queue.handler = async (job) => { deps.jobs.push(job.type); };
    const s = await newShipment(db, T);
    await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'pl.pdf', bytes: pdf, actor: 'user:t' });
    const stored = deps.store.objects.size;
    const b = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'pl-again.pdf', bytes: pdf, actor: 'user:t' });
    expect(b.duplicate).toBe(true);
    expect(deps.store.objects.size).toBe(stored);
  });

  it('marks the document failed when extraction fails for good, and an upload of the same file retries it', async () => {
    const tenant = await newTenant(db, 'Failing OCR');
    const deps = makeDeps(db);
    const text = deps.ocr;
    deps.ocr = { id: 'down', pageCount: (b, m) => text.pageCount(b, m), extract: async () => { throw new Error('fetch failed'); } };
    const s = await newShipment(db, tenant);
    await expect(ingestUpload(deps, { tenantId: tenant, shipmentId: s, filename: 'pl.pdf', bytes: pdf, actor: 'user:t' })).rejects.toThrow(/fetch failed/);
    const status = () => withTenant(db, tenant, async (tx) => (await tx.query(`SELECT status, status_detail FROM document WHERE shipment_id = $1`, [s])).rows[0]);
    expect(await status()).toMatchObject({ status: 'failed', status_detail: expect.stringMatching(/fetch failed/) });

    deps.queue.handler = async (job) => { deps.jobs.push(job.type); };
    const r = await ingestUpload(deps, { tenantId: tenant, shipmentId: s, filename: 'pl.pdf', bytes: pdf, actor: 'user:t' });
    expect(r).toMatchObject({ duplicate: true, retried: true });
    expect(deps.jobs).toEqual(['extract', 'extract']);
    expect(await status()).toMatchObject({ status: 'received', status_detail: null });
  });

  it('the database itself rejects a second version with the same bytes', async () => {
    await expect(withTenant(db, T, (tx) => tx.query(
      `INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
       SELECT tenant_id, document_id, 99, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan FROM document_version LIMIT 1`)))
      .rejects.toThrow(/duplicate key/);
  });

  it('rejects disallowed extensions and spoofed content', async () => {
    const deps = makeDeps(db);
    const s = await newShipment(db, T);
    await expect(ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'x.exe', bytes: pdf, actor: 'u' })).rejects.toThrow(/not accepted/);
    await expect(ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'x.pdf', bytes: new TextEncoder().encode('MZ...'), actor: 'u' })).rejects.toThrow(/not a .pdf/);
  });

  it('refuses beyond the page guard without confirmation', async () => {
    const deps = makeDeps(db);
    deps.maxPagesWithoutConfirmation = 0;
    const tenant = await newTenant(db, 'Page guard'); // T already holds these bytes, which would return the existing document
    const s = await newShipment(db, tenant);
    await expect(ingestUpload(deps, { tenantId: tenant, shipmentId: s, filename: 'pl.pdf', bytes: pdf, actor: 'u' })).rejects.toThrow(/exceeds/);
  });
});
