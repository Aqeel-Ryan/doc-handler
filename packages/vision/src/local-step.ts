import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canvasModule } from '@spot/filetext';
import { installLocalImageStep, localImageStep, type AvoidBox, type JsonTaskImage, type LabeledBox, type LabelFit, type LocalImageStep } from '@spot/kernel';
import { OCR_ENGINE, ocrWords } from './local-ocr.ts';
import { LOCAL_OCR_ENGINE, localOcrWords } from './local-ocr-joined.ts';

/**
 * The local reading step as the gateway runs it (decision 70, round 4.1): the OCR of local-ocr.ts, and the blacking out of the boxes the gateway's name finders chose, with the item's PLACEHOLDER
 * written inside each box (the owner's option 1: "Write the placeholder inside each black box, using the same typed placeholders as for text"). Importing @spot/vision installs it (so every process
 * that reads images has it); a process with no step installed sends no image at all (the gateway refuses, fail closed).
 *
 * The token is white on black, in a plain sans font that ships with the product (Noto Sans Bold, OFL, assets/fonts: a server may have no fonts of its own), never smaller than MIN_TOKEN_PX and
 * never abbreviated. How it is fitted, in this order (each counted in `fits`):
 *   1. inside: at up to 80% of the box's height, narrowed to the box's width, as long as it stays at or above MIN_TOKEN_PX;
 *   2. widened: the box is widened sideways (right first, then left) over blank paper only, never over another word the OCR read, until the token fits at MIN_TOKEN_PX or more;
 *   3. two_lines: the token is split at an underscore near its middle (CUSTOMER_ / PERSON_1) and written on two lines, the box growing up and down over blank paper only;
 *   4. over_neighbour: the box is widened over neighbouring words that are not amounts, ids or dates (anything with a digit is never covered), counted, so the measurement shows how often.
 *   5. small: when even that leaves no room, the box is widened only as far as it can go without crossing a word with a digit or another box, and the token is written smaller than
 *      MIN_TOKEN_PX to fit (never abbreviated); below FLOOR_TOKEN_PX (6 px) a token cannot be read: the item is blacked out with NO token (fit 'no_label', counted), so the model cannot name
 *      it and the field it belongs to may stay blank.
 * The image keeps its own size and kind (a JPEG stays a JPEG at high quality, anything else becomes a PNG).
 */
export const MIN_TOKEN_PX = 11;
/** Below this a token cannot be read: the item is blacked out with no token (fit 'no_label'; the model then cannot name it, and the field it belongs to may stay blank). */
export const FLOOR_TOKEN_PX = 6;
const FONT = 'SpotToken';
const FONT_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/fonts/NotoSans-Bold.ttf');
let fontReady = false;
function ensureFont(): void {
  if (fontReady) return;
  const { GlobalFonts } = canvasModule();
  if (!GlobalFonts.registerFromPath(FONT_FILE, FONT)) throw new Error('the token font could not be loaded');
  fontReady = true;
}

interface Box { x0: number; y0: number; x1: number; y1: number }
const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Where the label goes and how, or null when even covering neighbours cannot make room (the caller then uses step 4's widest box at the minimum size on two lines). */
export function fitLabel(box: Box, label: string, avoid: readonly AvoidBox[], others: readonly Box[], size: { w: number; h: number }, measure: (text: string, px: number) => number): { box: Box; lines: string[]; px: number; fit: LabelFit } {
  const pad = 2;
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
  const at = (px: number, lines: string[]) => Math.max(...lines.map((l) => measure(l, px))) + 2 * pad;
  // 1. inside
  const px1 = Math.min(bh * 0.8, 64);
  const w1 = measure(label, px1);
  const pxFit = w1 + 2 * pad <= bw ? px1 : px1 * ((bw - 2 * pad) / w1);
  if (pxFit >= MIN_TOKEN_PX) return { box, lines: [label], px: pxFit, fit: 'inside' };
  const px = Math.max(MIN_TOKEN_PX, Math.min(px1, 18));
  const blocks = (b: Box, protectOnly: boolean) => avoid.some((a) => (!protectOnly || a.protect) && hits(a, b)) || others.some((o) => hits(o, b));
  // 2. widened over blank paper (right, then left)
  const need = at(px, [label]);
  const widen = (protectOnly: boolean): Box | null => {
    let x0 = box.x0, x1 = box.x1;
    const step = 2;
    while (x1 - x0 < need && x1 + step <= size.w && !blocks({ x0: x1, y0: box.y0, x1: x1 + step, y1: box.y1 }, protectOnly)) x1 += step;
    while (x1 - x0 < need && x0 - step >= 0 && !blocks({ x0: x0 - step, y0: box.y0, x1: x0, y1: box.y1 }, protectOnly)) x0 -= step;
    return x1 - x0 >= need ? { x0, y0: box.y0, x1, y1: box.y1 } : null;
  };
  const wide = widen(false);
  if (wide) return { box: wide, lines: [label], px: Math.max(px, Math.min(px1, px * ((wide.x1 - wide.x0 - 2 * pad) / measure(label, px)))), fit: 'widened' };
  // 3. two lines, the box growing over blank paper
  const parts = label.split('_');
  let best: string[] = [label];
  for (let k = 1; k < parts.length; k++) { const l = [`${parts.slice(0, k).join('_')}_`, parts.slice(k).join('_')]; if (Math.max(...l.map((x) => x.length)) < Math.max(...best.map((x) => x.length))) best = l; }
  if (best.length === 2) {
    const needW = at(px, best), needH = px * 2.3;
    const b2 = { x0: box.x0, y0: box.y0, x1: Math.max(box.x1, box.x0 + needW), y1: box.y1 };
    let y0 = b2.y0, y1 = b2.y1;
    while (y1 - y0 < needH && y1 + 2 <= size.h && !blocks({ ...b2, y0: y1, y1: y1 + 2 }, false)) y1 += 2;
    while (y1 - y0 < needH && y0 - 2 >= 0 && !blocks({ ...b2, y0: y0 - 2, y1: y0 }, false)) y0 -= 2;
    const grown = { ...b2, y0, y1 };
    if (y1 - y0 >= needH && b2.x1 <= size.w && !blocks({ ...grown, x0: box.x1, x1: b2.x1 }, false)) return { box: grown, lines: best, px, fit: 'two_lines' };
  }
  // 4. over neighbouring words that are not amounts, ids or dates
  const over = widen(true);
  if (over) return { box: over, lines: [label], px, fit: 'over_neighbour' };
  // 5. no room even over the neighbours (W3 review: the box never crosses an amount, id or date, nor another box): widen as far as that allows, then write the token SMALLER than MIN_TOKEN_PX to
  //    fit (never abbreviated, never left out: the owner wants the placeholder written, so the gateway can restore the name); counted 'small'
  let x0 = box.x0, x1 = box.x1;
  while (x1 + 2 <= size.w && !blocks({ x0: x1, y0: box.y0, x1: x1 + 2, y1: box.y1 }, true)) x1 += 2;
  while (x0 - 2 >= 0 && !blocks({ x0: x0 - 2, y0: box.y0, x1: x0, y1: box.y1 }, true)) x0 -= 2;
  const room = { x0, y0: box.y0, x1, y1: box.y1 };
  const small = Math.max(1, Math.min(px, (px * (x1 - x0 - 2 * pad)) / measure(label, px), (box.y1 - box.y0) * 0.8));
  if (small < FLOOR_TOKEN_PX) return { box: room, lines: [], px: 0, fit: 'no_label' };   // too small to label: blacked out, no token (W3 review 3)
  return { box: room, lines: [label], px: small, fit: 'small' };
}

export async function blackOutBoxes(image: JsonTaskImage, boxes: readonly LabeledBox[], avoid: readonly AvoidBox[] = []): Promise<JsonTaskImage & { fits: Partial<Record<LabelFit, number>> }> {
  ensureFont();
  const { loadImage, createCanvas } = canvasModule();
  const img = await loadImage(Buffer.from(image.data));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const size = { w: c.width as number, h: c.height as number };
  const measure = (t: string, px: number) => { ctx.font = `${px}px ${FONT}`; return ctx.measureText(t).width as number; };
  const fits: Partial<Record<LabelFit, number>> = {};
  const placed: Array<{ box: Box; lines: string[]; px: number }> = [];
  for (const [i, b] of boxes.entries()) {
    if (!b.label) { placed.push({ box: b, lines: [], px: 0 }); continue; }   // a word of a reading that was not kept (round 4.1, Fix B): black, no placeholder
    const others = [...placed.map((p) => p.box), ...boxes.slice(i + 1)];
    const f = fitLabel(b, b.label, avoid, others, size, measure);
    fits[f.fit] = (fits[f.fit] ?? 0) + 1;
    placed.push(f);
  }
  // the last check before drawing (W3 review): no box crosses a protected word (an amount, an id, a date); one that would is a bug: the image is not sent (fail closed)
  for (const p of placed) if (avoid.some((a) => a.protect && hits(a, p.box))) throw new Error('a black box would cover a protected word');
  // on the pixel grid: a box is rounded OUT to whole pixels, then pulled back IN off every protected word's pixels (also rounded out), so not one protected pixel is painted (the owner's option 1)
  const grid = (b: Box) => ({ x0: Math.floor(b.x0), y0: Math.floor(b.y0), x1: Math.ceil(b.x1), y1: Math.ceil(b.y1) });
  const walls = avoid.filter((a) => a.protect).map(grid);
  const rects = placed.map((p) => {
    const r = { x0: Math.max(0, Math.floor(p.box.x0)), y0: Math.max(0, Math.floor(p.box.y0)), x1: Math.min(size.w, Math.ceil(p.box.x1)), y1: Math.min(size.h, Math.ceil(p.box.y1)) };
    for (const w of walls) {
      if (!hits(r, w)) continue;
      const cx = (p.box.x0 + p.box.x1) / 2, cy = (p.box.y0 + p.box.y1) / 2;
      if (w.x0 >= cx) r.x1 = Math.min(r.x1, w.x0); else if (w.x1 <= cx) r.x0 = Math.max(r.x0, w.x1);
      else if (w.y0 >= cy) r.y1 = Math.min(r.y1, w.y0); else r.y0 = Math.max(r.y0, w.y1);
    }
    if (walls.some((w) => hits(r, w) && r.x1 > r.x0 && r.y1 > r.y0)) throw new Error('a black box would cover a protected word');
    return r;
  });
  ctx.fillStyle = '#000000';
  for (const r of rects) if (r.x1 > r.x0 && r.y1 > r.y0) ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // the tokens are drawn everywhere except on a protected word's pixels (the canvas minus every protected box, even-odd): not one protected pixel is ever painted, and elsewhere the drawing is
  // exactly as before
  ctx.save();
  if (walls.length) {
    ctx.beginPath();
    ctx.rect(0, 0, size.w, size.h);
    for (const w of walls) ctx.rect(w.x0, w.y0, w.x1 - w.x0, w.y1 - w.y0);
    ctx.clip('evenodd');
  }
  placed.forEach((p, n) => {
    const r = rects[n]!;
    if (!p.lines.length || r.x1 <= r.x0 || r.y1 <= r.y0) return;
    ctx.font = `${p.px}px ${FONT}`;
    const cx = (p.box.x0 + p.box.x1) / 2, cy = (p.box.y0 + p.box.y1) / 2, lh = p.px * 1.12;
    p.lines.forEach((l, k) => ctx.fillText(l, cx, cy + (k - (p.lines.length - 1) / 2) * lh));
  });
  ctx.restore();
  const data = image.mediaType === 'image/jpeg' ? { mediaType: 'image/jpeg' as const, data: new Uint8Array(await c.encode('jpeg', 92)) } : { mediaType: 'image/png' as const, data: new Uint8Array(await c.encode('png')) };
  return { ...data, fits };
}

export const TESSERACT_STEP: LocalImageStep = { engine: OCR_ENGINE, ocr: ocrWords, blackOut: blackOutBoxes };
/** The product's step since round 5.1: Tesseract's four passes and PP-OCRv5 read every image (local-ocr-joined.ts; chosen by measurement, docs/records/LOCAL-READER-COMPARE.md). */
export const LOCAL_STEP: LocalImageStep = { engine: LOCAL_OCR_ENGINE, ocr: localOcrWords, blackOut: blackOutBoxes };

/** Installs the product's step unless a step is already installed (a test's own stays). */
export function ensureLocalImageStep(): void {
  if (!localImageStep()) installLocalImageStep(LOCAL_STEP);
}
ensureLocalImageStep();
