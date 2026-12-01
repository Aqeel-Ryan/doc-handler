/**
 * OCR bake-off (docs/archive/NEXT-OCR-AND-UI.md, slice 1).
 *
 *   docker compose --profile ocr up -d --build ocr-tesseract ocr-paddle
 *   pnpm ocr:bakeoff --engines tesseract,paddle-server
 *   docker compose stop ocr-paddle && docker compose --profile ocr-bakeoff up -d ocr-paddle-mobile
 *   pnpm ocr:bakeoff --engines paddle-mobile
 *   pnpm ocr:bakeoff --rescore            # report over everything cached
 *
 * Runs every engine over fixtures/scans/* and generated variants (rotated 90/180, skewed,
 * downscaled, JPEG q40), each both raw and through preprocessImage(). Scores at field level
 * against fixtures/scans/expected.json and writes the data section of docs/plans/OCR-BAKEOFF.md.
 *
 * A field scores as "found" when its printed value appears in the OCR text after normalisation.
 * That is the ceiling for extraction: the LLM is a locator (D-07) and can only copy values the
 * OCR produced, so a value OCR did not read correctly cannot be extracted correctly.
 *
 * Raw engine responses are cached in .cache/ocr-bakeoff/ so --rescore re-scores without OCR.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { preprocessImage } from '@marsa/platform';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scanDir = path.join(root, 'fixtures/scans');
const cacheDir = path.join(root, '.cache/ocr-bakeoff');
const reportPath = path.join(root, 'docs/plans/OCR-BAKEOFF.md');

interface Engine {
  id: string;
  url: string;
  image: string; // compose image, for the size column
}
const ENGINES: Engine[] = [
  { id: 'tesseract', url: 'http://localhost:8701/ocr?lang=en', image: 'marsa-qatar-ocr-tesseract' },
  { id: 'paddle-server', url: 'http://localhost:8702/ocr?lang=en&model=server', image: 'marsa-qatar-ocr-paddle' },
  { id: 'paddle-mobile', url: 'http://localhost:8704/ocr?lang=en&model=mobile', image: 'marsa-qatar-ocr-paddle' },
];

const VARIANTS: Record<string, (b: Buffer) => Promise<Buffer>> = {
  original: async (b) => b,
  rot90: (b) => sharp(b).rotate(90).jpeg({ quality: 92 }).toBuffer(),
  rot180: (b) => sharp(b).rotate(180).jpeg({ quality: 92 }).toBuffer(),
  skew7: (b) => sharp(b).rotate(7, { background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer(),
  downscale50: async (b) => {
    const m = await sharp(b).metadata();
    return sharp(b).resize(Math.round(m.width! / 2)).jpeg({ quality: 92 }).toBuffer();
  },
  jpeg40: (b) => sharp(b).jpeg({ quality: 40 }).toBuffer(),
};
const PIPELINES = ['raw', 'pre'] as const;

interface OcrResponse {
  engine: string;
  width: number;
  height: number;
  rotated: number;
  ms: number;
  lines: Array<{ text: string; bbox: number[]; conf: number }>;
}
interface Run {
  engine: string;
  scan: string;
  variant: string;
  pipeline: (typeof PIPELINES)[number];
  ms: number; // engine time only
  preMs: number;
  error?: string;
  text: string;
}

// ---------- scoring ----------

/** Unicode-fold, uppercase, split letter/digit runs, punctuation to single spaces. */
export function norm(s: string): string {
  return s
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[–—]/g, '-')
    .replace(/(\p{L})(\p{N})|(\p{N})(\p{L})/gu, '$1$3 $2$4')
    .replace(/(\p{L})(\p{N})|(\p{N})(\p{L})/gu, '$1$3 $2$4')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
const alnum = (s: string) => s.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');

function levenshteinWithin1(text: string, needle: string): boolean {
  // true when some window of text is at most one substitution away from needle
  for (let i = 0; i + needle.length <= text.length; i++) {
    let diff = 0;
    for (let j = 0; j < needle.length && diff <= 1; j++) if (text[i + j] !== needle[j]) diff++;
    if (diff <= 1) return true;
  }
  return false;
}

type Outcome = 'found' | 'near' | 'missed';
function scoreField(kind: string, expected: string[], text: string): Outcome {
  if (kind === 'code') {
    const hay = alnum(text);
    if (expected.some((e) => hay.includes(alnum(e)))) return 'found';
    return expected.some((e) => levenshteinWithin1(hay, alnum(e))) ? 'near' : 'missed';
  }
  const hay = ` ${norm(text.replace(/\n/g, ' '))} `;
  return expected.some((e) => hay.includes(` ${norm(e)} `)) ? 'found' : 'missed';
}

// ---------- running ----------

async function callEngine(e: Engine, bytes: Uint8Array): Promise<OcrResponse> {
  const res = await fetch(e.url, { method: 'POST', body: bytes, signal: AbortSignal.timeout(600_000) });
  const body = (await res.json()) as OcrResponse & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

async function healthy(e: Engine): Promise<boolean> {
  try {
    return (await fetch(new URL('/health', e.url), { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

function orderedText(r: OcrResponse): string {
  // reading order: top-to-bottom rows (half a line-height tolerance), left-to-right within a row
  const ls = [...r.lines].sort((a, b) => a.bbox[1]! - b.bbox[1]!);
  const rows: (typeof ls)[] = [];
  for (const l of ls) {
    const row = rows[rows.length - 1];
    const h = l.bbox[3]! - l.bbox[1]!;
    if (row && Math.abs(row[0]!.bbox[1]! - l.bbox[1]!) < h / 2) row.push(l);
    else rows.push([l]);
  }
  return rows.map((row) => row.sort((a, b) => a.bbox[0]! - b.bbox[0]!).map((l) => l.text).join('  ')).join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const rescore = args.includes('--rescore');
  const only = args.includes('--engines') ? args[args.indexOf('--engines') + 1]!.split(',') : null;
  const expected = JSON.parse(fs.readFileSync(path.join(scanDir, 'expected.json'), 'utf8'));
  const scans = Object.keys(expected.scans);
  fs.mkdirSync(cacheDir, { recursive: true });

  const engines: Engine[] = [];
  for (const e of ENGINES) {
    if (only && !only.includes(e.id)) continue;
    if (rescore || (await healthy(e))) engines.push(e);
    else console.warn(`skip ${e.id}: ${e.url} not healthy`);
  }

  const runs: Run[] = [];
  for (const scan of scans) {
    const original = fs.readFileSync(path.join(scanDir, scan));
    for (const [variant, make] of Object.entries(VARIANTS)) {
      const varied = await make(original);
      for (const pipeline of PIPELINES) {
        const t0 = Date.now();
        const input = pipeline === 'pre' ? (await preprocessImage(varied)).bytes : new Uint8Array(varied);
        const preMs = pipeline === 'pre' ? Date.now() - t0 : 0;
        for (const e of engines) {
          const cacheFile = path.join(cacheDir, `${e.id}__${scan}__${variant}__${pipeline}.json`);
          let run: Run;
          if (fs.existsSync(cacheFile)) {
            run = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          } else if (rescore) {
            continue;
          } else {
            try {
              const r = await callEngine(e, input);
              run = { engine: e.id, scan, variant, pipeline, ms: r.ms, preMs, text: orderedText(r) };
            } catch (err) {
              run = { engine: e.id, scan, variant, pipeline, ms: 0, preMs, text: '', error: String(err) };
            }
            fs.writeFileSync(cacheFile, JSON.stringify(run, null, 1));
          }
          runs.push(run);
          process.stdout.write(`${e.id.padEnd(14)} ${scan.padEnd(28)} ${variant.padEnd(12)} ${pipeline}  cleanup ${(run.preMs / 1000).toFixed(1)}s  ocr ${(run.ms / 1000).toFixed(1)}s${run.error ? '  ERROR ' + run.error : ''}\n`);
        }
      }
    }
  }
  writeReport(runs, expected, engines);
}

// ---------- report ----------

interface Scored extends Run {
  fields: Record<string, Outcome>;
}

function writeReport(runs: Run[], expected: any, engines: Engine[]) {
  const kinds: Record<string, string> = expected.fields;
  const scored: Scored[] = runs.map((r) => {
    const exp = expected.scans[r.scan];
    const fields: Record<string, Outcome> = {};
    for (const [f, kind] of Object.entries(kinds)) {
      if (exp[f] == null) continue;
      fields[f] = r.error ? 'missed' : scoreField(kind, [exp[f], ...(exp.alternatives?.[f] ?? [])], r.text);
    }
    return { ...r, fields };
  });

  const pct = (xs: Outcome[]) => (xs.length ? `${Math.round((100 * xs.filter((x) => x === 'found').length) / xs.length)}%` : '–');
  const all = (rs: Scored[]) => rs.flatMap((r) => Object.values(r.fields));
  const ids = [...new Set(scored.map((r) => r.engine))];
  const by = (pred: (r: Scored) => boolean) => scored.filter(pred);
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : 0; };
  const p90 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.9))]! : 0; };
  const imageSize = (img: string) => {
    try {
      const bytes = Number(execFileSync('docker', ['image', 'inspect', img, '--format', '{{.Size}}'], { encoding: 'utf8' }).trim());
      return `${(bytes / 1e9).toFixed(2)} GB`;
    } catch {
      return 'n/a';
    }
  };

  const out: string[] = [];
  const nScans = new Set(scored.map((r) => r.scan)).size;
  out.push(`Generated by \`pnpm ocr:bakeoff\` on ${new Date().toISOString().slice(0, 10)}. ${nScans} scans × ${Object.keys(VARIANTS).length} variants × ${PIPELINES.length} pipelines per engine. "pre" = \`preprocessImage()\` (EXIF orient, grayscale, normalise, resize to 1600–2400 px, deskew).`);
  out.push(`Hardware: ${hostCpu()}, Docker VM with 4 CPUs / 4 GB. CPU only, no GPU.`);
  out.push('');
  out.push('### Overall: share of critical fields found verbatim');
  out.push('');
  out.push('| Engine | raw | pre | cleanup s (median) | OCR s (median) | total s/page (pre, median) | p90 | image size |');
  out.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const id of ids) {
    const e = engines.find((x) => x.id === id) ?? ENGINES.find((x) => x.id === id)!;
    const pre = by((r) => r.engine === id && r.pipeline === 'pre' && !r.error);
    out.push(`| ${id} | ${pct(all(by((r) => r.engine === id && r.pipeline === 'raw')))} | ${pct(all(by((r) => r.engine === id && r.pipeline === 'pre')))} | ${(median(pre.map((r) => r.preMs)) / 1000).toFixed(1)} | ${(median(pre.map((r) => r.ms)) / 1000).toFixed(1)} | ${(median(pre.map((r) => r.ms + r.preMs)) / 1000).toFixed(1)} | ${(p90(pre.map((r) => r.ms + r.preMs)) / 1000).toFixed(1)} | ${imageSize(e.image)} |`);
  }
  out.push('');
  out.push('### By variant (pre pipeline)');
  out.push('');
  out.push(`| Engine | ${Object.keys(VARIANTS).join(' | ')} |`);
  out.push(`| --- |${Object.keys(VARIANTS).map(() => ' ---: |').join('')}`);
  for (const id of ids) {
    out.push(`| ${id} | ${Object.keys(VARIANTS).map((v) => pct(all(by((r) => r.engine === id && r.pipeline === 'pre' && r.variant === v)))).join(' | ')} |`);
  }
  out.push('');
  out.push('### By variant (raw pipeline)');
  out.push('');
  out.push(`| Engine | ${Object.keys(VARIANTS).join(' | ')} |`);
  out.push(`| --- |${Object.keys(VARIANTS).map(() => ' ---: |').join('')}`);
  for (const id of ids) {
    out.push(`| ${id} | ${Object.keys(VARIANTS).map((v) => pct(all(by((r) => r.engine === id && r.pipeline === 'raw' && r.variant === v)))).join(' | ')} |`);
  }
  out.push('');
  out.push('### By field (pre pipeline, all variants)');
  out.push('');
  out.push('Code fields also count "near" reads (one character off, e.g. O for 0): these are the misreads the check-digit validators and the dual read must catch.');
  out.push('');
  out.push(`| Field | ${ids.join(' | ')} |`);
  out.push(`| --- |${ids.map(() => ' ---: |').join('')}`);
  for (const f of Object.keys(kinds)) {
    const cells = ids.map((id) => {
      const os = by((r) => r.engine === id && r.pipeline === 'pre').map((r) => r.fields[f]).filter((x): x is Outcome => !!x);
      const near = os.filter((o) => o === 'near').length;
      return `${pct(os)}${near ? ` (+${near} near)` : ''}`;
    });
    out.push(`| ${f} | ${cells.join(' | ')} |`);
  }
  out.push('');
  out.push('### By scan (pre pipeline, original image)');
  out.push('');
  const scans = [...new Set(scored.map((r) => r.scan))];
  out.push(`| Scan | ${ids.join(' | ')} |`);
  out.push(`| --- |${ids.map(() => ' --- |').join('')}`);
  for (const s of scans) {
    const cells = ids.map((id) => {
      const r = scored.find((x) => x.engine === id && x.scan === s && x.variant === 'original' && x.pipeline === 'pre');
      if (!r) return '–';
      const missed = Object.entries(r.fields).filter(([, o]) => o !== 'found').map(([f, o]) => (o === 'near' ? `${f}~` : f));
      return `${pct(Object.values(r.fields))}${missed.length ? ` missed: ${missed.join(', ')}` : ''}`;
    });
    out.push(`| ${s} | ${cells.join(' | ')} |`);
  }
  const errors = scored.filter((r) => r.error);
  if (errors.length) {
    out.push('');
    out.push(`### Engine errors (${errors.length})`);
    out.push('');
    for (const r of errors.slice(0, 20)) out.push(`- ${r.engine} ${r.scan} ${r.variant} ${r.pipeline}: ${r.error!.slice(0, 160)}`);
  }

  const start = '<!-- bakeoff:data:start -->';
  const end = '<!-- bakeoff:data:end -->';
  const block = `${start}\n${out.join('\n')}\n${end}`;
  const existing = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : `# OCR bake-off\n\n${start}\n${end}\n`;
  fs.writeFileSync(reportPath, existing.includes(start) ? existing.replace(new RegExp(`${start}[\\s\\S]*${end}`), block) : `${existing}\n${block}\n`);
  console.log(`\nwrote ${path.relative(root, reportPath)}`);
}

function hostCpu(): string {
  try {
    return execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown CPU';
  }
}

await main();
