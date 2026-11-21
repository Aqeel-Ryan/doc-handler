import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import type { LlmProvider } from '@marsa/kernel';
import { ingestUpload, markExtractionFailed, processDocumentVersion, queries, retryExtraction, ReviewError } from '../src/index.ts';
import { addDocument, makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

let db: Db;
let T: string;
beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db);
});
afterAll(async () => db.end());

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Sample PDFs: the synced data folder if present, else the Argus set tracked in test-corpus/.
const ARGUS = [path.join(root, 'fixtures/corpora/argus/documents'), path.join(root, 'test-corpus/documents')].find((d) => fs.existsSync(d)) ?? path.join(root, 'test-corpus/documents');
const havePdf = fs.existsSync(ARGUS);
const pdf = (name: string) => new Uint8Array(fs.readFileSync(path.join(ARGUS, name)));

// What an environment with a missing or rejected API key looks like to the pipeline.
const rejectedKey: LlmProvider = {
  id: 'rejected',
  structure: async () => { throw new Error('authentication_error: invalid x-api-key'); },
  classify: async () => { throw new Error('authentication_error: invalid x-api-key'); },
};

const tasks = (documentId: string) => withTenant(db, T, async (tx) => (await tx.query(
  `SELECT kind, state, reason->>'reason' AS reason, completed_by FROM review_task WHERE document_id = $1 ORDER BY created_at`, [documentId])).rows);

describe.skipIf(!havePdf)('retry extraction', () => {
  it('re-runs a document whose extraction could not run, and offers it again if it fails again', async () => {
    const deps = makeDeps(db, { llm: rejectedKey });
    const s = await newShipment(db, T);
    const { documentId } = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'pl.pdf', bytes: pdf('05_packing_list.pdf'), actor: 'user:t' });

    let file = await queries.shipmentFile(db, T, s);
    expect(file!.documents[0]).toMatchObject({ status: 'review', can_retry_extraction: true });
    const extractsBefore = deps.jobs.filter((j) => j === 'extract').length;

    expect(await retryExtraction(deps, T, { documentId }, 'user:t')).toBe(1);
    expect(deps.jobs.filter((j) => j === 'extract').length).toBe(extractsBefore + 1);

    // The key is still rejected: back in review with one open retryable task, the old one cancelled by the user.
    expect(await tasks(documentId)).toEqual([
      { kind: 'extraction_review', state: 'cancelled', reason: 'extraction_unavailable', completed_by: 'user:t' },
      { kind: 'extraction_review', state: 'open', reason: 'extraction_unavailable', completed_by: null },
    ]);
    file = await queries.shipmentFile(db, T, s);
    expect(file!.documents[0]).toMatchObject({ status: 'review', can_retry_extraction: true });
    const audited = await withTenant(db, T, async (tx) => (await tx.query(
      `SELECT actor FROM audit_entry WHERE entity_id = $1 AND action = 'document.extraction_retried'`, [documentId])).rows);
    expect(audited).toEqual([{ actor: 'user:t' }]);
  });

  it('retries every such document on a shipment and leaves the others alone', async () => {
    const deps = makeDeps(db, { llm: rejectedKey });
    const s = await newShipment(db, T);
    await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'ci.pdf', bytes: pdf('03_commercial_invoice.pdf'), actor: 'user:t' });
    await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'coo.pdf', bytes: pdf('09_certificate_of_origin.pdf'), actor: 'user:t' });
    const applied = await addDocument(db, T, s, 'booking_confirmation', {});

    expect(await retryExtraction(deps, T, { shipmentId: s }, 'user:t')).toBe(2);
    const file = await queries.shipmentFile(db, T, s);
    expect(file!.documents.find((d: { id: string }) => d.id === applied.documentId)).toMatchObject({ status: 'applied', can_retry_extraction: false });
  });

  it('sends a document whose stored file is gone to review at once, without offering a retry', async () => {
    const deps = makeDeps(db, { llm: rejectedKey });
    deps.queue.handler = async (job) => { deps.jobs.push(job.type); }; // hold extraction until the file is gone
    const s = await newShipment(db, T);
    const { documentId, documentVersionId } = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'do.pdf', bytes: pdf('12_delivery_order.pdf'), actor: 'user:t' });
    deps.store.objects.clear();

    await processDocumentVersion(deps, T, documentVersionId);
    expect(await tasks(documentId)).toEqual([{ kind: 'extraction_review', state: 'open', reason: 'file_missing', completed_by: null }]);
    const file = await queries.shipmentFile(db, T, s);
    expect(file!.documents[0]).toMatchObject({ status: 'review', can_retry_extraction: false });
    expect(file!.documents[0].status_detail).toMatch(/stored file .* is missing/);
  });

  it('records a job that ran out of attempts on its document, and makes it retryable', async () => {
    const deps = makeDeps(db, { llm: rejectedKey });
    const s = await newShipment(db, T);
    const stuck = await addDocument(db, T, s, 'arrival_notice', {}, 'extracting');
    const done = await addDocument(db, T, s, 'packing_list', {}, 'applied');

    await markExtractionFailed(deps, T, stuck.versionId, 'connect ETIMEDOUT');
    await markExtractionFailed(deps, T, done.versionId, 'connect ETIMEDOUT');

    const file = await queries.shipmentFile(db, T, s);
    const byId = (id: string) => file!.documents.find((d: { id: string }) => d.id === id);
    expect(byId(stuck.documentId)).toMatchObject({ status: 'review', can_retry_extraction: true });
    expect(byId(stuck.documentId).status_detail).toMatch(/stopped after repeated errors: connect ETIMEDOUT/);
    expect(byId(done.documentId)).toMatchObject({ status: 'applied', can_retry_extraction: false });
  });

  it('refuses a document whose extraction did not fail', async () => {
    const deps = makeDeps(db, { llm: rejectedKey });
    const s = await newShipment(db, T);
    const { documentId } = await addDocument(db, T, s, 'packing_list', {}, 'review');
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', $2)`,
      [documentId, JSON.stringify({ reason: 'critical_fields_below_threshold' })]));

    await expect(retryExtraction(deps, T, { documentId }, 'user:t')).rejects.toBeInstanceOf(ReviewError);
    expect(await retryExtraction(deps, T, { shipmentId: s }, 'user:t')).toBe(0);
    expect(await tasks(documentId)).toEqual([{ kind: 'extraction_review', state: 'open', reason: 'critical_fields_below_threshold', completed_by: null }]);
  });
});
