// Processes a directory of shipment documents end to end through the real pipeline and prints the result.
//   pnpm corpus:argus                       (cassette mode: replays recorded model output)
//   LLM_MODE=record tsx tools/scripts/run-corpus.ts <synthetic dir>   (calls Claude once and records;
//                                           refused outside the synthetic corpora, D-33)
//   tsx tools/scripts/run-corpus.ts <dir> [reference] [--fresh-tenant]
//     PDFs and images (png/jpg/tif). --fresh-tenant processes into a new throwaway tenant, so files
//     already uploaded elsewhere are not de-duplicated and nothing comes from the extraction cache
//     (use it for timing runs). Prints seconds per pipeline stage per document.
import { internalLlmMode } from '@marsa/kernel';
import fs from 'node:fs';
import path from 'node:path';
import { createPool, withTenant } from '@marsa/db';
import { createDeps, handleJob, ingestUpload, InlineQueue, reconcileShipment, setExtractionV2 } from '@marsa/module-consistency';
import { fileSink, setUsageSink } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';
import { randomUUID } from 'node:crypto';
import { DEV_TENANT_ID, seedReferenceTables, seedTenant } from './seed.ts';

loadEnv();
setUsageSink(fileSink);   // a model call needs a usage record: these runs write theirs to MARSA_USAGE_LOG
// D-08 / D-33: only synthetic documents may reach a model. Outside cassette mode, refuse any directory
// that is not under a synthetic corpus (Argus and qa hold a real bill of lading; test-corpus holds real documents).
const MODEL_ALLOWED = ['fixtures/corpora/synthetic', 'test-corpus-synthetic', 'test-corpus-parity', 'fixtures/synthetic-v2'].map((d) => path.resolve(d) + path.sep);
const llmMode = internalLlmMode();
{
  const target = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'fixtures/corpora/argus/documents') + path.sep;
  if (llmMode !== 'cassette' && !MODEL_ALLOWED.some((d) => target.startsWith(d))) {
    console.error(`refused: LLM_MODE=${llmMode} on ${target} — only synthetic corpora may be sent to a model (docs/reference/DECISIONS.md D-08, D-33)`);
    process.exit(2);
  }
}
const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dir = positional[0] ?? 'fixtures/corpora/argus/documents';
const reference = positional[1] ?? `CORPUS-${path.basename(path.dirname(path.resolve(dir)))}-${Date.now()}`;
const TENANT = flags.has('--fresh-tenant') ? randomUUID() : DEV_TENANT_ID;

const db = createPool();
await seedReferenceTables();
await seedTenant(db, TENANT, TENANT === DEV_TENANT_ID ? 'Demo Forwarder W.L.L' : `Timing run ${TENANT.slice(0, 8)}`);
if (TENANT !== DEV_TENANT_ID) console.log(`fresh tenant ${TENANT}`);
if (flags.has('--v2')) await setExtractionV2(db, TENANT, true, 'user:corpus-runner'); // the Phase 3 document types are read from the v2 catalogue
const queue = new InlineQueue();
const deps = await createDeps({ db, queue });
queue.handler = (job) => handleJob(deps, job);

const shipmentId = await withTenant(db, TENANT, async (tx) =>
  (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES ($1, $2) RETURNING id`, [TENANT, reference])).rows[0].id);
console.log(`shipment ${reference} (${shipmentId})`);

for (const file of fs.readdirSync(fs.existsSync(path.join(dir, 'documents')) ? path.join(dir, 'documents') : dir).filter((f) => /\.(pdf|png|jpe?g|tiff?)$/i.test(f)).sort()) {
  const r = await ingestUpload(deps, { tenantId: TENANT, shipmentId, filename: file, bytes: fs.readFileSync(path.join(fs.existsSync(path.join(dir, 'documents')) ? path.join(dir, 'documents') : dir, file)), actor: 'user:corpus-runner' });
  console.log(`  uploaded ${file}${r.duplicate ? ' (duplicate)' : ''}`);
}
await reconcileShipment(deps, TENANT, shipmentId);

await withTenant(db, TENANT, async (tx) => {
  const docs = (await tx.query(`SELECT v.filename, d.doc_type, d.status, d.status_detail FROM document d JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1 ORDER BY v.filename`, [shipmentId])).rows;
  console.log('\nDocuments');
  for (const d of docs) console.log(`  ${d.filename.padEnd(36)} ${String(d.doc_type).padEnd(24)} ${d.status}${d.status_detail ? ` — ${d.status_detail}` : ''}`);
  const STAGES = ['cleanup_s', 'ocr_s', 'classify_s', 'extract_s', 'vision_s', 'validators_s', 'total_s'] as const;
  const timed = (await tx.query(`SELECT v.filename, v.stage_timings AS t FROM document d JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1 ORDER BY v.filename`, [shipmentId])).rows;
  console.log('\nSeconds per stage (- = stage did not run)');
  console.log(`  ${'document'.padEnd(36)} ${['cleanup', 'ocr', 'classify', 'extract', 'vision', 'validate', 'total'].map((h) => h.padStart(9)).join('')}  ended`);
  const sec = (v: unknown) => (v == null ? '-' : Number(v).toFixed(1)).padStart(9);
  for (const r of timed) {
    console.log(`  ${r.filename.slice(0, 36).padEnd(36)} ${STAGES.map((k) => sec(r.t?.[k])).join('')}  ${r.t?.ended ?? '?'}${r.t?.extract_cached ? ' (extraction cached)' : ''}`);
  }
  const dl = (await tx.query(`SELECT kind, due_at, timezone FROM deadline WHERE shipment_id = $1 ORDER BY due_at`, [shipmentId])).rows;
  console.log('\nDeadlines');
  for (const d of dl) console.log(`  ${d.kind.padEnd(14)} ${d.due_at.toISOString()}  (${d.timezone})`);
  const tasks = (await tx.query(`SELECT t.kind, t.reason->>'message' AS msg, v.filename FROM review_task t JOIN document d ON d.id = t.document_id JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1 AND t.state = 'open'`, [shipmentId])).rows;
  console.log(`\nOpen review tasks: ${tasks.length}`);
  for (const t of tasks) console.log(`  ${t.filename}: ${t.kind} — ${t.msg}`);
  const fs_ = (await tx.query(`SELECT rule_id, severity, field_path, subject_key, title, detail, deadline_at FROM finding WHERE shipment_id = $1 AND state = 'open' ORDER BY rule_id`, [shipmentId])).rows;
  console.log(`\nOpen findings: ${fs_.length}`);
  for (const f of fs_) console.log(`  [${f.rule_id}] ${f.field_path} @ ${f.subject_key}\n      ${f.detail}`);
  const sup = (await tx.query(`SELECT rule_id, reason, min_confidence, detail FROM suppressed_candidate WHERE shipment_id = $1`, [shipmentId])).rows;
  console.log(`\nSuppressed candidates: ${sup.length}`);
  for (const s of sup) console.log(`  [${s.rule_id}] ${s.reason} (min confidence ${s.min_confidence}) ${JSON.stringify(s.detail)}`);
});
await db.end();
