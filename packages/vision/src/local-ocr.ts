import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvasModule } from '@spot/filetext';
import type { JsonTaskImage, OcrWord } from '@spot/kernel';

/**
 * THE LOCAL OCR (decision 70, round 4.1): Tesseract through tesseract.js 6 (WebAssembly, in a worker thread of this process). Docs: https://github.com/naptha/tesseract.js and
 * https://tesseract-ocr.github.io/tessdoc/. English and Arabic together (eng+ara, tessdata_best, in ../tessdata with their sources and hashes in its README).
 *
 * NOTHING LEAVES THE SERVER: the language files are read from ../tessdata (langPath is a local folder, so tesseract.js reads the file and never fetches; cacheMethod 'none' writes no cache);
 * the worker script and the WebAssembly core are the copies in node_modules (workerPath, corePath); workerBlobURL false. test/local-ocr-network.unit.test.ts runs it with every network call blocked.
 * The image is decoded with @napi-rs/canvas (any format the product accepts becomes a PNG for Tesseract). Four passes, their words together (OCR_PASSES): (1) the text as one block
 * (page segmentation mode 6, tesseract.js's default), at twice the size when the image is small; (2) sparse text (mode 11: words anywhere, no layout), at twice the size unless the image is
 * already large, which finds the small print of a letterhead, a corner or a footer; (3) sparse text again at the image's own size (or 0.6 of a large one) and (4) the block at 3x (or 1.5x),
 * which find faint and oddly sized print the first two miss. Straightening (deskew), turned passes and contrast stretching are available as pass options (OcrPass) and were measured: they found
 * no more names. The boxes are given back in the image's own pixels. A name several passes see is blacked out under every box (and counted once).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
export const TESSDATA_DIR = path.resolve(here, '../tessdata');
const FIXTURES_DIR = path.resolve(here, '../../../fixtures');
const require = createRequire(import.meta.url);
const tesseractRoot = path.dirname(require.resolve('tesseract.js/package.json'));
const coreRoot = path.dirname(createRequire(path.join(tesseractRoot, 'package.json')).resolve('tesseract.js-core/package.json'));
export const OCR_ENGINE = 'tesseract.js 6, eng+ara (tessdata_best)';
/** The worker options: every path is local; nothing names a server. */
export const OCR_OPTIONS = {
  langPath: TESSDATA_DIR,
  cacheMethod: 'none',
  gzip: false,
  workerBlobURL: false,
  workerPath: path.join(tesseractRoot, 'src/worker-script/node/index.js'),
  corePath: coreRoot,
  logger: () => undefined,
} as const;
/** Pass 1 reads an image whose longer side is under this at twice its size; pass 2 (sparse) under the second. */
const UPSCALE_BELOW = 1400, SPARSE_UPSCALE_BELOW = 2400;

interface TWord { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }
interface TWorker { setParameters(p: Record<string, string>): Promise<unknown>; recognize(img: Buffer, o?: object, out?: object): Promise<{ data: { blocks: Array<{ paragraphs: Array<{ lines: Array<{ words: TWord[] }> }> }> | null } }>; terminate(): Promise<unknown> }
let worker: Promise<TWorker> | null = null;
let queue: Promise<unknown> = Promise.resolve();
/** The worker is ended after this long with no page to read (a worker thread keeps a process alive, and holds the language data in memory); the next page starts a new one. */
const IDLE_CLOSE_MS = 5_000;
let idle: NodeJS.Timeout | null = null;
let busy = 0;

function getWorker(): Promise<TWorker> {
  worker ??= (async () => {
    const { createWorker } = require('tesseract.js') as { createWorker: (l: string[], oem: number, o: object) => Promise<TWorker> };
    return createWorker(['eng', 'ara'], 1, OCR_OPTIONS);
  })().catch((e: unknown) => { worker = null; throw e; });
  return worker;
}

/** Ends the OCR worker (tests and scripts: a worker thread keeps the process alive). The next ocrWords starts a new one. */
export async function closeLocalOcr(): Promise<void> {
  const w = worker;
  worker = null;
  if (w) await (await w.catch(() => null))?.terminate();
}

/**
 * One OCR pass: Tesseract's page segmentation mode (6: the text as one block; 11: sparse text, words anywhere), the scale the image is read at (from its longer side), and a rotation: a fixed
 * angle (a stamp or a note written at a slant) or 'deskew' (the page's own slant, measured here, straightened before reading).
 */
export interface OcrPass { psm: '6' | '11'; scale: (long: number) => number; rotate?: number | 'deskew'; /** grey, and the darkest 1% to the brightest 1% stretched to black and white (faint print, a grey scan) */ enhance?: boolean }
type Decoded = { img: unknown; w: number; h: number };

async function decode(image: JsonTaskImage): Promise<Decoded> {
  const { loadImage } = canvasModule();
  const img = await loadImage(Buffer.from(image.data));
  const w = img.width as number, h = img.height as number;
  if (!w || !h) throw new Error('the image has no pixels');
  return { img, w, h };
}

/**
 * The page's slant in degrees (-10 to 10), by the projection profile: the dark pixels of a small grey copy are projected on the vertical axis at each candidate angle; the angle whose rows are
 * sharpest (largest variance) is the slant of the text lines. 0 when nothing is clear.
 */
export async function skewOf(d: Decoded): Promise<number> {
  const { createCanvas } = canvasModule();
  const k = Math.min(1, 900 / Math.max(d.w, d.h));
  const w = Math.max(1, Math.round(d.w * k)), h = Math.max(1, Math.round(d.h * k));
  const c = createCanvas(w, h);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
  x.drawImage(d.img, 0, 0, w, h);
  const px = x.getImageData(0, 0, w, h).data as Uint8ClampedArray;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i]! + px[i + 1]! + px[i + 2]!;
  const mean = sum / (px.length / 4);
  const pts: number[] = [];
  for (let y = 0; y < h; y += 1) for (let xx = 0; xx < w; xx += 1) { const i = (y * w + xx) * 4; if (px[i]! + px[i + 1]! + px[i + 2]! < mean * 0.6) pts.push(xx - w / 2, y - h / 2); }
  if (pts.length < 200) return 0;
  const stride = Math.max(1, Math.floor(pts.length / 2 / 30000));
  let best = 0, bestV = -1;
  for (let a = -10; a <= 10.001; a += 0.5) {
    const r = (a * Math.PI) / 180, sn = Math.sin(r), cs = Math.cos(r);
    const bins = new Float64Array(h * 2 + 2);
    for (let i = 0; i < pts.length; i += 2 * stride) { const yy = Math.round(-pts[i]! * sn + pts[i + 1]! * cs + h); if (yy >= 0 && yy < bins.length) bins[yy]!++; }
    let m = 0; for (const v of bins) m += v; m /= bins.length;
    let v2 = 0; for (const v of bins) v2 += (v - m) * (v - m);
    if (v2 > bestV) { bestV = v2; best = a; }
  }
  return Math.abs(best) < 0.75 ? 0 : best;
}

/** The image at scale f, turned by `deg` degrees (on a white canvas large enough to hold it), as a PNG; and the map from a point of that PNG back to the image's own pixels. */
async function render(d: Decoded, f: number, deg: number, enhance = false): Promise<{ png: Buffer; back: (x: number, y: number) => [number, number] }> {
  const { createCanvas } = canvasModule();
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  const W = d.w * f, H = d.h * f;
  const CW = Math.ceil(Math.abs(W * cs) + Math.abs(H * sn)), CH = Math.ceil(Math.abs(W * sn) + Math.abs(H * cs));
  const c = createCanvas(CW, CH);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CW, CH);
  ctx.translate(CW / 2, CH / 2);
  ctx.rotate(r);
  ctx.drawImage(d.img, -W / 2, -H / 2, W, H);
  if (enhance) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const im = ctx.getImageData(0, 0, CW, CH);
    const px = im.data as Uint8ClampedArray;
    const hist = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) { const g = Math.round(px[i]! * 0.299 + px[i + 1]! * 0.587 + px[i + 2]! * 0.114); px[i] = g; hist[g]!++; }
    const n = px.length / 4;
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255 && (acc += hist[lo]!) < n * 0.01; lo++);
    acc = 0;
    for (; hi > 0 && (acc += hist[hi]!) < n * 0.01; hi--);
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < px.length; i += 4) { const v = Math.max(0, Math.min(255, ((px[i]! - lo) * 255) / span)); px[i] = px[i + 1] = px[i + 2] = v; }
    ctx.putImageData(im, 0, 0);
  }
  const back = (x: number, y: number): [number, number] => {
    const dx = x - CW / 2, dy = y - CH / 2;   // undo the turn, then the scale
    return [(dx * cs + dy * sn + W / 2) / f, (-dx * sn + dy * cs + H / 2) / f];
  };
  return { png: (await c.encode('png')) as Buffer, back };
}
type Pages = Awaited<ReturnType<TWorker['recognize']>>['data'];

/** The words of the image, line by line in reading order, with their boxes in the image's own pixels. Throws when the OCR cannot run (the caller then refuses to send the image). */
/**
 * OCR REPLAY, for the synthetic fixtures only (like the model's cassettes): when SPOT_OCR_REPLAY_DIR names a folder (the evals and the measurement set it to fixtures/ocr-replay), the words of an
 * image are read from `<sha256 of the engine and the bytes>.json` there, and written there the first time. Never in production (refused), never set by the product.
 */
const CORE_VERSION = (JSON.parse(fs.readFileSync(path.join(coreRoot, 'package.json'), 'utf8')) as { version: string }).version;
export const OCR_REPLAY_VERSION = `${OCR_ENGINE}; tesseract.js-core ${CORE_VERSION}; passes psm6 x2<1400, psm11 x2<2400, psm11 x1<2400 else x0.6, psm6 x3<1400 else x1.5; words carry their pass; v3`;
function replayFile(image: JsonTaskImage): string | null {
  const dir = process.env.SPOT_OCR_REPLAY_DIR?.trim();
  if (!dir) return null;
  if (process.env.NODE_ENV === 'production') throw new Error('SPOT_OCR_REPLAY_DIR is for the synthetic fixtures only, never in production');
  // only a folder under the repository's fixtures/ (W3 review): a replay folder can never be pointed at a place where a customer's words would be written
  const rel = path.relative(FIXTURES_DIR, path.resolve(dir));
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('SPOT_OCR_REPLAY_DIR must be a folder under fixtures/');
  return path.join(dir, `${createHash('sha256').update(OCR_REPLAY_VERSION).update('\u0000').update(image.data).digest('hex').slice(0, 40)}.json`);
}

export async function ocrWords(image: JsonTaskImage): Promise<OcrWord[]> {
  const file = replayFile(image);
  if (file && fs.existsSync(file)) return (JSON.parse(fs.readFileSync(file, 'utf8')) as { words: OcrWord[] }).words;
  const words = await ocrWordsLive(image);
  if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify({ engine: OCR_REPLAY_VERSION, words })}\n`); }
  return words;
}

/** The passes the product runs (round 4.1; chosen by measurement, REVIEW-LATER 4.1). */
export const OCR_PASSES: readonly OcrPass[] = [
  { psm: '6', scale: (long) => (long < UPSCALE_BELOW ? 2 : 1) },
  { psm: '11', scale: (long) => (long < SPARSE_UPSCALE_BELOW ? 2 : 1) },
  // round 4.1, after the measurement (owner: "try straightening, upscaling and a second pass at another scale ... keep what helps"): the same two modes at a second scale. On the 10 planted pages
  // typed names found 37 -> 40 of 49, letterheads 10 -> 11 of 18; straightening, 3x, contrast stretching and turned passes found no more (REVIEW-LATER 4.1, LOCAL-READ-MEASURE.md).
  { psm: '11', scale: (long) => (long < SPARSE_UPSCALE_BELOW ? 1 : 0.6) },
  { psm: '6', scale: (long) => (long < UPSCALE_BELOW ? 3 : 1.5) },
];

async function ocrWordsLive(image: JsonTaskImage): Promise<OcrWord[]> { return ocrWordsWith(image, OCR_PASSES); }

/** The words of every pass together, each line numbered on its own, boxes in the image's own pixels (a turned pass gives the upright box around each word). */
export async function ocrWordsWith(image: JsonTaskImage, passes: readonly OcrPass[]): Promise<OcrWord[]> {
  const d = await decode(image);
  const skew = passes.some((p) => p.rotate === 'deskew') ? await skewOf(d) : 0;
  const jobs = await Promise.all(passes.map(async (p) => ({ p, ...(await render(d, p.scale(Math.max(d.w, d.h)), p.rotate === 'deskew' ? -skew : p.rotate ?? 0, p.enhance)) })));
  const run = queue.then(async () => {
    const w = await getWorker();
    const out: Array<{ data: Pages; back: (x: number, y: number) => [number, number]; pass: number }> = [];
    for (const j of jobs) {
      await w.setParameters({ tessedit_pageseg_mode: j.p.psm });
      out.push({ data: (await w.recognize(j.png, {}, { blocks: true, text: false })).data, back: j.back, pass: out.length });
    }
    return out;
  });
  busy++;
  if (idle) { clearTimeout(idle); idle = null; }
  queue = run.catch(() => undefined);   // one page at a time on the one worker
  void run.finally(() => { if (--busy === 0) { idle = setTimeout(() => { idle = null; if (busy === 0) void closeLocalOcr(); }, IDLE_CLOSE_MS); } }).catch(() => undefined);
  const out: OcrWord[] = [];
  let line = 0;
  for (const { data, back, pass } of await run) for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
    for (const w of l.words) {
      const text = w.text.trim();
      if (!text) continue;
      const cs = [back(w.bbox.x0, w.bbox.y0), back(w.bbox.x1, w.bbox.y0), back(w.bbox.x0, w.bbox.y1), back(w.bbox.x1, w.bbox.y1)];
      const xs = cs.map((c) => c[0]), ys = cs.map((c) => c[1]);
      out.push({ text, x0: Math.max(0, Math.min(...xs)), y0: Math.max(0, Math.min(...ys)), x1: Math.min(d.w, Math.max(...xs)), y1: Math.min(d.h, Math.max(...ys)), line, pass });
    }
    line++;
  }
  return out;
}
