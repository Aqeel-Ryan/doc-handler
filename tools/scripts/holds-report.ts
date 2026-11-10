// Holds report (agent prototype, step 2): replays every synthetic shipment from recorded model output into a fresh
// tenant with no reviewer, then reports what extraction held back, which planted problems were found, and the cards.
//   pnpm exec tsx tools/scripts/holds-report.ts [--json out.json] [--label before]
//   LLM_SECOND_READ_MODEL=claude-opus-5-5 pnpm exec tsx tools/scripts/holds-report.ts --fill   (records missing second reads)
// Cassette mode unless --fill (replay what is recorded, call the model only for what is missing: synthetic corpus
// only, D-33). Tenants are throwaway ("Holds run …").
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createPool, withTenant } from '@marsa/db';
import { raiseCards, setAgentPrototype } from '@marsa/agent';
import { createDeps, handleJob, ingestUpload, InlineQueue, reconcileShipment } from '@marsa/module-consistency';
import { loadEnv } from '../../packages/db/src/env.ts';
import { seedReferenceTables, seedTenant } from './seed.ts';

loadEnv();
process.env.LLM_MODE = process.argv.includes('--fill') ? 'fill' : 'cassette';
process.env.OCR_MODE = 'cassette';
const args = process.argv.slice(2);
const arg = (k: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : undefined);

const CORPUS = 'fixtures/corpora/synthetic';
const truth: Array<{ job_no: string; expected_findings: Array<{ rule: string; document: string }> }> =
  JSON.parse(fs.readFileSync(path.join(CORPUS, 'ground-truth.json'), 'utf8'));
const KEY_FIELD: Record<string, string> = {
  package_count: 'cargo.package_count', gross_weight: 'cargo.gross_weight_kg', consignee_name: 'parties.consignee_name',
  shipper_name: 'parties.shipper_name', hs_code: 'cargo.hs_codes', container_check_digit: 'cargo.containers',
  goods_description: 'cargo.goods_description', latest_shipment_date: 'dates.shipped_on_board',
};
const KEY_DOC: Record<string, string> = { draft_bl: 'draft_bill_of_lading' };
const reasonKey = (reasons: string[]) => reasons.map((r) => r.replace(/ in ".*$/, '').replace(/ \(.*\)$/, '')).sort().join(' + ');

const db = createPool();
await seedReferenceTables();
const queue = new InlineQueue();
const deps = await createDeps({ db, queue });
queue.handler = (job) => handleJob(deps, job);

interface ShipmentResult {
  job: string; documents: number; heldDocuments: number; held: Array<{ doc: string; path: string; reasons: string }>;
  planted: Array<{ rule: string; document: string; found: boolean }>; findings: Array<{ rule: string; path: string; doc: string | null; owner: string }>;
  extra: number; cards: number; readingCards: number; accepted: number; heldAfter: number; second: { asked: number; accepted: number; inputTokens: number; outputTokens: number };
}
const results: ShipmentResult[] = [];

for (const dir of fs.readdirSync(path.join(CORPUS, 'shipments')).sort()) {
  const job = dir.split('_')[0]!;
  const tenantId = randomUUID();
  await seedTenant(db, tenantId, `Holds run ${tenantId.slice(0, 8)}`);
  const shipmentId = await withTenant(db, tenantId, async (tx) =>
    (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES ($1, $2) RETURNING id`, [tenantId, job])).rows[0].id as string);
  const files = fs.readdirSync(path.join(CORPUS, 'shipments', dir)).filter((f) => f.endsWith('.pdf')).sort();
  for (const f of files) await ingestUpload(deps, { tenantId, shipmentId, filename: f, bytes: fs.readFileSync(path.join(CORPUS, 'shipments', dir, f)), actor: 'system:holds-report' });
  await reconcileShipment(deps, tenantId, shipmentId);

  const r = await withTenant(db, tenantId, async (tx) => {
    const held = (await tx.query(
      `SELECT d.doc_type, x->>'path' AS path, x->'reasons' AS reasons FROM review_task t JOIN document d ON d.id = t.document_id,
         jsonb_array_elements(t.reason->'fields') x
       WHERE d.shipment_id = $1 AND t.kind = 'extraction_review' AND t.state = 'open'`, [shipmentId])).rows;
    const heldDocs = (await tx.query(
      `SELECT count(DISTINCT t.document_id)::int AS n FROM review_task t JOIN document d ON d.id = t.document_id
       WHERE d.shipment_id = $1 AND t.kind = 'extraction_review' AND t.state = 'open'`, [shipmentId])).rows[0].n as number;
    const findings = (await tx.query(
      `SELECT f.rule_id, f.field_path, d.doc_type, f.owner_party_role,
              (SELECT array_agg(DISTINCT e->>'docType') FROM jsonb_array_elements(f.evidence) e) AS evidence_docs
       FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id
       WHERE f.shipment_id = $1 AND f.state = 'open' ORDER BY f.rule_id`, [shipmentId])).rows;
    const sr = (await tx.query(
      `SELECT coalesce(sum((data->>'asked')::int), 0)::int AS asked, coalesce(sum((data->>'accepted')::int), 0)::int AS accepted,
              coalesce(sum((data->>'inputTokens')::int), 0)::int AS i, coalesce(sum((data->>'outputTokens')::int), 0)::int AS o
       FROM audit_entry WHERE action = 'document.second_read'`)).rows[0];
    return { held, heldDocs, findings, second: { asked: sr.asked, accepted: sr.accepted, inputTokens: sr.i, outputTokens: sr.o } };
  });
  const expected = truth.find((t) => t.job_no === job)?.expected_findings ?? [];
  const used = new Set<number>();
  const planted = expected.map((e) => {
    const field = KEY_FIELD[e.rule.split(' ')[1] ?? ''] ?? '?';
    const doc = KEY_DOC[e.document] ?? e.document;
    // The planted document is the subject, or (one root cause, one finding) among the documents in its evidence.
    const i = r.findings.findIndex((f, k) => !used.has(k) && f.field_path.startsWith(field) && (f.doc_type === doc || (f.evidence_docs ?? []).includes(doc)));
    if (i >= 0) used.add(i);
    return { rule: e.rule, document: e.document, found: i >= 0 };
  });
  await setAgentPrototype(db, tenantId, true, 'system:holds-report');
  const raisedIds = (await raiseCards(db, tenantId, shipmentId, 'system:holds-report', new Date())).raised;
  const after = await withTenant(db, tenantId, async (tx) => ({
    subjects: (await tx.query(`SELECT subject_key FROM agent_decision WHERE id = ANY($1)`, [raisedIds])).rows.map((x) => x.subject_key as string),
    accepted: Number((await tx.query(`SELECT count(*) FROM audit_entry WHERE action = 'field.accepted_for_checking'`)).rows[0].count),
    heldAfter: Number((await tx.query(
      `SELECT count(*) FROM review_task t JOIN document d ON d.id = t.document_id, jsonb_array_elements(t.reason->'fields') x
       WHERE d.shipment_id = $1 AND t.kind = 'extraction_review' AND t.state = 'open'`, [shipmentId])).rows[0].count),
  }));
  const cards = after.subjects.filter((k) => !k.startsWith('read:')).length;
  const readingCardCount = after.subjects.filter((k) => k.startsWith('read:')).length;
  results.push({
    job, documents: files.length, heldDocuments: r.heldDocs,
    held: r.held.map((h) => ({ doc: h.doc_type, path: h.path.replace(/\[\d+\]/g, '[*]'), reasons: reasonKey(h.reasons) })),
    planted, findings: r.findings.map((f) => ({ rule: f.rule_id, path: f.field_path, doc: f.doc_type, owner: f.owner_party_role })),
    extra: r.findings.length - used.size, cards, readingCards: readingCardCount, accepted: after.accepted, heldAfter: after.heldAfter, second: r.second,
  });
}
await db.end();

// ---- report ----
const label = arg('label') ?? 'run';
const allHeld = results.flatMap((r) => r.held);
const byField = new Map<string, Map<string, number>>();
for (const h of allHeld) {
  const m = byField.get(h.path) ?? byField.set(h.path, new Map()).get(h.path)!;
  m.set(h.reasons, (m.get(h.reasons) ?? 0) + 1);
}
console.log(`\n# Holds report (${label})\n`);
console.log(`Held values: ${allHeld.length} on ${results.reduce((n, r) => n + r.heldDocuments, 0)} of ${results.reduce((n, r) => n + r.documents, 0)} documents\n`);
console.log('| Field | Held | Reasons (count) |\n|---|---|---|');
for (const [field, m] of [...byField.entries()].sort((a, b) => [...b[1].values()].reduce((x, y) => x + y) - [...a[1].values()].reduce((x, y) => x + y))) {
  const total = [...m.values()].reduce((x, y) => x + y);
  console.log(`| ${field} | ${total} | ${[...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} (${v})`).join('; ')} |`);
}
console.log('\n| Shipment | Held docs | Planted found | Other open problems | Problem cards | Held accepted (agree) | Still held | Reading-check cards |\n|---|---|---|---|---|---|---|---|');
for (const r of results) {
  console.log(`| ${r.job} | ${r.heldDocuments}/${r.documents} | ${r.planted.filter((p) => p.found).length}/${r.planted.length}${r.planted.length ? ` (${r.planted.map((p) => `${p.rule}${p.found ? ' ✓' : ' ✗'}`).join(', ')})` : ''} | ${r.extra} | ${r.cards} | ${r.accepted} | ${r.heldAfter} | ${r.readingCards} |`);
}
const sr = results.reduce((a, r) => ({ asked: a.asked + r.second.asked, accepted: a.accepted + r.second.accepted, i: a.i + r.second.inputTokens, o: a.o + r.second.outputTokens }), { asked: 0, accepted: 0, i: 0, o: 0 });
if (sr.asked) console.log(`\nSecond read: ${sr.accepted} of ${sr.asked} held values accepted on agreement · ${sr.i} input, ${sr.o} output tokens`);
const found = results.flatMap((r) => r.planted).filter((p) => p.found).length;
const control = results.find((r) => r.job === 'MRS-4468');
console.log(`\nPlanted found with no reviewer: ${found}/${results.flatMap((r) => r.planted).length}. Control MRS-4468: ${control?.findings.length ?? '?'} open problem(s), ${control?.cards ?? '?'} card(s).`);
for (const r of results) if (r.extra) console.log(`  ${r.job} other problems: ${r.findings.map((f) => `${f.rule}@${f.doc}`).join(', ')}`);
const out = arg('json');
if (out) fs.writeFileSync(out, JSON.stringify({ label, results }, null, 2));
