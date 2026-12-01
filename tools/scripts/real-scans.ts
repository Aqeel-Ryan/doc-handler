// The real-scan corpus: bring in scans and phone photos, check they are safe to use, and measure how well MARSA reads them.
//   pnpm real:intake <folder> --batch <name> --source "<who gave them>" --collected-by "<you>"
//   pnpm real:check [<batch>]            validates every batch: answer keys, redaction ticked, permission recorded, no location in photos
//   pnpm real:eval  [<batch>]            reads every file with the LOCAL OCR sidecar and scores it against the answer keys (no model is called)
// Layout, answer-key format and the redaction checklist: docs/guides/real-scan-intake.md. Nothing here is ever committed or sent anywhere.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { estimateSkew } from '@marsa/platform';
import { PdfTextLayerOcr } from '@marsa/platform';
import { ocrFromEnv, realScans } from '@marsa/module-consistency';
const {
  BatchFile, batchProblems, layoutText, privacyHints, rate, REDACTION_CHECKLIST, scoreDocument, sha256, stripJpegMetadata, summariseReal, TruthFile, jpegOrientation,
} = realScans;
type Batch = realScans.Batch; type CaptureKind = realScans.CaptureKind; type DocScore = realScans.DocScore; type Truth = realScans.Truth;
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const CORPUS = path.join(root, 'fixtures/real-scans');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (k: string) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1]!.startsWith('--')));
const MAX_BYTES = 25 * 1024 * 1024;
const MIME: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.tif': 'image/tiff', '.tiff': 'image/tiff' };
const today = () => new Date().toISOString().slice(0, 10);
const die = (m: string): never => { console.error(m); process.exit(1); };

const batchDirs = (only?: string) => (fs.existsSync(CORPUS) ? fs.readdirSync(CORPUS).filter((d) => fs.existsSync(path.join(CORPUS, d, 'batch.json')) && (!only || d === only)) : []);
const readBatch = (name: string): Batch => BatchFile.parse(JSON.parse(fs.readFileSync(path.join(CORPUS, name, 'batch.json'), 'utf8')));
function readTruths(name: string, b: Batch): Map<string, Truth | null> {
  const m = new Map<string, Truth | null>();
  for (const f of b.files) {
    const p = path.join(CORPUS, name, `${f.id}.truth.json`);
    if (!fs.existsSync(p)) continue;
    try { const r = TruthFile.safeParse(JSON.parse(fs.readFileSync(p, 'utf8'))); m.set(f.id, r.success ? r.data : null); } catch { m.set(f.id, null); }
  }
  return m;
}

/** The sidecar must be on this machine: real documents are never sent anywhere. */
function localOcr() {
  const url = process.env.OCR_URL ?? '';
  const host = url ? new URL(url).hostname : 'localhost';
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) die(`Refusing: OCR_URL points at ${host}. Real scans are read only by an OCR service on this machine.`);
  process.env.OCR_MODE = 'live';
  return ocrFromEnv();
}

async function intake() {
  const src = positional[0] ?? die('usage: pnpm real:intake <folder> --batch <name> --source "..." --collected-by "..."');
  const name = flag('batch') ?? die('--batch <name> is required (lowercase letters, digits, dashes)');
  const source = flag('source') ?? die('--source "<who gave you these>" is required');
  const by = flag('collected-by') ?? die('--collected-by "<your name>" is required');
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) die(`${src} is not a folder`);
  const dir = path.join(CORPUS, name);
  const existing: Batch | null = fs.existsSync(path.join(dir, 'batch.json')) ? readBatch(name) : null;
  fs.mkdirSync(dir, { recursive: true });
  const batch: Batch = existing ?? BatchFile.parse({
    schema: 1, batch: name, source, collected_by: by, collected_on: today(), permission: { from: null, on: null }, model_use: 'never',
    redaction: { checked: Object.fromEntries(REDACTION_CHECKLIST.map((c) => [c.id, false])), complete: false, done_by: null, done_on: null }, files: [],
  });
  // Adding files re-opens the checklist: the new ones have not been looked at.
  const seen = new Set(batch.files.map((f) => f.sha256));
  let n = batch.files.length, added = 0, skipped = 0, stripped = 0;
  const pdfOcr = new PdfTextLayerOcr();
  for (const entry of fs.readdirSync(src).sort()) {
    const ext = path.extname(entry).toLowerCase();
    if (entry.startsWith('.')) continue;
    if (/\.heic$|\.heif$/i.test(entry)) { console.log(`  skipped ${entry}: HEIC. Export it as JPEG (Photos > File > Export, or share as "Most compatible") and add it again.`); skipped++; continue; }
    if (!MIME[ext]) { console.log(`  skipped ${entry}: not a PDF or image`); skipped++; continue; }
    const full = path.join(src, entry);
    let bytes: Uint8Array = new Uint8Array(fs.readFileSync(full));
    if (bytes.length > MAX_BYTES) { console.log(`  skipped ${entry}: over 25 MB`); skipped++; continue; }
    let metadataRemoved = false; let orientation: number | null = null;
    if (MIME[ext] === 'image/jpeg') {
      orientation = jpegOrientation(bytes);
      const r = stripJpegMetadata(bytes);
      bytes = r.bytes; metadataRemoved = true; if (r.removed) stripped++;
    }
    const hash = sha256(bytes);
    if (seen.has(hash)) { console.log(`  skipped ${entry}: already in this batch`); skipped++; continue; }
    seen.add(hash);
    let width: number | null = null, height: number | null = null, skew: number | null = null, kind: CaptureKind;
    if (MIME[ext] === 'application/pdf') {
      const l = await pdfOcr.extract(bytes, 'application/pdf', { languages: ['en'] }).catch(() => null);
      kind = l && !l.needsOcr ? 'digital_pdf' : 'scan';
    } else {
      const meta = await sharp(bytes).metadata().catch(() => null);
      width = meta?.width ?? null; height = meta?.height ?? null;
      skew = await estimateSkew(bytes).catch(() => null);
      kind = MIME[ext] === 'image/jpeg' ? 'phone_photo' : 'scan';
    }
    n++; added++;
    const id = `${name}-${String(n).padStart(3, '0')}`;
    const outName = `${id}${ext === '.jpeg' ? '.jpg' : ext}`;
    fs.writeFileSync(path.join(dir, outName), bytes);
    batch.files.push({ id, file: outName, sha256: hash, bytes: bytes.length, kind_guess: kind, metadata_removed: metadataRemoved || MIME[ext] !== 'image/jpeg', orientation, skew_deg: skew === null ? null : Math.round(skew * 10) / 10, width, height });
    const keyPath = path.join(dir, `${id}.truth.json`);
    if (!fs.existsSync(keyPath)) {
      fs.writeFileSync(keyPath, `${JSON.stringify({
        schema: 1, doc_type: 'FILL_IN', languages: ['en'], capture: { kind, difficulty: [] },
        fields: { 'parties.shipper_name': 'FILL_IN: the value exactly as printed. Delete lines for fields that are not on this document. Add more lines.' }, expect_review: false,
      }, null, 2)}\n`);
    }
  }
  if (added) batch.redaction = { checked: Object.fromEntries(REDACTION_CHECKLIST.map((c) => [c.id, false])), complete: false, done_by: null, done_on: null };
  fs.writeFileSync(path.join(dir, 'batch.json'), `${JSON.stringify(batch, null, 2)}\n`);
  console.log(`\n${added} added, ${skipped} skipped, EXIF/location removed from ${stripped} photo(s). Batch ${name} now has ${batch.files.length} file(s).`);
  console.log(`Next:\n  1. Redact the originals that need it BEFORE sharing them (checklist: docs/guides/real-scan-intake.md).\n  2. Fill in ${path.relative(root, dir)}/<id>.truth.json for each file.\n  3. Open ${path.relative(root, dir)}/batch.json: fill permission, tick each redaction item, set complete to true.\n  4. pnpm real:check ${name}`);
}

async function check() {
  const dirs = batchDirs(positional[0]);
  if (!dirs.length) die(positional[0] ? `no batch named ${positional[0]}` : 'no batches yet: pnpm real:intake first');
  let bad = 0;
  for (const name of dirs) {
    const b = readBatch(name);
    const problems = batchProblems(b, readTruths(name, b));
    const todo = b.files.filter((f) => { const p = path.join(CORPUS, name, `${f.id}.truth.json`); return fs.existsSync(p) && /FILL_IN/.test(fs.readFileSync(p, 'utf8')); }).map((f) => `${f.id}: answer key still has FILL_IN`);
    const all = [...problems, ...todo];
    console.log(`${all.length ? 'NOT READY' : 'ready    '}  ${name}: ${b.files.length} file(s)${all.length ? `\n   - ${all.join('\n   - ')}` : ''}`);
    if (all.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}

async function evaluate() {
  const dirs = batchDirs(positional[0]);
  if (!dirs.length) die('no batches to measure');
  const ocr = localOcr();
  const scores: DocScore[] = [];
  const flagged: string[] = [];
  for (const name of dirs) {
    const b = readBatch(name);
    const truths = readTruths(name, b);
    const problems = batchProblems(b, truths);
    if (problems.length) { console.log(`skipping ${name}: not ready (${problems[0]}${problems.length > 1 ? `, +${problems.length - 1} more` : ''}). Run pnpm real:check ${name}.`); continue; }
    for (const f of b.files) {
      const bytes = new Uint8Array(fs.readFileSync(path.join(CORPUS, name, f.file)));
      if (sha256(bytes) !== f.sha256) { console.log(`  ${f.id}: file changed since intake, skipped`); continue; }
      const layout = await ocr.extract(bytes, MIME[path.extname(f.file).toLowerCase()]!, { languages: ['en', 'ar'] });
      const text = layoutText(layout);
      const hints = privacyHints(text);
      if (hints.length) flagged.push(`${f.id}: may still show ${hints.join(', ')}`);
      const s = scoreDocument(truths.get(f.id)!, text, f.id);
      scores.push(s);
      const missing = Object.entries(s.fields).filter(([, v]) => v === 'missing').map(([k]) => k);
      console.log(`  ${f.id} [${s.kind}] ${missing.length ? `not read: ${missing.join(', ')}` : 'everything read'}`);
    }
  }
  if (!scores.length) die('nothing was measured');
  const s = summariseReal(scores);
  const lines = [
    `Read by the local OCR, ${s.docs} document(s): ${rate(s.overall)}`,
    ...Object.entries(s.byKind).map(([k, r]) => `  ${k}: ${rate(r)}`),
    ...Object.entries(s.byLanguage).map(([k, r]) => `  language ${k}: ${rate(r)}`),
    ...Object.entries(s.byDifficulty).map(([k, r]) => `  hard because ${k}: ${rate(r)}`),
  ];
  console.log(`\nREAL SCANS (local OCR only, no model)\n${lines.join('\n')}`);
  if (flagged.length) console.log(`\nPrivacy: look again at\n  ${flagged.join('\n  ')}`);
  // Aggregates only (no file names, no values), so the numbers can live in the repo.
  const table = (title: string, rows: Record<string, ReturnType<typeof summariseReal>['overall']>) => `\n## ${title}\n\n| | Read | Exact | Near | Missing | Of |\n|---|---|---|---|---|---|\n${Object.entries(rows).sort().map(([k, r]) => `| ${k} | ${r.total ? Math.round(((r.exact + r.near) / r.total) * 100) : 0}% | ${r.exact} | ${r.near} | ${r.total - r.exact - r.near} | ${r.total} |`).join('\n')}\n`;
  fs.writeFileSync(path.join(root, 'docs/REAL_SCAN_REPORT.md'), `---\ntype: record\nstatus: current\nsummary: "How well MARSA's local OCR reads the real-scan corpus (aggregates only), as of the last run."\ntags: [marsa/eval, marsa/ocr]\n---\n# Real-scan reading report\n\n> [!info] REAL SCANS: measured with the local OCR only (no model). Synthetic results are reported separately in docs/EVAL_REPORT.md.\n\nWritten by \`pnpm real:eval\` on ${today()}; ${s.docs} documents. **Read** = the printed value was found in the OCR text (exact: as printed; near: within a small slip a person would still recognise). This is OCR quality only: no model reads these files (D-08). Aggregates only; the documents and answer keys stay out of git.\n\n| | Read |\n|---|---|\n| All fields | ${rate(s.overall)} |\n${table('By how it was captured', s.byKind)}${table('By language', s.byLanguage)}${table('By what makes it hard', s.byDifficulty)}${table('By field', s.byField)}`);
  console.log('\nwrote docs/REAL_SCAN_REPORT.md');
}

if (cmd === 'intake') await intake();
else if (cmd === 'check') await check();
else if (cmd === 'eval') await evaluate();
else die('usage: pnpm real:intake | real:check | real:eval  (see docs/guides/real-scan-intake.md)');
