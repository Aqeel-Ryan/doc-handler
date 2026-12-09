// A CANDIDATE local reader for the comparison (round 5.1): PaddleOCR PP-OCRv5 (Apache-2.0, https://github.com/PaddlePaddle/PaddleOCR), the official ONNX exports
// (https://huggingface.co/PaddlePaddle: PP-OCRv5_mobile_det_onnx, PP-OCRv5_server_det_onnx, en_PP-OCRv5_mobile_rec_onnx, arabic_PP-OCRv5_mobile_rec_onnx), run by ONNX Runtime for Node
// (onnxruntime-node, MIT) in this process. Nothing is fetched: the model files are read from PPOCR_DIR (a local folder, one sub-folder per model, each holding inference.onnx and inference.yml).
// The pipeline is PaddleOCR's own: DB text detection (thresh 0.3, box_thresh 0.6, unclip 1.5) on the page, then CTC recognition of each detected line at height 48; word boxes are taken from
// the recognizer's time steps (as RapidOCR's return_word_box). With two recognizers (English and Arabic) each line is read by both and the more confident reading is kept; an Arabic reading
// is put in logical order with PaddleOCR's own pred_reverse.
// Measurement code: it is not the product's reader unless the comparison keeps it (then it moves to packages/vision behind LocalImageStep).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { canvasModule } from '../../../packages/filetext/src/index.ts';
import type { JsonTaskImage, OcrWord } from '../../../packages/kernel/src/index.ts';
import type { CompareReader } from './index.ts';

type Ort = { InferenceSession: { create(p: string, o?: object): Promise<Session> }; Tensor: new (t: string, d: Float32Array, dims: number[]) => unknown };
type Session = { inputNames: string[]; outputNames: string[]; run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array; dims: number[] }>> };
let ortMod: Ort | null = null;
function ort(): Ort {
  // resolved from packages/vision, where the product would install it
  ortMod ??= createRequire(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../packages/vision/package.json'))('onnxruntime-node') as Ort;
  return ortMod;
}
const canvas = () => canvasModule();

/** The character list of a recognizer, from its inference.yml (PostProcess.character_dict: one YAML list item a line). */
export function dictOf(yml: string): string[] {
  const at = yml.indexOf('character_dict:');
  if (at < 0) throw new Error('no character_dict');
  const out: string[] = [];
  for (const l of yml.slice(at).split('\n').slice(1)) {
    if (!l.startsWith('  - ') && l !== '  -') { if (l.trim() === '') continue; break; }
    let v = l.slice(4);
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) v = v.slice(1, -1).replace(/''/g, "'");
    else if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = JSON.parse(v) as string;
    out.push(v);
  }
  return out;
}

/** PaddleOCR's pred_reverse (arabic): the visual order of an Arabic reading put back in logical order; runs of Latin letters, digits and " :*./%+-" stay as they are. */
export function predReverse(s: string): string {
  const parts: string[] = [];
  let cur = '';
  for (const c of s) { if (!/[a-zA-Z0-9 :*./%+-]/.test(c)) { if (cur) parts.push(cur); parts.push(c); cur = ''; } else cur += c; }
  if (cur) parts.push(cur);
  return parts.reverse().join('');
}
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

interface Rec { session: Session; chars: string[] }
interface Model { det: Session; recs: Rec[] }

export interface PpocrOptions { id: string; label: string; det: string; recs: string[]; /** longest side the page is detected at (PaddleOCR v5's own default reads the page about as it is, up to 4000) */ detLong: number; /** read a page whose longer side is below detLong at detLong (an upscale), not only shrink a larger one */ upscale?: boolean }

/** Connected parts of the probability map above `thresh`, as boxes with their mean probability (DB post-processing with axis-aligned boxes). */
export function dbBoxes(prob: Float32Array, W: number, H: number, thresh = 0.3, boxThresh = 0.6, unclip = 1.5): Array<{ x0: number; y0: number; x1: number; y1: number; score: number }> {
  const seen = new Uint8Array(W * H);
  const out: Array<{ x0: number; y0: number; x1: number; y1: number; score: number }> = [];
  const stack: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (seen[i] || prob[i]! <= thresh) continue;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, sum = 0, n = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!; const x = k % W, y = (k - x) / W;
      sum += prob[k]!; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (!seen[j] && prob[j]! > thresh) { seen[j] = 1; stack.push(j); }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (Math.min(w, h) < 3 || sum / n < boxThresh) continue;
    const d = (w * h * unclip) / (2 * (w + h));   // the polygon offset of DB's unclip for a rectangle
    out.push({ x0: Math.max(0, x0 - d), y0: Math.max(0, y0 - d), x1: Math.min(W, x1 + 1 + d), y1: Math.min(H, y1 + 1 + d), score: sum / n });
  }
  return out;
}

/** Greedy CTC decoding with, for each kept character, the time step it was read at. Index 0 is the blank; a space is appended to the list when the model has one class more. */
export function ctc(probs: Float32Array, T: number, C: number, chars: readonly string[]): { text: string; at: number[]; conf: number } {
  const list = C === chars.length + 2 ? [...chars, ' '] : [...chars];
  let text = '', prev = -1, confSum = 0, n = 0;
  const at: number[] = [];
  for (let t = 0; t < T; t++) {
    let best = 0, bp = -1;
    for (let c = 0; c < C; c++) { const p = probs[t * C + c]!; if (p > bp) { bp = p; best = c; } }
    if (best !== 0 && best !== prev) { const ch = list[best - 1] ?? ''; text += ch; at.push(t); confSum += bp; n++; }
    prev = best;
  }
  return { text, at, conf: n ? confSum / n : 0 };
}

export function ppocrReader(o: PpocrOptions): CompareReader {
  let model: Promise<Model> | null = null;
  const dir = () => process.env.PPOCR_DIR?.trim() ?? '';
  const load = (): Promise<Model> => (model ??= (async () => {
    const { InferenceSession } = ort();
    const opts = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' };
    const det = await InferenceSession.create(path.join(dir(), o.det, 'inference.onnx'), opts);
    const recs = await Promise.all(o.recs.map(async (r) => ({ session: await InferenceSession.create(path.join(dir(), r, 'inference.onnx'), opts), chars: dictOf(fs.readFileSync(path.join(dir(), r, 'inference.yml'), 'utf8')) })));
    return { det, recs };
  })());
  return {
    id: o.id, label: o.label,
    async available() {
      try { ort(); } catch { return 'needs onnxruntime-node (not installed)'; }
      if (!dir()) return 'needs PPOCR_DIR (the folder of the downloaded model files)';
      for (const m of [o.det, ...o.recs]) if (!fs.existsSync(path.join(dir(), m, 'inference.onnx'))) return `model ${m} not in PPOCR_DIR`;
      return null;
    },
    async read(image: JsonTaskImage): Promise<OcrWord[]> {
      const m = await load();
      const { Tensor } = ort();
      const { loadImage, createCanvas } = canvas();
      const img = await loadImage(Buffer.from(image.data));
      const W0 = img.width as number, H0 = img.height as number;
      // detection: the page scaled so its longer side is at most detLong, each side a multiple of 32
      const k = o.upscale ? o.detLong / Math.max(W0, H0) : Math.min(1, o.detLong / Math.max(W0, H0));
      const W = Math.max(32, Math.round((W0 * k) / 32) * 32), H = Math.max(32, Math.round((H0 * k) / 32) * 32);
      const c = createCanvas(W, H); const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H);
      const px = x.getImageData(0, 0, W, H).data as Uint8ClampedArray;
      const mean = [0.406, 0.456, 0.485], std = [0.225, 0.224, 0.229];   // BGR order (PaddleOCR reads BGR)
      const det = new Float32Array(3 * W * H);
      for (let i = 0; i < W * H; i++) for (let ch = 0; ch < 3; ch++) det[ch * W * H + i] = (px[i * 4 + (2 - ch)]! / 255 - mean[ch]!) / std[ch]!;
      const dout = await m.det.run({ [m.det.inputNames[0]!]: new Tensor('float32', det, [1, 3, H, W]) });
      const prob = dout[m.det.outputNames[0]!]!;
      const sx = W0 / W, sy = H0 / H;
      const boxes = dbBoxes(prob.data, W, H).map((b) => ({ x0: b.x0 * sx, y0: b.y0 * sy, x1: b.x1 * sx, y1: b.y1 * sy }))
        .filter((b) => b.x1 - b.x0 >= 4 && b.y1 - b.y0 >= 4)
        .sort((a, b) => (Math.abs(a.y0 - b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) / 2 ? a.y0 - b.y0 : a.x0 - b.x0));
      // recognition: each line at height 48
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
        let best: { text: string; at: number[]; conf: number; T: number; arabic: boolean } | null = null;
        for (const r of m.recs) {
          const out = (await r.session.run({ [r.session.inputNames[0]!]: new Tensor('float32', t, [1, 3, 48, RW]) }))[r.session.outputNames[0]!]!;
          const [, T, C] = out.dims as [number, number, number];
          const d = ctc(out.data, T, C, r.chars);
          if (!best || d.conf > best.conf) best = { ...d, T, arabic: ARABIC.test(d.text) };
        }
        if (!best || !best.text.trim()) continue;
        // words in visual order, each with the x span of its time steps (one step = RW / T pixels of the 48-high line, mapped back to the page)
        const step = bw / best.T;
        const vis: Array<{ text: string; x0: number; x1: number }> = [];
        let cur = '', s0 = -1, s1 = -1;
        [...best.text].forEach((ch, i) => {
          if (ch === ' ') { if (cur) vis.push({ text: cur, x0: b.x0 + s0 * step, x1: b.x0 + (s1 + 1) * step }); cur = ''; s0 = -1; return; }
          if (s0 < 0) s0 = best!.at[i]!;
          s1 = best!.at[i]!; cur += ch;
        });
        if (cur) vis.push({ text: cur, x0: b.x0 + s0 * step, x1: b.x0 + (s1 + 1) * step });
        // an Arabic line: each word in logical order, and the words right to left (reading order)
        const ordered = best.arabic ? vis.map((w) => ({ ...w, text: ARABIC.test(w.text) ? predReverse(w.text) : w.text })).reverse() : vis;
        for (const w of ordered) words.push({ text: w.text, x0: Math.max(0, w.x0 - step / 2), y0: b.y0, x1: Math.min(W0, w.x1 + step / 2), y1: b.y1, line, pass: 0 });
        line++;
      }
      return words;
    },
  };
}
