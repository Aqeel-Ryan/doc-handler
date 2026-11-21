import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ImageOcr, meanConfidence } from '../src/ocr/image-ocr.ts';

/** Each page is read cleaned and as it arrived; the higher mean word confidence is kept, a tie keeps the page as it arrived, and the choice is recorded. */
const png = () => sharp({ create: { width: 400, height: 300, channels: 3, background: '#ffffff' } }).png().toBuffer().then((b) => new Uint8Array(b));
const line = (text: string, conf: number) => ({ text, bbox: [10, 10, 100, 30], conf });
/** A fake sidecar: the first call (the cleaned page) gets `cleaned`, the second (as it arrived) gets `raw`. */
const sidecar = (cleaned: number, raw: number) => {
  let n = 0; const confs = [cleaned, raw];
  return (async () => new Response(JSON.stringify({ engine: 'fake', width: 400, height: 300, rotated: 0, ms: 1, lines: [line('INVOICE NO 123 TOTAL', confs[n++ % 2]!)] }), { status: 200 })) as unknown as typeof fetch;
};
const ocr = (f: typeof fetch, dir: string, extra: Partial<ConstructorParameters<typeof ImageOcr>[0]> = {}) => new ImageOcr({ higherQuality: false, engine: 'fake', url: 'http://ocr.test/ocr', mode: 'record', cassetteDir: dir, fetch: f, ...extra });
const chose = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), 'utf8')).chose;

describe('best of the cleaned page and the page as it arrived', () => {
  it('mean word confidence counts each line by its words', () => {
    expect(meanConfidence({ lines: [line('a b c', 0.9), line('d', 0.5)] })).toBeCloseTo((0.9 * 3 + 0.5) / 4, 6);
    expect(meanConfidence({ lines: [] })).toBe(0);
  });
  it('keeps the cleaned reading when it is more confident, and records both numbers', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
    await ocr(sidecar(0.95, 0.80), dir).extract(await png(), 'image/png', { languages: ['en'] });
    expect(chose(dir)).toEqual({ path: 'cleaned', cleaned: 0.95, raw: 0.8 });
  });
  it('keeps the page as it arrived when the clean-up made it worse, and on a tie', async () => {
    for (const [c, r, want] of [[0.7, 0.9, 'raw'], [0.9, 0.9, 'raw']] as const) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
      await ocr(sidecar(c, r), dir).extract(await png(), 'image/png', { languages: ['en'] });
      expect(chose(dir).path).toBe(want);
    }
  });
  it('writes a line per page to OCR_PATH_LOG saying which won', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-')), log = path.join(dir, 'paths.jsonl');
    process.env.OCR_PATH_LOG = log;
    try { await ocr(sidecar(0.6, 0.8), dir).extract(await png(), 'image/png', { languages: ['en'] }); } finally { delete process.env.OCR_PATH_LOG; }
    expect(JSON.parse(fs.readFileSync(log, 'utf8').trim())).toMatchObject({ path: 'raw', cleaned: 0.6, raw: 0.8 });
  });
  it('with the clean-up off, or bestOf false, there is one reading and nothing is chosen', async () => {
    let calls = 0;
    const counting = (async () => { calls++; return new Response(JSON.stringify({ engine: 'fake', width: 400, height: 300, rotated: 0, ms: 1, lines: [line('X Y', 0.9)] }), { status: 200 }); }) as unknown as typeof fetch;
    const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-')), d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
    await ocr(counting, d1, { preprocess: false }).extract(await png(), 'image/png', { languages: ['en'] });
    await ocr(counting, d2, { bestOf: false }).extract(await png(), 'image/png', { languages: ['en'] });
    expect(calls).toBe(2);
    expect(chose(d1)).toBeUndefined();
    expect(chose(d2)).toBeUndefined();
  });
  it('a sidecar that drops the connection is tried again', async () => {
    let n = 0;
    const flaky = (async () => { if (++n === 1) throw new TypeError('fetch failed'); return new Response(JSON.stringify({ engine: 'fake', width: 400, height: 300, rotated: 0, ms: 1, lines: [line('X Y', 0.9)] }), { status: 200 }); }) as unknown as typeof fetch;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
    await ocr(flaky, dir, { bestOf: false }).extract(await png(), 'image/png', { languages: ['en'] });
    expect(n).toBe(2);
  });
});

/** A low-resolution image is also read enlarged 2x, and the page keeps the reading with the higher confidence (ties keep the standard one). */
describe('higher-quality input, chosen per page by confidence', () => {
  /** Confidence by the width of the image the sidecar receives: the 400 px page and its 1600 px clean-up are "std", the 800 px enlargement (and its raw twin) is "alt". */
  const byWidth = (std: number, alt: number, seen: number[] = []) => (async (_u: unknown, init: { body: Uint8Array }) => {
    const w = (await sharp(init.body).metadata()).width!; seen.push(w);
    return new Response(JSON.stringify({ engine: 'fake', width: w, height: 300, rotated: 0, ms: 1, lines: [line(w === 800 ? 'ALT READING HERE' : 'STD READING HERE', w === 800 ? alt : std)] }), { status: 200 });
  }) as unknown as typeof fetch;
  const text = async (f: typeof fetch, dir: string, image: Uint8Array, extra: Partial<ConstructorParameters<typeof ImageOcr>[0]> = {}) =>
    (await new ImageOcr({ engine: 'fake', url: 'http://ocr.test/ocr', mode: 'record', cassetteDir: dir, fetch: f, ...extra }).extract(image, 'image/png', { languages: ['en'] })).pages[0]!.blocks.map((b) => b.text).join(' ');
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));

  it('keeps the enlarged reading when it is more confident, and logs both numbers', async () => {
    const d = dir(), log = path.join(d, 'p.jsonl'); process.env.OCR_PATH_LOG = log;
    try { expect(await text(byWidth(0.7, 0.9), d, await png())).toContain('ALT READING'); } finally { delete process.env.OCR_PATH_LOG; }
    expect(fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.resolution)).toMatchObject({ resolution: 'up2x', base: 0.7, alt: 0.9, kept: 'alt' });
  });
  it('keeps the standard reading when the enlargement is no better, and on a tie', async () => {
    expect(await text(byWidth(0.9, 0.8), dir(), await png())).toContain('STD READING');
    expect(await text(byWidth(0.9, 0.9), dir(), await png())).toContain('STD READING');
  });
  it('an image that is not low resolution is read once (twice with the clean-up), never enlarged', async () => {
    const seen: number[] = [];
    const big = await sharp({ create: { width: 1500, height: 1000, channels: 3, background: '#ffffff' } }).png().toBuffer();
    await text(byWidth(0.9, 0.99, seen), dir(), new Uint8Array(big));
    expect(seen).toHaveLength(2);
    expect(Math.max(...seen)).toBeLessThan(3000);
  });
  it('higherQuality false is one standard reading; in cassette mode a page with no enlarged recording keeps its standard reading', async () => {
    const d = dir(), img = await png();
    expect(await text(byWidth(0.7, 0.9), d, img, { higherQuality: false })).toContain('STD READING');
    const before = fs.readdirSync(d).length;
    await expect(text(byWidth(0.7, 0.9), d, img, { mode: 'cassette' })).resolves.toContain('STD READING');
    expect(fs.readdirSync(d).length).toBe(before);
  });
  it('record keeps what is recorded and records only what is missing', async () => {
    const d = dir(), img = await png(), seen: number[] = [];
    await text(byWidth(0.7, 0.9, seen), d, img, { higherQuality: false });
    const n = seen.length;
    await text(byWidth(0.7, 0.9, seen), d, img);
    expect(seen.length - n).toBe(2); // only the enlarged page (cleaned and as it arrived) went to the sidecar
  });
});
