import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvasModule } from '@spot/filetext';
import type { JsonTaskImage, OcrWord } from '@spot/kernel';

/**
 * A SECOND LOCAL READER (decision 70, round 5.1): PaddleOCR PP-OCRv5 (Apache-2.0, https://github.com/PaddlePaddle/PaddleOCR), the official ONNX exports of its mobile text detector and its
 * English and Arabic recognizers (https://huggingface.co/PaddlePaddle), run by ONNX Runtime for Node (onnxruntime-node, MIT, https://onnxruntime.ai) in this process. Chosen by measurement
 * (docs/records/LOCAL-READER-COMPARE.md): its words are added to Tesseract's as one more pass (local-ocr-joined.ts).
 *
 * NOTHING LEAVES THE SERVER: the model files are read from ../ppocr (sources and sha256 in its README); ONNX Runtime runs them on the CPU; no file is fetched. The no-network test
 * (test/local-ocr-joined.unit.test.ts) runs it with every network call blocked.
 *
 * The pipeline is PaddleOCR's own: DB text detection (probability above 0.3, a box's mean above 0.6, unclip 1.5) on the page scaled so its longer side is DET_LONG (small pages are scaled up:
 * small print is found more often), then each detected line is read at height 48 by both recognizers (CTC) and the more confident reading is kept; the word boxes come from the recognizer's
 * time steps. An Arabic reading is put in logical order with PaddleOCR's pred_reverse, and an Arabic line's words are given right to left. Boxes are in the image's own pixels.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
export const PPOCR_DIR = path.resolve(here, '../ppocr');
export const PPOCR_MODELS = { det: 'PP-OCRv5_mobile_det_onnx', recs: ['en_PP-OCRv5_mobile_rec_onnx', 'arabic_PP-OCRv5_mobile_rec_onnx'] } as const;
/** The longer side the page is detected at (measured: 2400 found the most names; docs/records/LOCAL-READER-COMPARE.md). */
export const DET_LONG = 2400;
const require = createRequire(import.meta.url);

type Tensor = { data: Float32Array; dims: readonly number[] };
type Session = { inputNames: readonly string[]; outputNames: readonly string[]; run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>; release(): Promise<void> };
type Ort = { InferenceSession: { create(p: string, o?: object): Promise<Session> }; Tensor: new (t: 'float32', d: Float32Array, dims: number[]) => unknown };
const ort = (): Ort => require('onnxruntime-node') as Ort;
export const ORT_VERSION = (JSON.parse(fs.readFileSync(require.resolve('onnxruntime-node/package.json'), 'utf8')) as { version: string }).version;

/** The character list of a recognizer, from its inference.yml (PostProcess.character_dict: one YAML list item a line). */
export function dictOf(yml: string): string[] {
  const at = yml.indexOf('character_dict:');
  if (at < 0) throw new Error('no character_dict');
  const out: string[] = [];
  for (const l of yml.slice(at).split('\n').slice(1)) {
    if (!l.startsWith('  - ')) { if (l.trim() === '') continue; break; }
    let v = l.slice(4);
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) v = v.slice(1, -1).replace(/''/g, "'");
    else if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = JSON.parse(v) as string;
    out.push(v);
  }
  return out;
}

/** PaddleOCR's pred_reverse (arabic): a reading in visual order put back in logical order; runs of Latin letters, digits and " :*./%+-" stay as they are. */
export function predReverse(s: string): string {
  const parts: string[] = [];
  let cur = '';
  for (const c of s) { if (!/[a-zA-Z0-9 :*./%+-]/.test(c)) { if (cur) parts.push(cur); parts.push(c); cur = ''; } else cur += c; }
  if (cur) parts.push(cur);
  return parts.reverse().join('');
}
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

interface Box { x0: number; y0: number; x1: number; y1: number }
/** DB post-processing with upright boxes: the connected parts of the probability map above `thresh`, kept when their mean is at least `boxThresh`, grown by DB's unclip offset. */
export function dbBoxes(prob: Float32Array, W: number, H: number, thresh = 0.3, boxThresh = 0.6, unclip = 1.5): Array<Box & { score: number }> {
  const seen = new Uint8Array(W * H);
  const out: Array<Box & { score: number }> = [];
  const stack: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (seen[i] || prob[i]! <= thresh) continue;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, sum = 0, n = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!; const x = k % W, y = (k - x) / W;
      sum += prob[k]!; n++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (!seen[j] && prob[j]! > thresh) { seen[j] = 1; stack.push(j); }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (Math.min(w, h) < 3 || sum / n < boxThresh) continue;
    const d = (w * h * unclip) / (2 * (w + h));
    // DB's unclip grows the shrunk text kernel back to the text; upward and downward only half as much (measured: the full offset makes a line box about 1.3 times the text's height, and a
    // placeholder fitted to that box fills it to the edges)
    out.push({ x0: Math.max(0, x0 - d), y0: Math.max(0, y0 - d / 2), x1: Math.min(W, x1 + 1 + d), y1: Math.min(H, y1 + 1 + d / 2), score: sum / n });
  }
  return out;
}

/** Greedy CTC decoding (index 0 the blank; a space after the list when the model has one class more) with the time step of each character kept. */
export function ctc(probs: Float32Array, T: number, C: number, chars: readonly string[]): { text: string; at: number[]; conf: number } {
  const list = C === chars.length + 2 ? [...chars, ' '] : [...chars];
  let text = '', prev = -1, confSum = 0, n = 0;
  const at: number[] = [];
  for (let t = 0; t < T; t++) {
    let best = 0, bp = -1;
    for (let c = 0; c < C; c++) { const p = probs[t * C + c]!; if (p > bp) { bp = p; best = c; } }
    if (best !== 0 && best !== prev) { text += list[best - 1] ?? ''; at.push(t); confSum += bp; n++; }
    prev = best;
  }
  return { text, at, conf: n ? confSum / n : 0 };
}

interface Model { det: Session; recs: Array<{ session: Session; chars: string[] }> }
let model: Promise<Model> | null = null;
let queue: Promise<unknown> = Promise.resolve();
function load(): Promise<Model> {
  model ??= (async () => {
    const { InferenceSession } = ort();
    const opts = { executionProviders: ['cpu'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
    const det = await InferenceSession.create(path.join(PPOCR_DIR, PPOCR_MODELS.det, 'inference.onnx'), opts);
    const recs = await Promise.all(PPOCR_MODELS.recs.map(async (r) => ({
      session: await InferenceSession.create(path.join(PPOCR_DIR, r, 'inference.onnx'), opts), chars: dictOf(fs.readFileSync(path.join(PPOCR_DIR, r, 'inference.yml'), 'utf8')),
    })));
    return { det, recs };
  })().catch((e: unknown) => { model = null; throw e; });
  return model;
}
/** Frees the sessions (tests and scripts); the next read loads them again. */
export async function closePpocr(): Promise<void> {
  const m = model;
  model = null;
  const s = await m?.catch(() => null);
  if (s) await Promise.all([s.det.release(), ...s.recs.map((r) => r.session.release())]);
}

/** The words of the page with their boxes, every line numbered (pass 0). Throws when the reader cannot run (the caller then refuses to send the image). One page at a time. */
export function ppocrWords(image: JsonTaskImage): Promise<OcrWord[]> {
  const run = queue.then(() => read(image));
  queue = run.catch(() => undefined);
  return run;
}

async function read(image: JsonTaskImage): Promise<OcrWord[]> {
  const m = await load();
  const { Tensor } = ort();
  const { loadImage, createCanvas } = canvasModule();
  const img = await loadImage(Buffer.from(image.data));
  const W0 = img.width as number, H0 = img.height as number;
  if (!W0 || !H0) throw new Error('the image has no pixels');
  const k = DET_LONG / Math.max(W0, H0);
  const W = Math.max(32, Math.round((W0 * k) / 32) * 32), H = Math.max(32, Math.round((H0 * k) / 32) * 32);
  const c = createCanvas(W, H); const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H);
  const px = x.getImageData(0, 0, W, H).data as Uint8ClampedArray;
  const mean = [0.406, 0.456, 0.485], std = [0.225, 0.224, 0.229];   // BGR order, as PaddleOCR reads
  const det = new Float32Array(3 * W * H);
  for (let i = 0; i < W * H; i++) for (let ch = 0; ch < 3; ch++) det[ch * W * H + i] = (px[i * 4 + (2 - ch)]! / 255 - mean[ch]!) / std[ch]!;
  const prob = (await m.det.run({ [m.det.inputNames[0]!]: new Tensor('float32', det, [1, 3, H, W]) }))[m.det.outputNames[0]!]!;
  const sx = W0 / W, sy = H0 / H;
  const boxes = dbBoxes(prob.data, W, H).map((b) => ({ x0: b.x0 * sx, y0: b.y0 * sy, x1: b.x1 * sx, y1: b.y1 * sy }))
    .filter((b) => b.x1 - b.x0 >= 4 && b.y1 - b.y0 >= 4)
    .sort((a, b) => (Math.abs(a.y0 - b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) / 2 ? a.y0 - b.y0 : a.x0 - b.x0));
  const words: OcrWord[] = [];
  let line = 0;
  for (const b of boxes) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const RW = Math.min(3200, Math.max(16, Math.ceil((48 * bw) / bh)));
    const rc = createCanvas(RW, 48); const rx = rc.getContext('2d');
    rx.drawImage(img, b.x0, b.y0, bw, bh, 0, 0, RW, 48);
    const rp = rx.getImageData(0, 0, RW, 48).data as Uint8ClampedArray;
    const t = new Float32Array(3 * 48 * RW);
    for (let i = 0; i < 48 * RW; i++) for (let ch = 0; ch < 3; ch++) t[ch * 48 * RW + i] = (rp[i * 4 + (2 - ch)]! / 255 - 0.5) / 0.5;
    let best: { text: string; at: number[]; conf: number; T: number } | null = null;
    for (const r of m.recs) {
      const out = (await r.session.run({ [r.session.inputNames[0]!]: new Tensor('float32', t, [1, 3, 48, RW]) }))[r.session.outputNames[0]!]!;
      const [, T, C] = out.dims as [number, number, number];
      const d = ctc(out.data, T, C, r.chars);
      if (!best || d.conf > best.conf) best = { ...d, T };
    }
    if (!best || !best.text.trim()) continue;
    const step = bw / best.T;
    const vis: Array<{ text: string; x0: number; x1: number }> = [];
    let cur = '', s0 = -1, s1 = -1;
    const chars = [...best.text];
    chars.forEach((ch, i) => {
      if (ch === ' ') { if (cur) vis.push({ text: cur, x0: b.x0 + s0 * step, x1: b.x0 + (s1 + 1) * step }); cur = ''; s0 = -1; return; }
      const at = best.at[i]!;
      if (s0 < 0) s0 = at;
      s1 = at; cur += ch;
    });
    if (cur) vis.push({ text: cur, x0: b.x0 + s0 * step, x1: b.x0 + (s1 + 1) * step });
    const arabic = ARABIC.test(best.text);
    const ordered = arabic ? vis.map((w) => ({ ...w, text: ARABIC.test(w.text) ? predReverse(w.text) : w.text })).reverse() : vis;
    for (const w of ordered) words.push({ text: w.text, x0: Math.max(0, w.x0 - step / 2), y0: b.y0, x1: Math.min(W0, w.x1 + step / 2), y1: b.y1, line, pass: 0 });
    line++;
  }
  return words;
}
