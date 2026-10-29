import fs from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { estimateSkew } from '../src/infra/image-preprocess.ts';
import { ALL_STUBS } from './v2/synthetic.ts';

const dir = 'fixtures/synthetic-v2'; // tests run from the repository root
const file = (p: string) => new Uint8Array(fs.readFileSync(`${dir}/${p}`));

describe('synthetic v2 fixtures (made-up documents; regenerate with pnpm fixtures:v2)', () => {
  it('every stub has a page and three scan variants, and the stub file matches the hand-written response', () => {
    for (const s of ALL_STUBS) {
      for (const f of [`pages/${s.name}.png`, `scans/${s.name}-noisy.png`, `scans/${s.name}-skew.png`, `scans/${s.name}-blur.png`]) expect(fs.existsSync(`${dir}/${f}`), f).toBe(true);
      const json = JSON.parse(fs.readFileSync(`${dir}/stubs/${s.name}.json`, 'utf8'));
      expect(json.docType).toBe(s.docType);
    }
  });
  it('the skewed scan is detected as tilted and the clean page is not', async () => {
    const skewed = await estimateSkew(file('scans/PL-SYN-001-skew.png'));
    const clean = await estimateSkew(file('pages/PL-SYN-001.png'));
    expect(Math.abs(skewed)).toBeGreaterThan(1.5);
    expect(Math.abs(clean)).toBeLessThan(1);
  }, 30_000);
  it('the noisy and blurred scans are real images of the same size as the page', async () => {
    const page = await sharp(file('pages/INV-SYN-001.png')).metadata();
    for (const v of ['noisy', 'blur']) {
      const m = await sharp(file(`scans/INV-SYN-001-${v}.png`)).metadata();
      expect([m.width, m.height]).toEqual([page.width, page.height]);
    }
    const a = await sharp(file('pages/INV-SYN-001.png')).raw().toBuffer(), b = await sharp(file('scans/INV-SYN-001-noisy.png')).raw().toBuffer();
    expect(Buffer.compare(a, b)).not.toBe(0);
  });
});
