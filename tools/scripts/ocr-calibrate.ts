// Calibrates NOISY_ABOVE (the level at which the 'auto' denoise step runs) on the SYNTHETIC pages. Local only, no OCR and no model.
//   pnpm ocr:calibrate     writes docs/records/OCR-NOISE-CALIBRATION.md
// For each condition it prints the noise level of every page (the number noiseLevel() gives). The threshold is then chosen to sit between the
// highest level of a page that needs no smoothing and the lowest level of a page that is speckled enough to hurt reading (see OCR-PREPROCESS-AB.md).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { noiseLevel, NOISY_ABOVE } from '@marsa/platform';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const dir = path.join(root, 'fixtures/synthetic-v2');
const names = fs.readdirSync(path.join(dir, 'pages')).filter((f) => f.endsWith('.png')).map((f) => f.replace('.png', ''));
// A seeded generator so the numbers are the same on every run.
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73;
async function grey(b: Uint8Array) { const r = await sharp(b).grayscale().raw().toBuffer({ resolveWithObject: true }); return { d: Buffer.from(r.data), w: r.info.width, h: r.info.height }; }
const png = (d: Buffer, w: number, h: number) => sharp(d, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer().then((x) => new Uint8Array(x));
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const speckle = (sigma: number) => async (b: Uint8Array) => { const { d, w, h } = await grey(b); for (let i = 0; i < d.length; i++) d[i] = clamp(d[i]! + gauss() * sigma); return png(d, w, h); };
type Need = 'no' | 'yes' | 'harmless';
const CONDITIONS: Array<[string, Need, (b: Uint8Array, name: string) => Promise<Uint8Array>]> = [
  ['clean page', 'no', async (b) => b],
  ['scan: simulated noise (fixtures)', 'harmless', async (_b, n) => new Uint8Array(fs.readFileSync(path.join(dir, 'scans', `${n}-noisy.png`)))],
  ['scan: 3.5° skew (fixtures)', 'no', async (_b, n) => new Uint8Array(fs.readFileSync(path.join(dir, 'scans', `${n}-skew.png`)))],
  ['scan: blur (fixtures)', 'no', async (_b, n) => new Uint8Array(fs.readFileSync(path.join(dir, 'scans', `${n}-blur.png`)))],
  ['low contrast', 'no', async (b) => new Uint8Array(await sharp(b).grayscale().linear(0.3, 100).blur(1.2).png().toBuffer())],
  ['light speckle (σ 10)', 'no', speckle(10)],
  ['moderate speckle (σ 20)', 'harmless', speckle(20)],
  ['heavy speckle (σ 45)', 'yes', speckle(45)],
];
const rows: Array<{ name: string; needs: Need; min: number; max: number }> = [];
for (const [name, needs, make] of CONDITIONS) {
  const levels: number[] = [];
  for (const n of names) levels.push(await noiseLevel(await make(new Uint8Array(fs.readFileSync(path.join(dir, 'pages', `${n}.png`))), n)));
  rows.push({ name, needs, min: Math.min(...levels), max: Math.max(...levels) });
  console.log(`${name.padEnd(36)} ${Math.min(...levels).toFixed(2)} to ${Math.max(...levels).toFixed(2)}`);
}
const needNot = Math.max(...rows.filter((r) => r.needs === 'no').map((r) => r.max));
const need = Math.min(...rows.filter((r) => r.needs === 'yes').map((r) => r.min));
const md = `---
type: record
status: current
summary: "SYNTHETIC ONLY. Noise level of made-up pages by condition, and where NOISY_ABOVE sits between pages that need no smoothing and pages that do."
tags: [marsa/ocr, marsa/eval]
---
# Calibrating NOISY_ABOVE (synthetic only)

> [!warning] SYNTHETIC ONLY: made-up pages with simulated damage. The real-scan evaluation ([[docs/END-CHECKLIST]], section F) can move this number.

Written by \`pnpm ocr:calibrate\`. The noise level is the mean absolute difference between a page and its 3x3 median, in grey levels, on a 1200 px thumbnail. Pages above \`NOISY_ABOVE\` get a median smoothing before OCR ('auto').

| Condition | Smoothing | Lowest level | Highest level |
|---|---|---|---|
${rows.map((r) => `| ${r.name} | ${{ no: 'not needed', yes: 'needed', harmless: 'harmless either way' }[r.needs]} | ${r.min.toFixed(2)} | ${r.max.toFixed(2)} |`).join('\n')}

Highest level of a page that needs none: **${needNot.toFixed(2)}**. Lowest level of a page that needs it: **${need.toFixed(2)}**. Current NOISY_ABOVE: **${NOISY_ABOVE}**. ${needNot < NOISY_ABOVE && NOISY_ABOVE < need ? 'It sits between the two.' : '**It does NOT sit between the two: change it.**'}

The labels come from [[docs/records/OCR-PREPROCESS-AB]]: heavy speckle is where today's clean-up lost values (80%) and smoothing recovered them (needed). Pages with no or light damage read fully without smoothing (not needed). "Harmless either way" pages read fully both ways (smoothing was applied to every page in the first A/B run and nothing got worse), so the threshold may fall on either side of them. The threshold must lie above the highest "not needed" level and below the lowest "needed" level.
`;
fs.writeFileSync(path.join(root, 'docs/records/OCR-NOISE-CALIBRATION.md'), md);
console.log(`no-need max ${needNot.toFixed(2)}, need min ${need.toFixed(2)}, NOISY_ABOVE ${NOISY_ABOVE}`);
