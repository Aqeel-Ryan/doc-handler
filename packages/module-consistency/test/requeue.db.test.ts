import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { DEFAULT_MAX_READ_ATTEMPTS, ingestUpload, readAgain, requeueWaitingDocuments, ReviewError, type Job } from '../src/index.ts';
import { makeDeps, newShipment, newTenant, setupDb } from './testkit.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Sample PDFs are local data, kept out of git (CI has none): tests that need them are skipped without them.
const PDF = path.join(root, 'test-corpus/documents/05_packing_list.pdf');
const havePdf = fs.existsSync(PDF);
const pdf = havePdf ? new Uint8Array(fs.readFileSync(PDF)) : new Uint8Array();

let db: Db;
let T: string;
beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db);
});
afterAll(async () => db.end());

/** Deps whose queue records jobs and runs nothing: as if the reading job was lost. */
const lostJobs = () => {
  const deps = makeDeps(db);
  const jobs: Job[] = [];
  deps.queue.handler = async (job) => { jobs.push(job); };
  return { deps, jobs };
};
const q = (sql: string, args: unknown[] = []) => withTenant(db, T, async (tx) => (await tx.query(sql, args)).rows);
const upload = async (deps: ReturnType<typeof makeDeps>, tag: string) =>
  ingestUpload(deps, { tenantId: T, shipmentId: await newShipment(db, T), filename: `${tag}.pdf`, bytes: new Uint8Array([...pdf, 0x0a, ...Buffer.from(tag)]), actor: 'user:t' });

describe.skipIf(!havePdf)('documents stuck "being read"', () => {
  it('a new company is listed for the worker sweep (trigger)', async () => {
    const rows = (await db.query(`SELECT 1 FROM tenant_directory WHERE tenant_id = $1`, [T])).rows;
    expect(rows).toHaveLength(1);
  });

  it('the sweep queues a document again once it has waited too long, and leaves fresh ones alone', async () => {
    const { deps, jobs } = lostJobs();
    const old = await upload(deps, 'old');
    const fresh = await upload(deps, 'fresh');
    await q(`UPDATE document_version SET created_at = now() - interval '30 minutes' WHERE id = $1`, [old.documentVersionId]);
    jobs.length = 0;
    await requeueWaitingDocuments(deps, 10);
    const versions = jobs.filter((j) => j.type === 'extract' && j.tenantId === T).map((j) => (j as { documentVersionId: string }).documentVersionId);
    expect(versions).toContain(old.documentVersionId);
    expect(versions).not.toContain(fresh.documentVersionId);
  });

  it('a document already read is never queued again by the sweep', async () => {
    const { deps, jobs } = lostJobs();
    const done = await upload(deps, 'done');
    await q(`UPDATE document SET status = 'applied' WHERE id = $1`, [done.documentId]);
    await q(`UPDATE document_version SET created_at = now() - interval '30 minutes' WHERE id = $1`, [done.documentVersionId]);
    jobs.length = 0;
    await requeueWaitingDocuments(deps, 10);
    expect(jobs.some((j) => j.type === 'extract' && j.documentVersionId === done.documentVersionId)).toBe(false);
  });

  it('"Read it again" queues the latest version and is written to the audit log', async () => {
    const { deps, jobs } = lostJobs();
    const d = await upload(deps, 'again');
    jobs.length = 0;
    await readAgain(deps, T, d.documentId, 'user:t');
    expect(jobs).toEqual([{ type: 'extract', tenantId: T, documentVersionId: d.documentVersionId }]);
    expect(await q(`SELECT 1 FROM audit_entry WHERE action = 'document.read_again' AND entity_id = $1`, [d.documentId])).toHaveLength(1);
  });

  it('"Read it again" is refused for a document that is not waiting to be read', async () => {
    const { deps, jobs } = lostJobs();
    const d = await upload(deps, 'checked');
    await q(`UPDATE document SET status = 'review' WHERE id = $1`, [d.documentId]);
    jobs.length = 0;
    await expect(readAgain(deps, T, d.documentId, 'user:t')).rejects.toBeInstanceOf(ReviewError);
    expect(jobs).toEqual([]);
  });

  it('gives up after 3 tries: the document goes to a person, with a review item and an audit entry', async () => {
    expect(DEFAULT_MAX_READ_ATTEMPTS).toBe(3);
    const { deps, jobs } = lostJobs();
    const d = await upload(deps, 'never-read');
    const mine = () => jobs.filter((j) => j.type === 'extract' && j.documentVersionId === d.documentVersionId).length;
    jobs.length = 0;
    // Waiting time 0 so each sweep counts as the next try (the real sweep waits 10 minutes between tries).
    for (let i = 1; i <= 3; i++) {
      await requeueWaitingDocuments(deps, 0);
      expect(mine()).toBe(i);
      expect((await q(`SELECT status FROM document WHERE id = $1`, [d.documentId]))[0].status).toBe('received');
    }
    expect((await q(`SELECT requeue_count FROM document_version WHERE id = $1`, [d.documentVersionId]))[0].requeue_count).toBe(3);

    const r = await requeueWaitingDocuments(deps, 0);
    expect(mine()).toBe(3); // not queued a fourth time
    expect(r.toPerson).toBeGreaterThanOrEqual(1);
    const doc = (await q(`SELECT status, status_detail FROM document WHERE id = $1`, [d.documentId]))[0];
    expect(doc.status).toBe('review');
    expect(doc.status_detail).toMatch(/tried to read this document several times/);
    expect(await q(`SELECT 1 FROM review_task WHERE document_id = $1 AND kind = 'extraction_review' AND state = 'open'`, [d.documentId])).toHaveLength(1);
    expect(await q(`SELECT 1 FROM audit_entry WHERE action = 'document.read_gave_up' AND entity_id = $1`, [d.documentId])).toHaveLength(1);

    await requeueWaitingDocuments(deps, 0); // no longer waiting: left alone
    expect(mine()).toBe(3);
  });

  it('tries are spaced out: a sweep soon after a try does not count as another', async () => {
    const { deps, jobs } = lostJobs();
    const d = await upload(deps, 'spaced');
    await q(`UPDATE document_version SET created_at = now() - interval '30 minutes' WHERE id = $1`, [d.documentVersionId]);
    jobs.length = 0;
    await requeueWaitingDocuments(deps, 10);
    await requeueWaitingDocuments(deps, 10);
    expect(jobs.filter((j) => j.type === 'extract' && j.documentVersionId === d.documentVersionId)).toHaveLength(1);
    expect((await q(`SELECT requeue_count FROM document_version WHERE id = $1`, [d.documentVersionId]))[0].requeue_count).toBe(1);
  });
});
