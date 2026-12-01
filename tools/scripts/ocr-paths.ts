// Which reading won, per page: for every recorded OCR page that was read both ways (cleaned, and as it arrived), the mean word confidence of each and the one kept.
//   pnpm ocr:paths     writes docs/records/OCR-PATH-CHOICE.md from fixtures/ocr-cassettes (nothing is read again)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const dir = path.join(root, 'fixtures/ocr-cassettes');
interface Rec { chose?: { path: 'cleaned' | 'raw'; cleaned: number; raw: number }; preprocess?: { steps?: string[] } }
const rows = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => ({ key: f.slice(0, 12), rec: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Rec })).filter((r) => r.rec.chose);
const won = (p: 'cleaned' | 'raw') => rows.filter((r) => r.rec.chose!.path === p);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const md = `---
type: record
status: current
summary: "Per page: which OCR reading was kept (cleaned or as it arrived) and the mean word confidence of each. From the recorded cassettes."
tags: [marsa/ocr, marsa/eval]
---
# OCR: which reading won, per page

Written by \`pnpm ocr:paths\` from \`fixtures/ocr-cassettes\`. Every page is read twice by the local OCR: cleaned (smooth if noisy, flatten light, straighten) and as it arrived. The reading with the higher mean word confidence is kept; a tie keeps the page as it arrived. Confidence is the engine's own, not a measure of correctness: [[docs/records/OCR-PREPROCESS-AB]] measures correctness on synthetic pages.

${rows.length} pages recorded this way: **cleaned won ${won('cleaned').length}**, **as-it-arrived won ${won('raw').length}**. Mean confidence of the kept reading ${mean(rows.map((r) => Math.max(r.rec.chose!.cleaned, r.rec.chose!.raw))).toFixed(3)}; had the cleaned reading always been kept, ${mean(rows.map((r) => r.rec.chose!.cleaned)).toFixed(3)}.

| Page (recording) | Cleaned | As it arrived | Kept | Clean-up steps |
|---|---|---|---|---|
${rows.map((r) => `| ${r.key} | ${r.rec.chose!.cleaned.toFixed(3)} | ${r.rec.chose!.raw.toFixed(3)} | ${r.rec.chose!.path === 'raw' ? 'as it arrived' : 'cleaned'} | ${(r.rec.preprocess?.steps ?? []).filter((s) => !['exif-orient', 'grayscale', 'normalise'].includes(s)).join(', ') || '-'} |`).join('\n')}
`;
fs.writeFileSync(path.join(root, 'docs/records/OCR-PATH-CHOICE.md'), md);
console.log(`${rows.length} pages: cleaned ${won('cleaned').length}, raw ${won('raw').length}`);
