import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { normaliseValue, seedReferenceData, type DocType, type FieldType, type LlmProvider, type OcrProvider, type VisionReader } from '@marsa/kernel';
import { InlineQueue, type Deps } from '../src/deps.ts';
import { handleJob, RULES_DIR } from '../src/factory.ts';
import { MemoryObjectStore, NoopScanner, PdfTextLayerOcr } from '@marsa/platform';
import { loadRules } from '../src/reconcile/rules-loader.ts';
import { seedReferenceTables, seedTenant } from '../../../tools/scripts/seed.ts';

loadEnv();

export const noLlm: LlmProvider = {
  id: 'none',
  structure: async () => { throw new Error('LLM must not be called in this test'); },
  classify: async () => { throw new Error('LLM must not be called in this test'); },
};

export async function setupDb(): Promise<Db> {
  await migrate();
  await seedReferenceTables();
  return createPool();
}

export function ownerClient() {
  return new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
}

export async function newTenant(db: Db, name = 'Test Forwarder', opts: { requirements?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  await seedTenant(db, id, `${name} ${id.slice(0, 6)}`, opts);
  return id;
}

export function makeDeps(db: Db, opts: { now?: Date; llm?: LlmProvider; ocr?: OcrProvider; vision?: VisionReader } = {}): Deps & { queue: InlineQueue; jobs: string[]; store: MemoryObjectStore } {
  const queue = new InlineQueue();
  const jobs: string[] = [];
  const deps = {
    db, store: new MemoryObjectStore(), scanner: new NoopScanner(), ocr: opts.ocr ?? new PdfTextLayerOcr(), llm: opts.llm ?? noLlm, ...(opts.vision ? { vision: opts.vision } : {}),
    ref: seedReferenceData(), rules: loadRules(RULES_DIR), queue, now: () => opts.now ?? new Date('2026-01-10T00:00:00Z'),
    maxPagesWithoutConfirmation: 30, jobs,
  };
  queue.handler = async (job) => {
    jobs.push(job.type);
    await handleJob(deps, job);
  };
  return deps;
}

export async function newShipment(db: Db, tenantId: string, ref = `S-${randomUUID().slice(0, 8)}`, retrospective = false): Promise<string> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `INSERT INTO shipment (tenant_id, reference, is_retrospective, direction, mode, origin_country, destination_country)
     VALUES (app_current_tenant(), $1, $2, 'import', 'LCL', 'KR', 'QA') RETURNING id`, [ref, retrospective])).rows[0].id);
}

type FieldSpec = [raw: string, type: FieldType, confidence?: number, verifications?: Record<string, 'verified' | 'failed' | 'cannot_verify'>];

/** Inserts a document with already-extracted fields, bypassing extraction (for reconcile-level tests). */
export async function addDocument(db: Db, tenantId: string, shipmentId: string, docType: DocType, fields: Record<string, FieldSpec>, status = 'applied') {
  return withTenant(db, tenantId, async (tx) => {
    const sha = createHash('sha256').update(randomUUID()).digest('hex');
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`t:${sha}`])).rows[0].id;
    const doc = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', $3) RETURNING id`, [shipmentId, docType, status])).rows[0].id;
    const ver = (await tx.query(
      `INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
       VALUES (app_current_tenant(), $1, 1, $2, 'k', $3, 'application/pdf', 1, $4, 'skipped_dev') RETURNING id`, [doc, sha, `${docType}.pdf`, env])).rows[0].id;
    const ids: Record<string, string> = {};
    for (const [path, [raw, type, conf = 0.99, ver_]] of Object.entries(fields)) {
      const n = normaliseValue(type, raw, { dateOrder: 'DMY' });
      if (!n.ok) throw new Error(n.error);
      const f = (await tx.query(
        `INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'llm') RETURNING id`, [ver, path, raw, JSON.stringify(n.value), type, conf])).rows[0].id;
      ids[path] = f;
      for (const [vid, status] of Object.entries(ver_ ?? {})) {
        await tx.query(`INSERT INTO verification_result (tenant_id, extracted_field_id, verifier_id, status, source, checked_at, detail)
          VALUES (app_current_tenant(), $1, $2, $3, 'offline_algorithm', now(), 'test')`, [f, vid, status]);
      }
    }
    return { documentId: doc as string, versionId: ver as string, fieldIds: ids };
  });
}

export async function setDeadline(db: Db, tenantId: string, shipmentId: string, kind: string, dueAt: string, tz = 'Asia/Seoul') {
  await withTenant(db, tenantId, (tx) => tx.query(
    `INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, $2, $3, $4)
     ON CONFLICT (shipment_id, kind) DO UPDATE SET due_at = EXCLUDED.due_at`, [shipmentId, kind, dueAt, tz]));
}

/** Gross-weight discrepancy: B/L, CFS receipt and invoice at 171 kg, packing list at 176.5 kg. */
export async function weightMismatchShipment(db: Db, tenantId: string, opts: { retrospective?: boolean } = {}) {
  const s = await newShipment(db, tenantId, undefined, opts.retrospective);
  await setDeadline(db, tenantId, s, 'si_cutoff', '2026-01-15T03:00:00Z');
  for (const dt of ['final_bill_of_lading', 'cfs_cargo_receipt', 'commercial_invoice'] as const) {
    await addDocument(db, tenantId, s, dt, { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
  }
  const pl = await addDocument(db, tenantId, s, 'packing_list', { 'cargo.gross_weight_kg': ['GROSS 176.500 KGS', 'weight_kg'] });
  return { shipmentId: s, packingList: pl };
}
