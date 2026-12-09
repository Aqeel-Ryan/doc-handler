// LOCAL READERS COMPARED (round 5.1, decision 70): the current local OCR (Tesseract 5 through tesseract.js, eng+ara tessdata_best, the four passes of round 4.1) against other readers that
// run on our own server, on every page image the local reading measurement reads (the 22 image cases, two of them two-page scanned PDFs, and the 10 planted pages: 34 page images). OCR only:
// no model is called, no key is read, nothing is recorded.
//   pnpm exec tsx tools/scripts/local-reader-compare.ts [reader ids, default: every reader whose runtime is present]
// It runs itself again in a child process where every way to the network throws (packages/vision/test/no-network/block-network.mjs, the preload of the OCR network test, in the main thread and
// in worker threads): a reader that tries to reach anything fails, and the report states how many attempts were made (0 is the only acceptable number).
// Measures, per reader: the planted names found in the original page by kind (typed, letterhead, logo, stamp, handwriting: the planted list, whole items as local-read-measure.ts counts them);
// the figures on each page (every number the page shows, from its HTML: fixtures/image-cases/page-text.json and the planted pages' draft) read right, misread or missed; time per page.
// Writes docs/records/LOCAL-READER-COMPARE.measured.md (the hand-written comparison, licences and sizes, is docs/records/LOCAL-READER-COMPARE.md).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { JsonTaskImage, OcrWord } from '../../packages/kernel/src/index.ts';
import type { ImageCase } from '../../fixtures/image-cases/types.ts';
import type { PlantedCase, PlantedItem, PlantedKind } from '../../fixtures/image-cases-planted/types.ts';
import { READERS, type CompareReader } from './ocr-readers/index.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SELF = new URL(import.meta.url).pathname;
const KINDS: readonly PlantedKind[] = ['typed', 'letterhead', 'logo', 'stamp', 'handwriting'];
/** Pages no reader is expected to read (the truth says so): left out of the figures check. */
const UNREADABLE_PAGES = new Set(['neg-blurry']);

// ── the truth ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
/** Arabic-Indic and Persian digits as Western ones, the Arabic thousands and decimal signs as , and . (the same figure, however it is written). */
export const westernize = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d))).replace(/٬/g, ',').replace(/٫/g, '.');
export type FigureClass = 'number' | 'date' | 'code' | 'short';
export interface Figure { run: string; cls: FigureClass }
/**
 * The figures of a text: every run of digits with the separators inside it (1,450 / 3.85 / 31/12/2026 / 2026-12-31 / 14:30), per whitespace token. Class: 'code' when its token holds letters
 * (PO-2026-0457, 40HC), 'date' for a date-shaped run or a year (19xx, 20xx), 'number' for 3 digits or more or a separator (amounts, weights, phone groups), 'short' for one or two digits.
 */
export function figuresOf(text: string): Figure[] {
  const out: Figure[] = [];
  for (const tok of westernize(text).split(/\s+/)) {
    if (!/\d/.test(tok)) continue;
    const letters = /[A-Za-z؀-ۿ]/.test(tok.replace(/[٠-٩]/g, ''));
    for (const m of tok.matchAll(/\d(?:[\d.,/:-]*\d)?/g)) {
      const run = m[0];
      const cls: FigureClass = letters ? 'code' : /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^\d{4}-\d{2}-\d{2}$|^(19|20)\d\d$/.test(run) ? 'date' : run.replace(/\D/g, '').length >= 3 || /[.,]/.test(run) ? 'number' : 'short';
      out.push({ run, cls });
    }
  }
  return out;
}
function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let prev = d[0]!; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]!; d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return d[b.length]!;
}
export type FigureVerdict = 'right' | 'misread' | 'missed';
/**
 * One reading against the page's figures: a figure is RIGHT when the reading holds the same run (each reading's run used once); MISREAD when it does not, but a run left over in the reading is
 * the same figure read with a digit or separator wrong (edit distance 1, or 2 for runs of 5 characters or more, about the same length); MISSED otherwise.
 */
export function judgeFigures(truth: readonly Figure[], read: readonly Figure[]): Array<{ f: Figure; v: FigureVerdict; as?: string }> {
  const left = read.map((r) => r.run);
  const take = (i: number) => left.splice(i, 1)[0]!;
  const res: Array<{ f: Figure; v: FigureVerdict; as?: string }> = truth.map((f) => { const i = left.indexOf(f.run); if (i >= 0) { take(i); return { f, v: 'right' as const }; } return { f, v: 'missed' as const }; });
  for (const r of res) {
    if (r.v !== 'missed') continue;
    const lim = r.f.run.length >= 5 ? 2 : 1;
    const i = left.findIndex((o) => Math.abs(o.length - r.f.run.length) <= 1 && lev(o, r.f.run) <= lim && o.replace(/\D/g, '').length > 0);
    if (i >= 0) { r.v = 'misread'; r.as = take(i); }
  }
  return res;
}

/** Text of a planted item and of what it is looked for in, made comparable (local-read-measure.ts's own rule). */
const norm = (s: string) => s.toLowerCase().replace(/[\s‎‏]+/g, '');
const digits = (s: string) => s.replace(/\D/g, '');
/** Whole items, longest first, each match taken out before shorter ones are looked for (local-read-measure.ts's foundWhole). */
export function foundWhole(items: readonly PlantedItem[], hay: string): boolean[] {
  let words = norm(hay), nums = digits(westernize(hay));
  const keyOf = (p: PlantedItem) => (p.what === 'phone' ? `#${digits(westernize(p.text))}` : norm(p.text));
  const found = new Map<string, boolean>();
  for (const k of [...new Set(items.map(keyOf))].filter((k) => k && k !== '#').sort((a, b) => b.length - a.length)) {
    const phone = k.startsWith('#'), bare = phone ? k.slice(1) : k;
    const hit = phone ? nums.includes(bare) : words.includes(bare);
    found.set(k, hit);
    if (hit) { if (phone) nums = nums.replaceAll(bare, '|'); else words = words.replaceAll(bare, '|'); }
  }
  return items.map((p) => found.get(keyOf(p)) ?? false);
}

const ENT: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·', ndash: '–', mdash: '—', times: '×', rarr: '→', larr: '←', hellip: '…', deg: '°' };
/** The text a page's HTML shows (styles, drawings and tags out, entities decoded). */
export const shownText = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&([a-z]+);/gi, (m, n: string) => ENT[n] ?? m).replace(/\s+/g, ' ').trim();

interface Page { id: string; caseId: string; set: 'image-cases' | 'planted'; image: JsonTaskImage; truthText: string; planted: PlantedItem[] }

async function pages(): Promise<Page[]> {
  const { prepareImages, taskImages } = await import('../../packages/vision/src/index.ts');
  const { IMAGE_CASES } = await import('../../fixtures/image-cases/index.ts');
  // as local-read-measure.ts does: the generated planted index is not type-checked here
  const { PLANTED_CASES } = await import('../../fixtures/image-cases-planted/index.ts' as string) as { PLANTED_CASES: PlantedCase[] };
  const text22 = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/image-cases/page-text.json'), 'utf8')) as Record<string, string[]>;
  const drafts = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/image-cases-planted/source/images-planted-10.json'), 'utf8')) as Array<{ id: string; html: string }>;
  const out: Page[] = [];
  const sets: Array<['image-cases' | 'planted', string, Array<ImageCase | PlantedCase>]> = [['image-cases', 'fixtures/image-cases', IMAGE_CASES as ImageCase[]], ['planted', 'fixtures/image-cases-planted', PLANTED_CASES as PlantedCase[]]];
  for (const [set, dir, cases] of sets) for (const c of cases) {
    const files = c.files.map((f, i) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, dir, f))) }));
    const imgs = taskImages((await prepareImages(files)).files);
    const texts = set === 'planted' ? [shownText(drafts.find((d) => d.id === c.id)!.html)] : text22[c.id]!;
    if (texts.length !== imgs.length) throw new Error(`${c.id}: ${imgs.length} page images, ${texts.length} page texts`);
    imgs.forEach((image, k) => out.push({ id: imgs.length > 1 ? `${c.id} p${k + 1}` : c.id, caseId: c.id, set, image, truthText: texts[k]!, planted: 'planted' in c ? c.planted : [] }));
  }
  return out;
}

// ── one reader over every page (in the network-blocked child) ─────────────────────────────────────────────────────────────────────────────────────────
interface PageResult { id: string; set: string; ms: number; words: OcrWord[]; error?: string }
interface ReaderRun { id: string; label: string; skipped?: string; pages: PageResult[] }

async function child(ids: string[], outFile: string): Promise<void> {
  const ps = await pages();
  const runs: ReaderRun[] = [];
  for (const r of READERS.filter((x) => !ids.length || ids.includes(x.id))) {
    const why = await r.available();
    if (why) { runs.push({ id: r.id, label: r.label, skipped: why, pages: [] }); continue; }
    const res: PageResult[] = [];
    for (const p of ps) {
      const t0 = performance.now();
      try { const words = await r.read(p.image); res.push({ id: p.id, set: p.set, ms: performance.now() - t0, words }); }
      catch (e) { res.push({ id: p.id, set: p.set, ms: performance.now() - t0, words: [], error: e instanceof Error ? e.message : String(e) }); }
      process.stderr.write(`${r.id.padEnd(22)} ${p.id.padEnd(26)} ${(res.at(-1)!.ms / 1000).toFixed(1)} s ${res.at(-1)!.error ?? `${res.at(-1)!.words.length} words`}\n`);
    }
    await r.close?.();
    runs.push({ id: r.id, label: r.label, pages: res });
  }
  fs.writeFileSync(outFile, JSON.stringify(runs));
}

// ── the report ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A reading's word groups to judge figures on: each pass on its own (a figure is right when any pass read it right; misread when none did and one misread it). */
const byPass = (ws: readonly OcrWord[]) => { const m = new Map<number, OcrWord[]>(); for (const w of ws) { const k = w.pass ?? 0; m.set(k, [...(m.get(k) ?? []), w]); } return [...m.values()]; };
const textOf = (ws: readonly OcrWord[]) => { const lines = new Map<number, string[]>(); for (const w of ws) lines.set(w.line, [...(lines.get(w.line) ?? []), w.text]); return [...lines.values()].map((l) => l.join(' ')).join('\n'); };

function report(runs: ReaderRun[], ps: Page[], attempts: number): string {
  const lines: string[] = [
    '# Local readers compared: measured (round 5.1)', '',
    `Generated by \`tools/scripts/local-reader-compare.ts\` on ${new Date().toLocaleDateString('en-CA')} (${os.platform()} ${os.arch()}, ${os.cpus()[0]?.model ?? 'cpu'}, one page at a time). OCR only: no model call, no cost. ${ps.length} page images: the 22 image cases (two are two-page scanned PDFs, rendered to page images as the product does) and the 10 planted pages.`,
    `Network: every reader ran in a child process where fetch, http, https, net, tls and dns throw (main thread and worker threads); attempts made: **${attempts}**.`, '',
  ];
  const ok = runs.filter((r) => !r.skipped);
  for (const r of runs.filter((x) => x.skipped)) lines.push(`- ${r.label}: **not run**: ${r.skipped}`);
  if (runs.some((x) => x.skipped)) lines.push('');
  // names by kind
  const planted = ps.filter((p) => p.planted.length);
  const kindTotals = Object.fromEntries(KINDS.map((k) => [k, planted.flatMap((p) => p.planted).filter((x) => x.kind === k).length]));
  const subsets = (r: ReaderRun): Array<[string, (w: OcrWord) => boolean]> => {
    const passes = new Set(r.pages.flatMap((p) => p.words.map((w) => w.pass ?? 0)));
    return passes.size > 1 ? [[`${r.label}`, () => true], ...[...passes].sort().map((n): [string, (w: OcrWord) => boolean] => [`${r.label}, pass ${n + 1} only`, (w) => (w.pass ?? 0) === n])] : [[r.label, () => true]];
  };
  lines.push('## Planted names found in the original page, by kind', '', 'Whole items as `local-read-measure.ts` counts them (the planted list; longest first; a phone by its digits): what the reader can see and so what the black-out can hide.', '',
    `| reader | ${KINDS.map((k) => `${k} (${kindTotals[k]})`).join(' | ')} | all (${planted.reduce((n, p) => n + p.planted.length, 0)}) |`, `|---|${KINDS.map(() => '---').join('|')}|---|`);
  for (const r of ok) for (const [label, keep] of subsets(r)) {
    const found = planted.flatMap((p) => { const pr = r.pages.find((x) => x.id === p.id)!; const f = foundWhole(p.planted, textOf(pr.words.filter(keep))); return p.planted.map((x, i) => ({ kind: x.kind, hit: f[i]! })); });
    lines.push(`| ${label} | ${KINDS.map((k) => found.filter((x) => x.kind === k && x.hit).length).join(' | ')} | ${found.filter((x) => x.hit).length} |`);
  }
  // figures
  const figPages = ps.filter((p) => !UNREADABLE_PAGES.has(p.caseId));
  const CLS: FigureClass[] = ['number', 'date', 'code', 'short'];
  const truthAll = figPages.flatMap((p) => figuresOf(p.truthText));
  lines.push('', '## Figures on the page: read right, misread, missed', '',
    `Every figure the page shows (from its HTML), ${truthAll.length} on ${figPages.length} pages (neg-blurry left out: nothing on it can be read). number = 3 digits or more or a separator (amounts, weights, phone groups); date = a date or a year; code = in a word with letters (PO-2026-0457, 40HC); short = one or two digits. Misread = not read right, and a figure of about the same length one digit or sign off is there instead (2 for 5 characters or more). For a reader with several passes a figure is right when any pass read it right.`, '',
    '| reader | right | misread | missed | number: right / misread / missed | date | code | short |', '|---|---|---|---|---|---|---|---|');
  const misList: Record<string, string[]> = {};
  for (const r of ok) {
    const all: Array<{ f: Figure; v: FigureVerdict }> = [];
    misList[r.id] = [];
    for (const p of figPages) {
      const pr = r.pages.find((x) => x.id === p.id)!;
      const truth = figuresOf(p.truthText);
      const per = byPass(pr.words).map((ws) => judgeFigures(truth, figuresOf(textOf(ws))));
      truth.forEach((f, i) => {
        const vs = per.map((x) => x[i]!);
        const v: FigureVerdict = vs.some((x) => x.v === 'right') ? 'right' : vs.some((x) => x.v === 'misread') ? 'misread' : 'missed';
        all.push({ f, v });
        if (v === 'misread') misList[r.id]!.push(`${p.id}: ${f.run} (${f.cls}) read as ${[...new Set(vs.filter((x) => x.v === 'misread').map((x) => x.as))].join(' / ')}`);
      });
    }
    const c = (v: FigureVerdict, cls?: FigureClass) => all.filter((x) => x.v === v && (!cls || x.f.cls === cls)).length;
    lines.push(`| ${r.label} | ${c('right')} | ${c('misread')} | ${c('missed')} | ${CLS.map((k) => `${c('right', k)} / ${c('misread', k)} / ${c('missed', k)}`).join(' | ')} |`);
  }
  // time
  lines.push('', '## Time per page', '', '| reader | mean s | median s | slowest s (page) | pages with an error |', '|---|---|---|---|---|');
  for (const r of ok) {
    const ms = r.pages.map((p) => p.ms).sort((a, b) => a - b);
    const slow = r.pages.reduce((a, b) => (b.ms > a.ms ? b : a));
    lines.push(`| ${r.label} | ${(ms.reduce((a, b) => a + b, 0) / ms.length / 1000).toFixed(1)} | ${(ms[Math.floor(ms.length / 2)]! / 1000).toFixed(1)} | ${(slow.ms / 1000).toFixed(1)} (${slow.id}) | ${r.pages.filter((p) => p.error).map((p) => `${p.id}: ${p.error}`).join('; ') || 'none'} |`);
  }
  lines.push('', '## Figures misread, listed', '');
  for (const r of ok) lines.push(`**${r.label}** (${misList[r.id]!.length}):`, '', ...(misList[r.id]!.length ? misList[r.id]!.map((m) => `- ${m}`) : ['- none']), '');
  // per page: names found
  lines.push('## Planted names per page', '', `| page | planted | ${ok.map((r) => r.label).join(' | ')} |`, `|---|---|${ok.map(() => '---').join('|')}|`);
  for (const p of planted) lines.push(`| ${p.id} | ${p.planted.length} | ${ok.map((r) => foundWhole(p.planted, textOf(r.pages.find((x) => x.id === p.id)!.words)).filter(Boolean).length).join(' | ')} |`);
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const ids = process.argv.slice(2);
  if (process.env.LRC_CHILD === '1') { await child(ids, process.env.LRC_OUT!); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lrc-'));
  const log = path.join(tmp, 'attempts.log'), loaded = path.join(tmp, 'loaded.log'), out = path.join(tmp, 'runs.json');
  try {
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', './packages/vision/test/no-network/block-network.mjs', SELF, ...ids], {
      cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, LRC_CHILD: '1', LRC_OUT: out, NO_NET_LOG: log, NO_NET_LOADED: loaded, SPOT_OCR_REPLAY_DIR: '' },
    });
    if (r.status !== 0) throw new Error(`the readers' run failed (exit ${r.status})`);
    if (!fs.readFileSync(loaded, 'utf8').includes('main')) throw new Error('the network block was not loaded');
    const attempts = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0;
    const runs = JSON.parse(fs.readFileSync(out, 'utf8')) as ReaderRun[];
    const md = report(runs, await pages(), attempts);
    fs.writeFileSync(path.join(root, 'docs/records/LOCAL-READER-COMPARE.measured.md'), md);
    console.log(md);
    if (attempts) { console.error(`STOP: ${attempts} network attempts (${fs.readFileSync(log, 'utf8').trim().split('\n').slice(0, 5).join('; ')})`); process.exitCode = 3; }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
export type { CompareReader };
