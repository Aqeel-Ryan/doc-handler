// The owner's option 1 (round 4.1, after the third W3 review): "never cover a figure, never refuse the image. Where a box would cross a protected word (an amount, an id, a date), cut the box around
// that word. The figure stays visible and the image is sent." Checked on real pixels: the review's cases on a drawn page (the figure's pixels untouched, the name's other pixels painted), and every
// one of the 32 fixture images through the real local step (OCR replay, the real drawing): no protected pixel is ever painted and no image is refused.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canvasModule } from '@spot/filetext';
import type { AvoidBox, JsonTaskImage, LabeledBox, LocalImageStep, OcrWord } from '@spot/kernel';
import { ALL_RULES, buildDictionary } from '../../llm/src/index.ts';   // test only: @spot/vision does not depend on @spot/llm
import { shieldWithImages } from '../../llm/src/local-read.ts';
import { blackOutBoxes, closeLocalOcr, ocrWords, prepareImages, taskImages } from '../src/index.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
/** The generated fixtures, loaded untyped (their files are checked by their own generators, not by this package). */
const load = (rel: string): Promise<Record<string, unknown>> => import(path.join(ROOT, rel) as string) as Promise<Record<string, unknown>>;
const was = process.env.SPOT_OCR_REPLAY_DIR;
beforeAll(() => { process.env.SPOT_OCR_REPLAY_DIR = path.join(ROOT, 'fixtures/ocr-replay'); });
afterAll(async () => { if (was === undefined) delete process.env.SPOT_OCR_REPLAY_DIR; else process.env.SPOT_OCR_REPLAY_DIR = was; await closeLocalOcr(); });

type Px = { data: Uint8ClampedArray; w: number; h: number };
async function pixels(img: JsonTaskImage): Promise<Px> {
  const { loadImage, createCanvas } = canvasModule();
  const i = await loadImage(Buffer.from(img.data));
  const c = createCanvas(i.width, i.height); const x = c.getContext('2d'); x.drawImage(i, 0, 0);
  return { data: x.getImageData(0, 0, i.width, i.height).data, w: i.width, h: i.height };
}
/** The largest change of any channel inside a box (0 = untouched). */
const change = (a: Px, b: Px, r: { x0: number; y0: number; x1: number; y1: number }) => {
  let m = 0;
  for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(a.h, Math.ceil(r.y1)); y++) for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(a.w, Math.ceil(r.x1)); x++) {
    const i = (y * a.w + x) * 4;
    m = Math.max(m, Math.abs(a.data[i]! - b.data[i]!), Math.abs(a.data[i + 1]! - b.data[i + 1]!), Math.abs(a.data[i + 2]! - b.data[i + 2]!));
  }
  return m;
};

describe('cut around a protected word, on real pixels', () => {
  it('a figure printed into a name\'s box: the figure\'s pixels are untouched, the rest of the name is painted, the image is sent', async () => {
    // a drawn page: the name "Mona Farid" as green blocks, the figure "2026" as a red block overlapping the end of "Farid" by 3 px
    const { createCanvas } = canvasModule();
    const c = createCanvas(400, 80); const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 80);
    x.fillStyle = '#5aa028'; x.fillRect(50, 20, 40, 30); x.fillRect(100, 20, 50, 30);   // the name in green: black boxes and white tokens can never make green
    x.fillStyle = '#ff0000'; x.fillRect(147, 20, 40, 30);
    const img: JsonTaskImage = { mediaType: 'image/png', data: new Uint8Array(await c.encode('png')) };
    const words: OcrWord[] = [
      { text: 'Attn', x0: 0, y0: 20, x1: 40, y1: 50, line: 0, pass: 0 }, { text: 'Mona', x0: 50, y0: 20, x1: 90, y1: 50, line: 0, pass: 0 },
      { text: 'Farid', x0: 100, y0: 20, x1: 150, y1: 50, line: 0, pass: 0 }, { text: '2026', x0: 147, y0: 20, x1: 187, y1: 50, line: 0, pass: 0 },
    ];
    let drawn: LabeledBox[] = [];
    const step: LocalImageStep = { engine: 'pixels', ocr: async () => words, blackOut: async (i, boxes, avoid) => { drawn = [...boxes]; return blackOutBoxes(i, boxes, avoid); } };
    const dict = buildDictionary({ persons: [{ id: 'u1', name: 'Mona Farid', kind: 'CUSTOMER' }] });
    const r = await shieldWithImages('x', [img], dict, ALL_RULES, step);
    if (typeof r === 'string') throw new Error(r);
    expect([...r.partlyVisible]).toEqual(['CUSTOMER_PERSON_1']);
    const before = await pixels(img), after = await pixels(r.images[0]!);
    expect(change(before, after, { x0: 147, y0: 20, x1: 187, y1: 50 })).toBe(0);                 // the figure, untouched
    // the name's other pixels are painted: not one pixel of "Mona", or of "Farid" outside the figure and its 1 px border, is left as it was
    let left = 0;
    for (const [x0, x1] of [[50, 90], [100, 146]] as const) for (let y = 20; y < 50; y++) for (let xx = x0; xx < x1; xx++) { const i = (y * after.w + xx) * 4; if (after.data[i + 1]! - after.data[i]! > 40) left++; }   // still green: not painted
    expect(left).toBe(0);
    expect(drawn.some((b) => b.label === 'CUSTOMER_PERSON_1')).toBe(true);
  });

  it('every one of the 32 fixture images: no image is refused, and no protected word\'s pixels are painted', async () => {
    const sets: Array<[string, Array<{ id: string; files: string[]; mimeTypes: string[] }>, unknown]> = [
      ['image-cases', (await load('fixtures/image-cases/index.ts')).IMAGE_CASES as never, (await load('fixtures/shield/dictionary.ts')).FIXTURE_DICTIONARY],
      ['image-cases-planted', (await load('fixtures/image-cases-planted/index.ts')).PLANTED_CASES as never, (await load('fixtures/image-cases-planted/dictionary.ts')).PLANTED_DICTIONARY],
    ];
    let images = 0, checked = 0;
    for (const [dir, cases, dict] of sets) for (const c of cases) {
      const files = c.files.map((f, i) => ({ filename: path.basename(f), mime: c.mimeTypes[i] ?? '', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures', dir, f))) }));
      const imgs = taskImages((await prepareImages(files)).files);
      const seen: Array<{ img: JsonTaskImage; avoid: readonly AvoidBox[] }> = [];
      const step: LocalImageStep = { engine: 'fixtures', ocr: ocrWords, blackOut: async (i, boxes, avoid = []) => { seen.push({ img: i, avoid }); return blackOutBoxes(i, boxes, avoid); } };
      const r = await shieldWithImages('x', imgs, dict as never, ALL_RULES, step);
      expect(typeof r, c.id).not.toBe('string');
      if (typeof r === 'string') continue;
      for (const [k, img] of imgs.entries()) {
        images++;
        const call = seen.find((s) => s.img === img);
        if (!call) { expect(r.images[k]!.data, c.id).toEqual(img.data); continue; }   // nothing found: sent as it was
        const before = await pixels(img), after = await pixels(r.images[k]!);
        // a PNG is redrawn losslessly: a protected word is exactly as it was; a JPEG is re-encoded (quality 92): a protected word changes only by the encoding's noise, never painted black
        const limit = img.mediaType === 'image/png' ? 0 : 60;
        for (const p of call.avoid.filter((a) => a.protect)) { checked++; expect(change(before, after, p), `${c.id} protected word at ${Math.round(p.x0)},${Math.round(p.y0)}`).toBeLessThanOrEqual(limit); }
      }
    }
    expect(images).toBeGreaterThanOrEqual(32);
    expect(checked).toBeGreaterThan(100);
  }, 600_000);
});
