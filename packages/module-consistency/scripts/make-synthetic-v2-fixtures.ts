// Writes the synthetic v2 fixtures to fixtures/synthetic-v2/: the hand-written model responses (stubs/*.json), a rendered page per
// document (pages/*.png) and noisy, skewed and blurred copies (scans/*.png). Everything is made up; no real document is used.
//   pnpm fixtures:v2
import fs from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { ALL_STUBS, layoutAndOutput, type DocStub } from '../test/v2/synthetic.ts';

const out = '../../fixtures/synthetic-v2';
for (const d of ['stubs', 'pages', 'scans']) fs.mkdirSync(`${out}/${d}`, { recursive: true });

function textLines(stub: DocStub): string[] {
  const lines = [`${stub.docType.replace(/_/g, ' ').toUpperCase()}  ${stub.name}`, ''];
  for (const [k, v] of Object.entries(stub.scalars ?? {})) lines.push(`${k.split('.').pop()!.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`);
  for (const [g, items] of Object.entries(stub.groups ?? {})) {
    lines.push('', g.toUpperCase());
    items.forEach((it, i) => lines.push(`${i + 1}  ${Object.values(it).filter(Boolean).join('  |  ')}`));
  }
  return lines;
}

/** Deterministic pseudo-random noise so the files are the same on every run. */
function noise(w: number, h: number, seed: number, amount: number): Buffer {
  const buf = Buffer.alloc(w * h * 4);
  let s = seed;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const v = (s >>> 24) < amount ? 0 : 255;
    buf[i * 4] = buf[i * 4 + 1] = buf[i * 4 + 2] = v;
    buf[i * 4 + 3] = v === 0 ? 70 : 0;
  }
  return buf;
}

for (const stub of ALL_STUBS) {
  const { output } = layoutAndOutput(stub);
  fs.writeFileSync(`${out}/stubs/${stub.name}.json`, `${JSON.stringify({ docType: stub.docType, name: stub.name, response: output }, null, 2)}\n`);
  const lines = textLines(stub);
  const w = 1240, h = Math.max(1000, 120 + lines.length * 34);
  const canvas = createCanvas(w, h);
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#111'; g.font = '24px sans-serif';
  lines.forEach((l, i) => g.fillText(l, 60, 80 + i * 34));
  const png = canvas.toBuffer('image/png');
  fs.writeFileSync(`${out}/pages/${stub.name}.png`, png);
  const base = sharp(png);
  fs.writeFileSync(`${out}/scans/${stub.name}-noisy.png`, await base.clone().composite([{ input: noise(w, h, 7, 14), raw: { width: w, height: h, channels: 4 }, blend: 'over' }]).modulate({ brightness: 0.92 }).png().toBuffer());
  fs.writeFileSync(`${out}/scans/${stub.name}-skew.png`, await base.clone().rotate(3.5, { background: '#f4f4f0' }).png().toBuffer());
  fs.writeFileSync(`${out}/scans/${stub.name}-blur.png`, await base.clone().blur(1.6).png().toBuffer());
}
console.log(`wrote ${ALL_STUBS.length} stubs, pages and 3 scan variants each to ${out}`);
