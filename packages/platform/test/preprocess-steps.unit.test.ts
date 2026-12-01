import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { flattenIllumination, noiseLevel, splitPages } from '../src/index.ts';

const page = (w: number, h: number, f: (x: number, y: number) => number) => {
  const d = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = f(x, y);
  return sharp(d, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer().then((b) => new Uint8Array(b));
};

describe('pre-processing steps', () => {
  it('noiseLevel: a speckled page measures higher than a clean one', async () => {
    const clean = await page(600, 600, (x, y) => (y % 40 < 6 && x > 50 && x < 550 ? 20 : 240));
    const noisy = await page(600, 600, (x, y) => Math.max(0, Math.min(255, (y % 40 < 6 && x > 50 && x < 550 ? 20 : 240) + (Math.random() - 0.5) * 120)));
    expect(await noiseLevel(noisy)).toBeGreaterThan(await noiseLevel(clean));
  });
  it('flattenIllumination: a shadow gradient across white paper is levelled out', async () => {
    // Ink lines on paper that gets darker to the right (a shadow). Measured on the paper between the lines.
    const shaded = await page(600, 600, (x, y) => { const paper = 255 - Math.round((x / 600) * 140); return y % 40 < 6 && x > 30 && x < 570 ? Math.round(paper * 0.1) : paper; });
    const out = await sharp(await flattenIllumination(shaded)).grayscale().raw().toBuffer();
    const before = await sharp(shaded).grayscale().raw().toBuffer();
    const at = (b: Buffer, x: number) => b[330 * 600 + x]!; // y=330 is between lines
    const gapBefore = Math.abs(at(before, 100) - at(before, 500));
    const gapAfter = Math.abs(at(out, 100) - at(out, 500));
    expect(gapBefore).toBeGreaterThan(80);
    expect(gapAfter).toBeLessThan(gapBefore / 3);
  });
  it('splitPages: a plain single page is left whole', async () => {
    const one = await page(800, 600, (x, y) => (y % 30 < 5 && x > 40 && x < 760 ? 30 : 245));
    const out = await splitPages(one);
    expect(out.length).toBe(1);
  });
});

describe('the default clean-up (flatten light, automatic denoise)', () => {
  // Large enough that clean-up does not scale it up first (scaling up smooths speckle, which is the real behaviour on a small photo).
  const textPage = (noise: number) => page(1700, 1300, (x, y) => {
    const ink = y % 36 < 6 && x > 60 && x < 1640 ? 30 : 245;
    return Math.max(0, Math.min(255, Math.round(ink + (noise ? (Math.random() + Math.random() + Math.random() - 1.5) * noise : 0))));
  });
  it('flatten runs on every page, and denoise only on a page that measures noisy as it arrives (before the light step hides the speckle)', async () => {
    const { preprocessImage, NOISY_ABOVE } = await import('../src/index.ts');
    const clean = await preprocessImage(await textPage(0));
    expect(clean.steps).toContain('flatten');
    expect(clean.steps).not.toContain('denoise');
    const speckled = await preprocessImage(await textPage(40));
    expect(speckled.steps).toContain('denoise');
    expect(await noiseLevel(await textPage(0))).toBeLessThan(NOISY_ABOVE);
    expect(await noiseLevel(await textPage(40))).toBeGreaterThan(NOISY_ABOVE);
  });
  it('can still be turned off', async () => {
    const { preprocessImage } = await import('../src/index.ts');
    const r = await preprocessImage(await textPage(40), { flatten: false, denoise: false });
    expect(r.steps).not.toContain('flatten');
    expect(r.steps).not.toContain('denoise');
  });
});
