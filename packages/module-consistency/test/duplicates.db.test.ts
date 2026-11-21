import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { ingestUpload, purgeCandidates, purgeShipment } from '../src/index.ts';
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

const captureOnly = () => {
  const deps = makeDeps(db);
  deps.queue.handler = async (job) => { deps.jobs.push(job.type); };
  return deps;
};
const q = (sql: string, args: unknown[] = []) => withTenant(db, T, async (tx) => (await tx.query(sql, args)).rows);

describe.skipIf(!havePdf)('a file uploaded before', () => {
  it('to another shipment: attached there too, bytes stored once, the earlier upload reported', async () => {
    const deps = captureOnly();
    const puts: string[] = [];
    const put = deps.store.put.bind(deps.store);
    deps.store.put = (async (k: string, b: Uint8Array, m?: string) => { puts.push(k); return put(k, b, m as string); }) as typeof deps.store.put;
    const s1 = await newShipment(db, T);
    const s2 = await newShipment(db, T);
    const a = await ingestUpload(deps, { tenantId: T, shipmentId: s1, filename: 'pl.pdf', bytes: pdf, actor: 'user:t' });
    const b = await ingestUpload(deps, { tenantId: T, shipmentId: s2, filename: 'pl-again.pdf', bytes: pdf, actor: 'user:t' });
    expect(b).toMatchObject({ duplicate: true, sameShipment: false, earlier: { documentId: a.documentId, shipmentId: s1 } });
    expect(b.documentId).not.toBe(a.documentId);
    const [v1, v2] = [await q(`SELECT * FROM document_version WHERE id = $1`, [a.documentVersionId]), await q(`SELECT * FROM document_version WHERE id = $1`, [b.documentVersionId])];
    expect(v2[0].object_key).toBe(v1[0].object_key);
    expect(puts.filter((k) => k.includes('/raw/'))).toHaveLength(1); // bytes stored once
    expect(deps.jobs.filter((j) => j === 'extract')).toHaveLength(2); // the second extraction hits the content cache
    expect((await q(`SELECT shipment_id FROM document WHERE id = $1`, [b.documentId]))[0].shipment_id).toBe(s2);
    const audit = await q(`SELECT data FROM audit_entry WHERE action = 'document.duplicate_upload' AND entity_id = $1`, [b.documentId]);
    expect(audit[0].data.earlier_document).toBe(a.documentId);
  });

  it('to the same shipment: nothing new is created', async () => {
    const deps = captureOnly();
    const s = await newShipment(db, T);
    const bytes = new Uint8Array([...pdf, 0x0a, 0x25, 0x31]); // different bytes from the test above
    const a = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'x.pdf', bytes, actor: 'user:t' });
    const b = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'x2.pdf', bytes, actor: 'user:t' });
    expect(b).toMatchObject({ duplicate: true, sameShipment: true, documentId: a.documentId });
    expect((await q(`SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [s]))[0].n).toBe(1);
  });

  it('email ingestion of identical bytes already on the shipment is silent (no audit entry)', async () => {
    const deps = captureOnly();
    const s = await newShipment(db, T);
    const bytes = new Uint8Array([...pdf, 0x0a, 0x25, 0x32]);
    const a = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'y.pdf', bytes, actor: 'user:t' });
    const before = (await q(`SELECT count(*)::int AS n FROM audit_entry WHERE entity_id = $1`, [a.documentId]))[0].n;
    const r = await ingestUpload(deps, { tenantId: T, shipmentId: s, filename: 'y.pdf', bytes, actor: 'service:mail-worker', source: 'email', skipIfOnShipment: true });
    expect(r.sameShipment).toBe(true);
    expect((await q(`SELECT count(*)::int AS n FROM audit_entry WHERE entity_id = $1`, [a.documentId]))[0].n).toBe(before);
  });

  it('purging one shipment keeps the stored file and cached reading still used by the other', async () => {
    const deps = captureOnly();
    await withTenant(db, T, (tx) => tx.query(`INSERT INTO company_setting (tenant_id, purge_retention_days) VALUES (app_current_tenant(), 365)
      ON CONFLICT (tenant_id) DO UPDATE SET purge_retention_days = 365`));
    const s1 = await newShipment(db, T);
    const s2 = await newShipment(db, T);
    const bytes = new Uint8Array([...pdf, 0x0a, 0x25, 0x33]);
    const a = await ingestUpload(deps, { tenantId: T, shipmentId: s1, filename: 'z.pdf', bytes, actor: 'user:t' });
    await ingestUpload(deps, { tenantId: T, shipmentId: s2, filename: 'z.pdf', bytes, actor: 'user:t' });
    const key = (await q(`SELECT object_key, content_sha256 FROM document_version WHERE id = $1`, [a.documentVersionId]))[0];
    await q(`INSERT INTO extraction (tenant_id, content_sha256, doc_type, schema_version, provider, model, prompt_version, status)
      VALUES (app_current_tenant(), $1, 'packing_list', 'v', 'p', 'm', 'pv', 'succeeded')`, [key.content_sha256]);
    await q(`UPDATE shipment SET archived_at = now() - interval '400 days' WHERE id = $1`, [s1]);
    await purgeShipment(deps, T, s1, 'user:owner');
    expect(deps.store.objects.has(key.object_key)).toBe(true);
    expect((await q(`SELECT count(*)::int AS n FROM extraction WHERE content_sha256 = $1`, [key.content_sha256]))[0].n).toBe(1);
  });
});

describe('purge retention', () => {
  it('defaults to 5 years from the archive date', async () => {
    const T2 = await newTenant(db, 'Retention default');
    const deps = makeDeps(db);
    const recent = await newShipment(db, T2);
    const old = await newShipment(db, T2);
    await withTenant(db, T2, async (tx) => {
      await tx.query(`UPDATE shipment SET archived_at = now() - interval '400 days' WHERE id = $1`, [recent]);
      await tx.query(`UPDATE shipment SET archived_at = now() - interval '1830 days' WHERE id = $1`, [old]);
    });
    const p = await purgeCandidates(deps, T2);
    expect(p.retentionDays).toBe(1825);
    expect(p.candidates.map((c) => c.id)).toEqual([old]);
    await expect(purgeShipment(deps, T2, recent, 'user:owner')).rejects.toThrow(/not archived for more than 1825 days/);
  });
});
