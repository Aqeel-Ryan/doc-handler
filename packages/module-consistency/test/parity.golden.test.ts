import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { CassetteLlmProvider, CassetteVisionReader, ClaudeLlmProvider, ClaudeVisionReader, fileSink, setUsageSink } from '@marsa/platform';
import { CASSETTE_DIR, llmModels, ocrFromEnv, visionFromEnv } from '../src/factory.ts';
import { ingestUpload, reconcileShipment, setExtractionV2 } from '../src/index.ts';
import { SYNTHETIC_ONLY } from '../src/eval/score.ts';
import { makeDeps, newTenant, setupDb } from './testkit.ts';

/**
 * The accuracy gate for the Phase 3 document types (CMR, air waybill, sea waybill, DG declaration, phytosanitary and health certificates, VGM), on made-up
 * documents: a PDF and four degraded scans of each (skew, speckle, low resolution, phone photo; test-corpus-parity, made by `pnpm fixtures:parity`).
 * Read through the real pipeline with recorded model output and recorded OCR. Fails if any kind of document reads worse than the committed baseline.
 * It never skips: with no baseline it fails and says how to make one.   refresh on purpose:  UPDATE_GOLDEN_BASELINE=1 pnpm test:golden
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'test-corpus-parity');
const BASELINE = path.join(root, 'fixtures/golden/parity.baseline.json');
const REPORT = path.join(root, 'docs/records/PARITY-EVAL.md');
interface Truth { file: string; doc_type: string; variant: string; scanned: boolean; fields: Record<string, string | string[]> }
const truth = JSON.parse(fs.readFileSync(path.join(dir, 'ground-truth.json'), 'utf8')) as Truth[];

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The expected value is found in the read value: equal once spaces and punctuation are ignored, or a number followed by its unit ("600" in "600 KGS"). */
function matches(want: string, got: string | null): boolean {
  if (!got) return false;
  const w = squash(want), g = squash(got);
  if (!w || !g) return false;
  return g === w || (/^\d+$/.test(w) && new RegExp(`^${w}(?!\\d)`).test(g)) || (w.length >= 6 && g.includes(w));
}
function groupRe(p: string): RegExp {
  const m = /^(cargo\.containers|dg\.items|invoice\.lines)\.([a-z_]+)$/.exec(p);
  return m ? new RegExp(`^${m[1]!.replace(/\./g, '\\.')}\\[\\d+\\]\\.${m[2]}$`) : new RegExp(`^${p.replace(/\./g, '\\.')}$`);
}

let db: Db;
interface Result { file: string; type: string; variant: string; hit: number; total: number; missed: string[] }
const results: Result[] = [];
let classified: Record<string, string | null> = {};

beforeAll(async () => {
  // EVAL_LLM_MODE=fill records what is missing (paid; needs ANTHROPIC_API_KEY; synthetic data only, D-08/D-33): MARSA_RECORD=1 OCR_MODE=record EVAL_LLM_MODE=fill pnpm test:golden parity
  const live = (process.env.EVAL_LLM_MODE ?? 'cassette') !== 'cassette';
  if (live) setUsageSink(fileSink);
  db = await setupDb();
  const tenant = await newTenant(db, 'ParityGolden');
  await setExtractionV2(db, tenant, true, 'user:golden');
  const deps = makeDeps(db, { llm: new CassetteLlmProvider(live ? new ClaudeLlmProvider({ extractModel: llmModels().extract, classifyModel: llmModels().classify }) : null, CASSETTE_DIR, live ? 'fill' : 'cassette', llmModels()), ocr: ocrFromEnv(), vision: live ? new CassetteVisionReader(new ClaudeVisionReader({ model: llmModels().vision }), CASSETTE_DIR, 'fill', llmModels().vision) : visionFromEnv(), now: new Date('2026-10-01T00:00:00Z') });
  const shipmentId = await withTenant(db, tenant, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), 'PARITY-GOLD') RETURNING id`)).rows[0].id as string);
  for (const t of truth) {
    await ingestUpload(deps, { tenantId: tenant, shipmentId, filename: t.file, bytes: new Uint8Array(fs.readFileSync(path.join(dir, 'documents', t.file))), actor: 'user:golden' });
  }
  await reconcileShipment(deps, tenant, shipmentId).catch(() => undefined);
  const rows = await withTenant(db, tenant, async (tx) => (await tx.query(
    `SELECT v.filename, d.doc_type, f.path, f.value_raw AS raw FROM document d JOIN document_version v ON v.document_id = d.id LEFT JOIN extracted_field f ON f.document_version_id = v.id AND f.superseded_at IS NULL WHERE d.shipment_id = $1`, [shipmentId])).rows as Array<{ filename: string; doc_type: string | null; path: string | null; raw: string | null }>);
  classified = Object.fromEntries(rows.map((r) => [r.filename, r.doc_type]));
  for (const t of truth) {
    const mine = rows.filter((r) => r.filename === t.file && r.path);
    let hit = 0, total = 0;
    const missed: string[] = [];
    for (const [p, want] of Object.entries(t.fields)) {
      const re = groupRe(p);
      const pool = mine.filter((r) => re.test(r.path!));
      for (const item of Array.isArray(want) ? want : [want]) { total++; if (pool.some((r) => matches(item, r.raw))) hit++; else missed.push(`${p}=${item}`); }
    }
    results.push({ file: t.file, type: t.doc_type, variant: t.variant, hit, total, missed });
  }
}, 600_000);
afterAll(async () => { setUsageSink(null); await db?.end(); });

const tally = (rs: Result[]) => ({ hits: rs.reduce((a, r) => a + r.hit, 0), total: rs.reduce((a, r) => a + r.total, 0) });
const pct = (t: { hits: number; total: number }) => (t.total ? `${Math.round((t.hits / t.total) * 100)}% (${t.hits}/${t.total})` : 'n/a');
function summary() {
  const by = (key: 'variant' | 'type') => Object.fromEntries([...new Set(results.map((r) => r[key]))].sort().map((k) => [k, tally(results.filter((r) => r[key] === k))]));
  return { corpus: 'synthetic', overall: tally(results), perVariant: by('variant'), perType: by('type') };
}

describe('the Phase 3 document types, on a PDF and four degraded scans each', () => {
  it('every document is recognised as its own type', () => {
    for (const t of truth) expect(classified[t.file], t.file).toBe(t.doc_type);
  });
  it('reads them and is no worse than the baseline', () => {
    expect(results.length).toBe(truth.length);
    const now = summary();
    if (process.env.UPDATE_GOLDEN_BASELINE === '1') {
      fs.writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
      fs.writeFileSync(REPORT, report(now));
      return;
    }
    if (!fs.existsSync(BASELINE)) throw new Error('No baseline yet: run  UPDATE_GOLDEN_BASELINE=1 pnpm test:golden  once and commit fixtures/golden/parity.baseline.json and docs/records/PARITY-EVAL.md.');
    const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as ReturnType<typeof summary>;
    const worse: string[] = [];
    if (now.overall.hits < base.overall.hits - 1) worse.push(`overall ${pct(now.overall)} against ${pct(base.overall)}`);
    for (const [k, b] of Object.entries(base.perVariant)) if ((now.perVariant[k]?.hits ?? 0) < b.hits) worse.push(`${k}: ${pct(now.perVariant[k] ?? { hits: 0, total: b.total })} against ${pct(b)}`);
    for (const [k, b] of Object.entries(base.perType)) if ((now.perType[k]?.hits ?? 0) < b.hits - 1) worse.push(`${k}: ${pct(now.perType[k] ?? { hits: 0, total: b.total })} against ${pct(b)}`);
    expect(worse, `Reading got worse than the baseline:\n - ${worse.join('\n - ')}\nMissed:\n${results.filter((r) => r.missed.length).map((r) => `${r.file}: ${r.missed.join(', ')}`).join('\n')}`).toEqual([]);
  });
});

function report(s: ReturnType<typeof summary>): string {
  const row = (k: string, t: { hits: number; total: number }) => `| ${k} | ${t.hits}/${t.total} | ${pct(t)} |`;
  return `---
type: record
status: current
summary: "SYNTHETIC ONLY. How the Phase 3 document types and supplier invoices read on made-up PDFs and degraded scans, replaying recorded model output and recorded OCR."
tags: [marsa/extraction, marsa/eval]
---
# Phase 3 document types: accuracy on synthetic documents

> [!warning] ${SYNTHETIC_ONLY}

Written by \`UPDATE_GOLDEN_BASELINE=1 pnpm test:golden\`; do not edit by hand. Gate: [[packages/module-consistency/test/parity.golden.test.ts]]. Documents: [[test-corpus-parity/README]]. Measured: is each value the ground truth names among the values read from that document (7 types, 35 files: a PDF and four scans each).

| | Found | Rate |
|---|---|---|
${row('All', s.overall)}

## By kind of file

| Kind | Found | Rate |
|---|---|---|
${Object.entries(s.perVariant).map(([k, t]) => row(k, t)).join('\n')}

## By document type

| Type | Found | Rate |
|---|---|---|
${Object.entries(s.perType).map(([k, t]) => row(k, t)).join('\n')}

## What was missed

${results.filter((r) => r.missed.length).map((r) => `- ${r.file}: ${r.missed.join(', ')}`).join('\n') || 'Nothing.'}
`;
}
