// Evaluation kit: the current extraction (v1) against extraction v2 on a folder of documents YOU choose.
//   MARSA_RECORD=1 pnpm eval:extraction --dir <folder> [--truth <truth.json>] [--cap 10] [--out report.md]
// It calls the model (and the OCR service for scans), so it refuses to run without MARSA_RECORD=1. It stops before the next
// document when the spend cap (USD, default 10) would be passed. Nothing is stored in the database. See docs/plans/EXTRACTION-V2-EVAL-PLAN.md.
//
// truth.json (optional): { "<file name>": { "docType": "packing_list", "fields": { "cargo.gross_weight_kg": "171.000 KGS", "commercial.lines[0].hs_code": "8708.30" } } }
// Without it the report lists where v1 and v2 differ; with it, who is right, and every regression.
import fs from 'node:fs';
import path from 'node:path';
import { DOC_TYPES, EXTRACTION_SCHEMA_VERSION, type DocType, type LayoutDoc } from '@marsa/kernel';
import { ClaudeLlmProvider } from '@marsa/platform';
import { ocrFromEnv } from '../src/factory.ts';
import { classifyHeuristic } from '../src/extract/classify.ts';
import { postprocess, postprocessWith, type FieldCandidate } from '../src/extract/postprocess.ts';
import { EXTRACTION_SCHEMA_VERSION_V2, v2Spec, v2StructureSpec } from '../src/extract-v2/spec.ts';

const args = process.argv.slice(2);
const arg = (k: string, d?: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
if (process.env.MARSA_RECORD !== '1') {
  console.error('This calls the model service and costs money. Re-run with MARSA_RECORD=1 (see docs/plans/EXTRACTION-V2-EVAL-PLAN.md). Nothing was called.');
  process.exit(2);
}
const dir = arg('dir');
if (!dir || !fs.existsSync(dir)) { console.error('--dir <folder of documents> is required'); process.exit(2); }
const cap = Number(arg('cap', '10'));
// Per million tokens, USD. An assumption: set MARSA_PRICE_IN / MARSA_PRICE_OUT to the current price list.
const priceIn = Number(process.env.MARSA_PRICE_IN ?? 5), priceOut = Number(process.env.MARSA_PRICE_OUT ?? 25);
const truth: Record<string, { docType?: string; fields?: Record<string, string> }> = arg('truth') ? JSON.parse(fs.readFileSync(arg('truth')!, 'utf8')) : {};

const mimeOf: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.tif': 'image/tiff', '.tiff': 'image/tiff' };
const llm = new ClaudeLlmProvider({ extractModel: process.env.LLM_EXTRACT_MODEL ?? 'claude-haiku-5-5', classifyModel: process.env.LLM_CLASSIFY_MODEL ?? 'claude-haiku-5-5' });
const ocr = ocrFromEnv();
const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[\s,]/g, '');
const valueOf = (c: FieldCandidate | undefined) => (c ? squash(c.norm && 'v' in c.norm && typeof c.norm.v !== 'object' ? String(c.norm.v) : c.raw) : '');

interface Row { file: string; docType: string; kind: 'digital' | 'scan/photo'; path: string; truth: string | null; v1: string; v2: string }
const rows: Row[] = [];
let spent = 0, stopped: string | null = null, docs = 0;
const cost = (m: { inputTokens?: number; outputTokens?: number }) => ((m.inputTokens ?? 0) * priceIn + (m.outputTokens ?? 0) * priceOut) / 1e6;

for (const file of fs.readdirSync(dir).filter((f) => mimeOf[path.extname(f).toLowerCase()]).sort()) {
  if (spent >= cap) { stopped = `spend cap USD ${cap} reached before ${file}`; break; }
  const bytes = new Uint8Array(fs.readFileSync(path.join(dir, file)));
  const layout: LayoutDoc = await ocr.extract(bytes, mimeOf[path.extname(file).toLowerCase()]!, { languages: ['en', 'ar'] });
  if (layout.needsOcr) { console.log(`skip ${file}: no OCR available`); continue; }
  const dt = (truth[file]?.docType ?? classifyHeuristic(layout).docType) as DocType | null;
  if (!dt || !(DOC_TYPES as readonly string[]).includes(dt)) { console.log(`skip ${file}: document type not known (give it in truth.json)`); continue; }
  const r1 = await llm.structure(layout, dt, EXTRACTION_SCHEMA_VERSION);
  const r2 = await llm.structureV2(layout, dt, EXTRACTION_SCHEMA_VERSION_V2, v2StructureSpec(dt));
  spent += cost(r1.meta) + cost(r2.meta);
  docs++;
  const c1 = r1.status === 'ok' ? new Map(postprocess(dt, layout, r1.output).map((c) => [c.path, c])) : new Map<string, FieldCandidate>();
  const c2 = r2.status === 'ok' ? new Map(postprocessWith(v2Spec(dt), layout, r2.output).map((c) => [c.path, c])) : new Map<string, FieldCandidate>();
  const t = truth[file]?.fields;
  for (const p of t ? Object.keys(t) : [...new Set([...c1.keys(), ...c2.keys()])]) {
    rows.push({ file, docType: dt, kind: layout.source === 'ocr' ? 'scan/photo' : 'digital', path: p, truth: t ? squash(t[p]) : null, v1: valueOf(c1.get(p)), v2: valueOf(c2.get(p)) });
  }
  console.log(`${file}: ${dt}, spent USD ${spent.toFixed(2)} of ${cap}`);
}

const groups = new Map<string, Row[]>();
for (const r of rows) (groups.get(`${r.docType} · ${r.kind}`) ?? groups.set(`${r.docType} · ${r.kind}`, []).get(`${r.docType} · ${r.kind}`)!).push(r);
const md: string[] = [`# Extraction v1 against v2`, '', `${docs} documents, USD ${spent.toFixed(2)} spent of ${cap}.${stopped ? ` Stopped: ${stopped}.` : ''}${Object.keys(truth).length ? '' : ' No truth file: differences only, no verdict.'}`, ''];
let regressions = 0;
const kindTotals: Record<string, { v1: number; v2: number }> = {};
md.push('| Document type · kind | Fields | v1 right | v2 right | Regressions (v1 right, v2 wrong) | Gains |', '|---|---|---|---|---|---|');
const regList: Row[] = [];
for (const [k, rs] of [...groups].sort()) {
  const hasTruth = rs.every((r) => r.truth !== null);
  const ok = (v: string, r: Row) => v !== '' && v === r.truth;
  const v1 = hasTruth ? rs.filter((r) => ok(r.v1, r)).length : 0, v2 = hasTruth ? rs.filter((r) => ok(r.v2, r)).length : 0;
  const reg = hasTruth ? rs.filter((r) => ok(r.v1, r) && !ok(r.v2, r)) : rs.filter((r) => r.v1 !== r.v2);
  const gain = hasTruth ? rs.filter((r) => !ok(r.v1, r) && ok(r.v2, r)).length : 0;
  regressions += hasTruth ? reg.length : 0;
  regList.push(...reg);
  const kind = k.split(' · ')[1]!;
  (kindTotals[kind] ??= { v1: 0, v2: 0 }).v1 += v1; kindTotals[kind]!.v2 += v2;
  md.push(`| ${k} | ${rs.length} | ${hasTruth ? v1 : 'n/a'} | ${hasTruth ? v2 : 'n/a'} | ${reg.length}${hasTruth ? '' : ' (differ)'} | ${hasTruth ? gain : 'n/a'} |`);
}
md.push('', `## ${Object.keys(truth).length ? 'Every regression' : 'Every difference'}`, '', '| File | Field | Truth | v1 | v2 |', '|---|---|---|---|---|', ...regList.map((r) => `| ${r.file} | ${r.path} | ${r.truth ?? ''} | ${r.v1} | ${r.v2} |`));
const scan = kindTotals['scan/photo'];
md.push('', '## Rule for switching v2 on', '', scan && Object.keys(truth).length
  ? (scan.v2 >= scan.v1 ? `Scans and photos: v2 got ${scan.v2} fields right, v1 ${scan.v1}. v2 is **not worse** on scans and photos${regressions ? `, but ${regressions} regression(s) are listed above: read them first` : ''}.` : `Scans and photos: v2 got ${scan.v2} fields right, v1 ${scan.v1}. v2 is **worse**. Do not switch it on.`)
  : 'Not decided: this run had no scans or photos with a truth file.');
const outFile = arg('out', `eval-extraction-${new Date().toISOString().slice(0, 10)}.md`)!;
fs.writeFileSync(outFile, `${md.join('\n')}\n`);
console.log(`wrote ${outFile}`);
