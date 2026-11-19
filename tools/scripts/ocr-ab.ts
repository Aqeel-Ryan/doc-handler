// Measures what image clean-up is worth, before and after, on the SYNTHETIC scans. Uses only the local OCR sidecar (no model), so it costs nothing.
//   pnpm ocr:ab           writes docs/records/OCR-PREPROCESS-AB.md
// Two sets, each read three ways: (none) the picture as it arrived, (current) today's clean-up, (enhanced) + light flattening and automatic denoising.
//   1. the made-up pages of fixtures/synthetic-v2 in four conditions: clean, noisy, tilted 3.5 degrees, blurred
//   2. the scanned synthetic shipment (test-corpus-synthetic/shipments/MRS-4476_Hajar_scanned): is each fact of the shipment found in what was read?
// Score = share of the printed values found in the OCR text (same rule as the real-scan report: exact, or near after forgiving O/0 and I/1 slips).
import fs from 'node:fs';
import path from 'node:path';
import { ImageOcr, rasterisePdf } from '@marsa/platform';
import type { PreprocessOptions } from '@marsa/platform';
import { realScans } from '@marsa/module-consistency';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const url = process.env.OCR_URL ?? 'http://localhost:8702/ocr?model=server';
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) { console.error('The OCR service must be on this machine.'); process.exit(1); }
const VARIANTS: Array<{ id: string; label: string; preprocess: PreprocessOptions | false }> = [
  { id: 'none', label: 'as it arrived', preprocess: false },
  { id: 'current', label: "today's clean-up", preprocess: {} },
  { id: 'enhanced', label: '+ flatten light, auto-denoise', preprocess: { flatten: true, denoise: 'auto' } },
];
const ocrFor = (preprocess: PreprocessOptions | false) => new ImageOcr({ engine: 'paddle-server', url, mode: 'live', cassetteDir: path.join(root, 'fixtures/ocr-cassettes'), preprocess });
const text = async (o: ImageOcr, bytes: Uint8Array, mime: string) => realScans.layoutText(await o.extract(bytes, mime, { languages: ['en'] }));
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

// 1. synthetic-v2 pages in four conditions
const dir = path.join(root, 'fixtures/synthetic-v2');
const stubs = fs.readdirSync(path.join(dir, 'stubs')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, 'stubs', f), 'utf8')) as { name: string; response: Record<string, { value?: unknown }> });
const CONDITIONS = [['clean', (n: string) => `pages/${n}.png`], ['noisy', (n: string) => `scans/${n}-noisy.png`], ['tilted', (n: string) => `scans/${n}-skew.png`], ['blurred', (n: string) => `scans/${n}-blur.png`]] as const;
const grid: Record<string, Record<string, { found: number; total: number }>> = {};
for (const v of VARIANTS) {
  const o = ocrFor(v.preprocess);
  grid[v.id] = {};
  for (const [cond, file] of CONDITIONS) {
    let found = 0, total = 0;
    for (const s of stubs) {
      const values = Object.values(s.response).map((x) => x?.value).filter((x): x is string => typeof x === 'string' && x.trim().length >= 3);
      const t = await text(o, new Uint8Array(fs.readFileSync(path.join(dir, file(s.name)))), 'image/png');
      for (const val of values) { total++; if (realScans.valueRead(val, t) !== 'missing') found++; }
    }
    grid[v.id]![cond] = { found, total };
    console.log(`${v.id.padEnd(9)} ${cond.padEnd(8)} ${found}/${total}`);
  }
}

// 2. the scanned synthetic shipment
const truth = (JSON.parse(fs.readFileSync(path.join(root, 'test-corpus-synthetic/ground-truth.json'), 'utf8')) as Array<Record<string, unknown>>).find((t) => t.job_no === 'MRS-4476')!;
const shipDir = path.join(root, 'test-corpus-synthetic/shipments/MRS-4476_Hajar_scanned');
const wanted = ['shipper_name', 'consignee_name', 'goods_description', 'hs_code', 'package_count', 'gross_weight_kg', 'net_weight_kg', 'volume_cbm', 'incoterm', 'currency', 'booking_no', 'vessel', 'voyage'].filter((k) => truth[k] != null).map((k) => [k, String(truth[k])] as const);
const containers = (truth.container_numbers as string[]).map((c) => ['container', c] as const);
const shipment: Record<string, { found: number; total: number; pages: number }> = {};
for (const v of VARIANTS) {
  const o = ocrFor(v.preprocess);
  let all = '', pages = 0;
  for (const f of fs.readdirSync(shipDir).filter((n) => n.endsWith('.pdf')).sort()) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(shipDir, f)));
    for (const p of await rasterisePdf(bytes)) { all += `\n${await text(o, p.png, 'image/png')}`; pages++; }
  }
  const items = [...wanted, ...containers];
  const found = items.filter(([, val]) => realScans.valueRead(val, all) !== 'missing').length;
  shipment[v.id] = { found, total: items.length, pages };
  console.log(`${v.id.padEnd(9)} shipment ${found}/${items.length} (${pages} pages)`);
}

const head = `---\ntype: record\nstatus: current\nsummary: "SYNTHETIC ONLY. What image clean-up before OCR is worth: before and after on made-up scans, local OCR only."\ntags: [marsa/ocr, marsa/eval]\n---\n# OCR pre-processing: before and after (synthetic only)\n\n> [!warning] SYNTHETIC ONLY: made-up pages and one made-up scanned shipment, read by the local OCR with no model. This does not say how real phone photos behave; run \`pnpm real:eval\` on real scans for that ([[docs/END-CHECKLIST]], section F).\n\nWritten by \`pnpm ocr:ab\`. Score = share of the printed values found in what the OCR read.\n`;
const t1 = `\n## The made-up pages, four conditions\n\n| Clean-up | ${CONDITIONS.map((c) => c[0]).join(' | ')} |\n|---|${CONDITIONS.map(() => '---').join('|')}|\n${VARIANTS.map((v) => `| ${v.label} | ${CONDITIONS.map(([c]) => `${pct(grid[v.id]![c]!.found, grid[v.id]![c]!.total)} (${grid[v.id]![c]!.found}/${grid[v.id]![c]!.total})`).join(' | ')} |`).join('\n')}\n`;
const t2 = `\n## The scanned synthetic shipment (MRS-4476, ${shipment.none!.pages} pages)\n\n| Clean-up | Facts found |\n|---|---|\n${VARIANTS.map((v) => `| ${v.label} | ${pct(shipment[v.id]!.found, shipment[v.id]!.total)} (${shipment[v.id]!.found}/${shipment[v.id]!.total}) |`).join('\n')}\n`;
fs.writeFileSync(path.join(root, 'docs/records/OCR-PREPROCESS-AB.md'), head + t1 + t2);
console.log('wrote docs/records/OCR-PREPROCESS-AB.md');
