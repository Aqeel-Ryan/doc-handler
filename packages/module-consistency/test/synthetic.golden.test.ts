import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { CassetteLlmProvider } from '@marsa/platform';
import { CASSETTE_DIR, llmModels, ocrFromEnv, visionFromEnv } from '../src/factory.ts';
import { ingestUpload, reconcileShipment } from '../src/index.ts';
import { bannerFor, compareToBaseline, pct, scoreShipment, summarise, type EvalSummary, type Extracted } from '../src/eval/score.ts';
import { makeDeps, newTenant, setupDb } from './testkit.ts';

/**
 * The accuracy gate (replaces the Argus gate that D-33 left skipped; see D-50 in docs/reference/DECISIONS.md).
 *
 * Runs every shipment of the synthetic corpus (test-corpus-synthetic: made up, nine shipments, one of them also as a scan) through
 * the real pipeline with recorded model output, scores what was read against ground-truth.json, and fails if the result is worse than
 * the committed baseline (fixtures/golden/synthetic.baseline.json): overall by more than one check, any field by more than one, and
 * scanned documents by even one. It never skips: with no baseline it fails and says how to make one.
 *
 *   refresh on purpose:  UPDATE_GOLDEN_BASELINE=1 pnpm test:golden     (writes the baseline and docs/EVAL_REPORT.md)
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const corpus = path.join(root, 'test-corpus-synthetic');
const BASELINE = path.join(root, 'fixtures/golden/synthetic.baseline.json');
const REPORT = path.join(root, 'docs/EVAL_REPORT.md');
const truths = JSON.parse(fs.readFileSync(path.join(corpus, 'ground-truth.json'), 'utf8')) as Array<Record<string, any>>;

let db: Db;
const results: Array<{ dir: string; recorded: boolean; scanned: boolean; control: boolean; fields: Record<string, boolean>; openFindings: number; failedDocs: string[] }> = [];

beforeAll(async () => {
  db = await setupDb();
  const tenant = await newTenant(db, 'Golden');
  // Replay everything the pipeline records: text, image OCR (scans) and the vision read. Tests force the modes to cassette (tools/dev/vitest.setup.ts).
  const deps = makeDeps(db, { llm: new CassetteLlmProvider(null, CASSETTE_DIR, 'cassette', llmModels()), ocr: ocrFromEnv(), vision: visionFromEnv(), now: new Date('2026-10-01T00:00:00Z') });
  const dirs = fs.readdirSync(path.join(corpus, 'shipments')).filter((d) => !d.startsWith('.')).sort();
  for (const dir of dirs) {
    const jobNo = dir.split('_')[0]!;
    const truth = truths.find((t) => t.job_no === jobNo);
    if (!truth) continue;
    const shipmentId = await withTenant(db, tenant, async (tx) => (await tx.query(
      `INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`GOLD-${dir}`])).rows[0].id as string);
    const failedDocs: string[] = [];
    for (const file of fs.readdirSync(path.join(corpus, 'shipments', dir)).filter((f) => /\.(pdf|png|jpe?g)$/i.test(f)).sort()) {
      try {
        await ingestUpload(deps, { tenantId: tenant, shipmentId, filename: file, bytes: new Uint8Array(fs.readFileSync(path.join(corpus, 'shipments', dir, file))), actor: 'user:golden' });
      } catch (e) { failedDocs.push(`${file}: ${(e as Error).message.slice(0, 80)}`); }
    }
    await reconcileShipment(deps, tenant, shipmentId).catch((e) => failedDocs.push(`reconcile: ${(e as Error).message.slice(0, 80)}`));
    const { extracted, open } = await withTenant(db, tenant, async (tx) => ({
      extracted: (await tx.query(
        `SELECT f.path, f.value_raw AS raw, f.value_norm AS norm FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
         JOIN document d ON d.id = v.document_id WHERE d.shipment_id = $1 AND f.superseded_at IS NULL`, [shipmentId])).rows as Extracted[],
      open: Number((await tx.query(`SELECT count(*) AS n FROM finding WHERE shipment_id = $1 AND state = 'open' AND mode = 'live' AND severity = 'blocking'`, [shipmentId])).rows[0].n),
    }));
    results.push({ dir, recorded: extracted.length > 0, scanned: /scanned/i.test(dir), control: !!truth.is_control_clean, fields: scoreShipment(truth, extracted), openFindings: open, failedDocs });
  }
}, 600_000);
afterAll(async () => db?.end());

describe('extraction accuracy on the synthetic corpus', () => {
  it('reads the corpus and is no worse than the baseline', () => {
    if (process.env.GOLDEN_DEBUG) console.log(results.map((r) => `${r.dir}: hits=${Object.values(r.fields).filter(Boolean).length}/${Object.keys(r.fields).length} failed=${r.failedDocs.length} ${r.failedDocs.slice(0, 2).join(' | ')}`).join('\n'));
    expect(results.length).toBeGreaterThanOrEqual(9);
    const now = summarise(results);
    if (process.env.UPDATE_GOLDEN_BASELINE === '1') {
      fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
      fs.writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
      // keep the routing section (written by routing.golden.test.ts) when this report is rewritten
      const keep = fs.existsSync(REPORT) ? /<!-- routing-eval:start -->[\s\S]*?<!-- routing-eval:end -->/.exec(fs.readFileSync(REPORT, 'utf8'))?.[0] : undefined;
      fs.writeFileSync(REPORT, keep ? `${report(now).trimEnd()}\n\n${keep}\n` : report(now));
      return;
    }
    if (!fs.existsSync(BASELINE)) throw new Error('No baseline yet: run  UPDATE_GOLDEN_BASELINE=1 pnpm test:golden  once and commit fixtures/golden/synthetic.baseline.json and docs/EVAL_REPORT.md. The gate is not armed until then.');
    const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as EvalSummary;
    const worse = compareToBaseline(now, base);
    expect(worse, `Reading got worse than the baseline:\n - ${worse.join('\n - ')}\nWhat each shipment read badly:\n${results.map((r) => `${r.dir}: missed ${Object.entries(r.fields).filter(([, ok]) => !ok).map(([f]) => f).join(', ') || 'nothing'}${r.failedDocs.length ? ` | failed: ${r.failedDocs.join('; ')}` : ''}`).join('\n')}`).toEqual([]);
  });
});

function report(s: EvalSummary): string {
  const rows = Object.entries(s.perField).sort(([a], [b]) => a.localeCompare(b)).map(([f, t]) => `| ${f} | ${t.hits}/${t.total} | ${pct(t)} |`).join('\n');
  return `---
type: record
status: current
summary: "SYNTHETIC ONLY. Extraction accuracy on made-up documents: what the golden gate measured when the baseline was last refreshed. Says nothing about real scans."
tags: [marsa/extraction, marsa/eval]
---
# Extraction accuracy (synthetic corpus)

> [!warning] ${bannerFor('synthetic', fs.existsSync(path.join(root, 'docs/REAL_SCAN_REPORT.md')))}

Written by \`UPDATE_GOLDEN_BASELINE=1 pnpm test:golden\`; do not edit by hand. The gate is [[packages/module-consistency/test/synthetic.golden.test.ts]]; the decision is D-50 in [[docs/reference/DECISIONS]].

Measured: is the correct value among the values read from any document of the shipment (recall), for ${Object.keys(s.perField).length} fields on 9 made-up shipments, replaying recorded model output. These documents are clean PDFs with a text layer except the one scanned shipment, so this is a floor for regression, **not** a promise about real phone photos. Real scans are measured with \`pnpm eval:extraction\` on documents you choose.

| | Found | Rate |
|---|---|---|
| All documents | ${s.overall.hits}/${s.overall.total} | ${pct(s.overall)} |
| Scanned documents | ${s.scanned.hits}/${s.scanned.total} | ${pct(s.scanned)} |

| Field | Found | Rate |
|---|---|---|
${rows}

Open blocking problems on the clean control shipment: ${s.controlOpenFindings ?? 'n/a'}.

**Not measured, no recorded model output:** ${s.unrecorded.length ? s.unrecorded.join(', ') : 'none'}. These read nothing when replayed, so they are excluded from the numbers above. Record them with synthetic data only (D-33): \`LLM_MODE=record pnpm llm:record\`.
`;
}
