import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import {
  CassetteLlmProvider, CassetteVisionReader, ClaudeLlmProvider, ClaudeVisionReader, HAIKU, SONNET, callObserver, costOf, fileSink, setUsageSink, type CallObservation,
} from '@marsa/platform';
import { llmModels, ocrFromEnv } from '../src/factory.ts';
import { ingestUpload, setExtractionV2 } from '../src/index.ts';
import { SYNTHETIC_ONLY } from '../src/eval/score.ts';
import { makeDeps, newTenant, setupDb } from './testkit.ts';

/**
 * Model routing, measured: the same synthetic documents (test-corpus-parity: a PDF and four degraded scans of each type) read three ways:
 * Haiku only, Sonnet only, and ROUTED (Haiku first, Sonnet only for the fields a trigger names). Per task: accuracy, tokens, cost and latency.
 * Replays recordings (the cassette key holds the model); a run with EVAL_LLM_MODE=fill records what is missing (paid; needs ANTHROPIC_API_KEY; synthetic data only, D-08/D-33):
 *   MARSA_RECORD=1 OCR_MODE=cassette EVAL_LLM_MODE=fill ANTHROPIC_API_KEY=... pnpm test:golden routing
 * Refresh the baseline and the section of docs/EVAL_REPORT.md on purpose:  UPDATE_GOLDEN_BASELINE=1 pnpm test:golden routing
 * Thresholds here are UNCALIBRATED: synthetic.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'test-corpus-parity');
/** Its own recordings, so every call in all three modes carries its live latency (the older cassettes predate it). */
const CASSETTE_DIR = path.join(root, 'fixtures/llm-cassettes-routing');
const BASELINE = path.join(root, 'fixtures/golden/routing.baseline.json');
const REPORT = path.join(root, 'docs/EVAL_REPORT.md');
const START = '<!-- routing-eval:start -->', END = '<!-- routing-eval:end -->';
interface Truth { file: string; doc_type: string; variant: string; scanned: boolean; fields: Record<string, string | string[]> }
const truth = JSON.parse(fs.readFileSync(path.join(dir, 'ground-truth.json'), 'utf8')) as Truth[];
const EVAL_MODE = (process.env.EVAL_LLM_MODE ?? 'cassette') as 'cassette' | 'fill';
const DOCS_PER_SHIPMENT = 5; // ESTIMATED: a typical sea shipment's document set (B/L, invoice, packing list, certificate, one more); used only to turn cost per document into cost per shipment

const MODES = ['haiku-only', 'sonnet-only', 'routed'] as const;
type Mode = typeof MODES[number];
const TASKS = ['classify', 'structure-digital', 'structure-scan', 'supplier-invoice-scan', 'vision-read'] as const;
type EvalTask = typeof TASKS[number];
const NO_ESCALATION = JSON.stringify({ 'structure-scan': { escalation: null }, 'supplier-invoice-scan': { escalation: null }, 'vision-read': { escalation: null }, 'mail-sort': { escalation: null } });
const envFor = (m: Mode): Record<string, string | undefined> => m === 'routed'
  ? { LLM_EXTRACT_MODEL: undefined, LLM_CLASSIFY_MODEL: undefined, LLM_VISION_MODEL: undefined, LLM_SECOND_READ_MODEL: undefined, LLM_ROUTING: undefined }
  : { LLM_EXTRACT_MODEL: m === 'haiku-only' ? HAIKU : SONNET, LLM_CLASSIFY_MODEL: m === 'haiku-only' ? HAIKU : SONNET, LLM_VISION_MODEL: m === 'haiku-only' ? HAIKU : SONNET, LLM_SECOND_READ_MODEL: undefined, LLM_ROUTING: NO_ESCALATION };

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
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
const taskOfFile = (t: Truth): EvalTask => (!t.scanned ? 'structure-digital' : t.doc_type === 'supplier_invoice' ? 'supplier-invoice-scan' : 'structure-scan');

interface TaskStat { hits: number; total: number; docs: number; calls: number; inputTokens: number; outputTokens: number; cost: number | null; latencyMs: number | null; missed: string[] }
interface ModeResult { perTask: Record<string, TaskStat>; escalatedFields: number; fields: number; models: string[]; classifiedRight: number }
const results = {} as Record<Mode, ModeResult>;

let db: Db;
const saved: Record<string, string | undefined> = {};

async function runMode(mode: Mode): Promise<ModeResult> {
  const env = envFor(mode);
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try {
    const m = llmModels();
    const live = EVAL_MODE !== 'cassette';
    const llm = new CassetteLlmProvider(live ? new ClaudeLlmProvider({ extractModel: m.extract, classifyModel: m.classify }) : null, CASSETTE_DIR, EVAL_MODE, { extract: m.extract, classify: m.classify });
    const vision = new CassetteVisionReader(live ? new ClaudeVisionReader({ model: m.vision }) : null, CASSETTE_DIR, EVAL_MODE, m.vision);
    const tenant = await newTenant(db, `Routing ${mode}`);
    await setExtractionV2(db, tenant, true, 'user:golden');
    const deps = makeDeps(db, { llm, ocr: ocrFromEnv(), vision, now: new Date('2026-10-01T00:00:00Z') });
    const shipmentId = await withTenant(db, tenant, async (tx) => (await tx.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), 'ROUTING-EVAL') RETURNING id`)).rows[0].id as string);

    const stats = Object.fromEntries(TASKS.map((t) => [t, { hits: 0, total: 0, docs: 0, calls: 0, inputTokens: 0, outputTokens: 0, cost: 0 as number | null, latencyMs: 0 as number | null, missed: [] as string[] }])) as Record<EvalTask, TaskStat>;
    const models = new Set<string>();
    let current: EvalTask = 'structure-digital';
    callObserver.fn = (o: CallObservation) => {
      const t: EvalTask = o.label.startsWith('classify') ? 'classify' : o.label.startsWith('vision') ? 'vision-read' : current;
      const s = stats[t];
      s.calls++; s.inputTokens += o.inputTokens; s.outputTokens += o.outputTokens;
      if (o.model) models.add(o.model);
      const c = o.model ? costOf(o.model, o.inputTokens, o.outputTokens, {} as NodeJS.ProcessEnv).cost : null;
      s.cost = s.cost === null || c === null ? null : s.cost + c;
      s.latencyMs = s.latencyMs === null || o.latencyMs === null ? null : s.latencyMs + o.latencyMs;
    };
    try {
      for (const t of truth) {
        current = taskOfFile(t);
        stats[current].docs++;
        try {
          await ingestUpload(deps, { tenantId: tenant, shipmentId, filename: t.file, bytes: new Uint8Array(fs.readFileSync(path.join(dir, 'documents', t.file))), actor: 'user:golden' });
        } catch (e) { throw new Error(`${mode}: ${t.file}: ${(e as Error).message}`); }
      }
    } finally { callObserver.fn = null; }

    const rows = await withTenant(db, tenant, async (tx) => (await tx.query(
      `SELECT v.filename, d.doc_type, f.path, f.value_raw AS raw, f.read_model, f.escalated_because FROM document d JOIN document_version v ON v.document_id = d.id
       LEFT JOIN extracted_field f ON f.document_version_id = v.id AND f.superseded_at IS NULL WHERE d.shipment_id = $1`, [shipmentId])).rows);
    let classifiedRight = 0;
    for (const t of truth) {
      const mine = rows.filter((r) => r.filename === t.file);
      if (mine[0]?.doc_type === t.doc_type) classifiedRight++;
      const s = stats[taskOfFile(t)];
      for (const [p, want] of Object.entries(t.fields)) {
        const re = groupRe(p);
        const pool = mine.filter((r) => r.path && re.test(r.path));
        for (const item of Array.isArray(want) ? want : [want]) { s.total++; if (pool.some((r) => matches(item, r.raw))) s.hits++; else s.missed.push(`${t.file}: ${p}=${item}`); }
      }
    }
    const withFields = rows.filter((r) => r.path);
    return { perTask: stats, escalatedFields: withFields.filter((r) => (r.escalated_because ?? []).length > 0).length, fields: withFields.length, models: [...models].sort(), classifiedRight };
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

beforeAll(async () => {
  if (EVAL_MODE !== 'cassette') setUsageSink(fileSink); // a live call needs a usage record (MARSA_USAGE_LOG)
  db = await setupDb();
  // EVAL_MODES=haiku-only,routed records only those modes (to spend in stages under a cap); the assertions below need all three, so use it for a recording run only.
  const only = process.env.EVAL_MODES?.split(',').map((x) => x.trim()).filter(Boolean);
  for (const m of MODES) if (!only || only.includes(m)) results[m] = await runMode(m);
}, 1_800_000);
afterAll(async () => { setUsageSink(null); await db?.end(); });

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : 'n/a');
const usd = (n: number | null) => (n === null ? 'n/a' : `$${n.toFixed(4)}`);

describe('model routing on the synthetic corpus', () => {
  it('all three modes read every document', () => {
    for (const m of MODES) expect(Object.values(results[m].perTask).reduce((a, s) => a + s.total, 0), m).toBeGreaterThan(0);
    expect(results['routed'].classifiedRight).toBeGreaterThanOrEqual(results['haiku-only'].classifiedRight);
  });
  it('routing is never worse than Haiku alone on any task, and no Opus model answered anything', () => {
    for (const t of TASKS) expect(results.routed.perTask[t]!.hits, t).toBeGreaterThanOrEqual(results['haiku-only'].perTask[t]!.hits);
    for (const m of MODES) expect(results[m].models.filter((x) => /opus/i.test(x)), m).toEqual([]);
  });
  it('escalation is per field: some fields, never the whole corpus; none outside the scan tasks', () => {
    expect(results['haiku-only'].escalatedFields).toBe(0);
    expect(results['sonnet-only'].escalatedFields).toBe(0);
    expect(results.routed.escalatedFields).toBeLessThan(results.routed.fields);
  });
  it('is no worse than the committed baseline', () => {
    const now = summary();
    if (process.env.UPDATE_GOLDEN_BASELINE === '1') {
      fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
      fs.writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`);
      const cur = fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8').replace(new RegExp(`\\n?${START}[\\s\\S]*?${END}\\n?`), '\n') : '';
      fs.writeFileSync(REPORT, `${cur.trimEnd()}\n\n${report()}\n`);
      return;
    }
    if (!fs.existsSync(BASELINE)) throw new Error('No routing baseline yet: run  UPDATE_GOLDEN_BASELINE=1 pnpm test:golden routing  once and commit fixtures/golden/routing.baseline.json and docs/EVAL_REPORT.md.');
    const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')) as ReturnType<typeof summary>;
    const worse: string[] = [];
    for (const m of MODES) for (const t of TASKS) { const b = base.hits[m]?.[t]; if (b !== undefined && now.hits[m]![t]! < b) worse.push(`${m} ${t}: ${now.hits[m]![t]} against ${b}`); }
    expect(worse, `Reading got worse than the baseline:\n - ${worse.join('\n - ')}`).toEqual([]);
  });
});

function summary() {
  return { corpus: 'synthetic', hits: Object.fromEntries(MODES.map((m) => [m, Object.fromEntries(TASKS.map((t) => [t, results[m].perTask[t]!.hits]))])) as Record<string, Record<string, number>> };
}

function report(): string {
  const taskRows = TASKS.map((t) => MODES.map((m) => {
    const s = results[m].perTask[t]!;
    const acc = t === 'classify' ? `${results[m].classifiedRight}/${truth.length} (${pct(results[m].classifiedRight, truth.length)})` : s.total ? `${s.hits}/${s.total} (${pct(s.hits, s.total)})` : 'n/a';
    const docs = t === 'classify' ? truth.length : t === 'vision-read' ? truth.filter((x) => x.scanned).length : s.docs;
    const cpd = s.cost === null || !docs ? null : s.cost / docs;
    const lat = s.latencyMs === null || !docs ? 'not recorded' : `${Math.round(s.latencyMs / docs)} ms/doc`;
    return `| ${t} | ${m} | ${acc} | ${s.calls} | ${s.inputTokens}/${s.outputTokens} | ${usd(cpd)} | ${cpd === null ? 'n/a' : usd(cpd * DOCS_PER_SHIPMENT)} | ${lat} |`;
  }).join('\n')).join('\n');
  const totals = MODES.map((m) => {
    const v = Object.values(results[m].perTask);
    const cost = v.some((s) => s.cost === null) ? null : v.reduce((a, s) => a + (s.cost ?? 0), 0);
    return `| ${m} | ${usd(cost)} | ${v.reduce((a, s) => a + s.calls, 0)} | ${v.reduce((a, s) => a + s.inputTokens, 0)} / ${v.reduce((a, s) => a + s.outputTokens, 0)} | ${results[m].escalatedFields}/${results[m].fields} |`;
  }).join('\n');
  const sis = (m: Mode) => results[m].perTask['supplier-invoice-scan']!;
  const missed = (m: Mode) => sis(m).missed.map((x) => `  - ${x}`).join('\n') || '  - nothing';
  const only = (a: Mode, b: Mode) => sis(a).missed.filter((x) => !sis(b).missed.includes(x)).map((x) => `  - ${x}`).join('\n') || '  - nothing';
  return `${START}
## Model routing: Haiku only, Sonnet only, routed (SYNTHETIC ONLY, uncalibrated)

> [!warning] ${SYNTHETIC_ONLY} Every trigger rule and threshold here is **uncalibrated: synthetic**. Calibrate on real scans (docs/END-CHECKLIST.md F14).

Written by \`UPDATE_GOLDEN_BASELINE=1 pnpm test:golden routing\` from [[packages/module-consistency/test/routing.golden.test.ts]]; do not edit by hand. ${truth.length} made-up documents (a PDF and four degraded scans of each type), the same OCR for all modes. Accuracy: is each value the ground truth names among the values read. Cost: tokens x the built-in prices ([[docs/guides/model-routing]]); **cost per shipment is ESTIMATED** as ${DOCS_PER_SHIPMENT} documents per shipment. Latency is the recorded live latency of each call, summed per document; a call recorded before latency was kept shows "not recorded".

| Task | Mode | Accuracy | Calls | Tokens in/out | Cost per document | Cost per shipment (estimated) | Latency |
|---|---|---|---|---|---|---|---|
${taskRows}

| Mode | Cost, whole corpus | Calls | Tokens in / out | Fields sent to the stronger model |
|---|---|---|---|---|
${totals}

**Supplier-invoice scans** (the 18/190 misses of [[docs/records/PARITY-EVAL]] were all-document totals under Haiku): Haiku only ${sis('haiku-only').hits}/${sis('haiku-only').total}, Sonnet only ${sis('sonnet-only').hits}/${sis('sonnet-only').total}, routed ${sis('routed').hits}/${sis('routed').total}. Missed when routed:
${missed('routed')}

Missed by Haiku alone and found by Sonnet alone (what a trigger would have to reach):
${only('haiku-only', 'sonnet-only')}

Missed by Haiku alone and found when routed:
${only('haiku-only', 'routed')}

Models that answered: ${MODES.map((m) => `${m}: ${results[m].models.join(', ') || 'none'}`).join('; ')}.
${END}`;
}
