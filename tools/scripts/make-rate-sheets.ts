// Builds the 15 SYNTHETIC partner rate sheets (round 5.1) as TEXT PDFs, from the blind-set writer's draft (fixtures/rate-sheets/source/rate-sheets-15.json, written from
// docs/records/blind-brief/rate-sheets-15.md), into fixtures/rate-sheets/<id>.pdf:
//   pnpm exec tsx tools/scripts/make-rate-sheets.ts                          (the first 15: fixtures/rate-sheets)
//   RATE_SHEETS_SET=rate-sheets-b pnpm exec tsx tools/scripts/make-rate-sheets.ts   (the unseen second set)
// Chrome prints each sheet's pages (one HTML page a sheet of A4, portrait or landscape) with its own PDF printer, so the text stays a real text layer (no image of the page). No network: every
// request the page makes is refused, no script runs. No model is called, no .env is read. Needs Chrome (PDF_CHROME_PATH or the usual places).
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, chromium } from './make-image-cases.ts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
/** The set of sheets: `fixtures/rate-sheets` (the first 15) or another folder under fixtures/ named by RATE_SHEETS_SET (the unseen second set: RATE_SHEETS_SET=rate-sheets-b). Its draft is the one .json file in its source/ folder. */
export const RATE_SHEETS_DIR = path.join(ROOT, 'fixtures', process.env.RATE_SHEETS_SET || 'rate-sheets');
const srcDir = path.join(RATE_SHEETS_DIR, 'source');
export const RATE_SHEETS_SOURCE = path.join(srcDir, fs.existsSync(srcDir) ? fs.readdirSync(srcDir).find((f) => f.endsWith('.json')) ?? 'rate-sheets-15.json' : 'rate-sheets-15.json');

export interface SheetFigure { value: string; page: number; table: string; row: string[]; column: string[]; kind: 'money' | 'days' | 'date' | 'weight' | 'count' | 'other'; currency: string | null; marker: string | null; where: 'cell' | 'note'; context?: string }
export interface Sheet { id: string; title: string; orientation: 'portrait' | 'landscape'; pages: string[]; covers: string[]; figures: SheetFigure[]; notes: string }

/** The printable document of a sheet: each page one A4 sheet (CSS px at 96 dpi: 794 x 1123, or turned), cut after it. */
export function documentOf(s: Sheet): string {
  const [w, h] = s.orientation === 'landscape' ? [1123, 794] : [794, 1123];
  const css = `@page{size:A4 ${s.orientation};margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}.sheet{width:${w}px;height:${h}px;overflow:hidden;position:relative;page-break-after:always;break-after:page}.sheet:last-child{page-break-after:auto;break-after:auto}`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${s.pages.map((p) => `<div class="sheet">${p}</div>`).join('')}</body></html>`;
}

async function main(): Promise<void> {
  if (!CHROME) throw new Error('No Chrome found: set PDF_CHROME_PATH.');
  const sheets = JSON.parse(fs.readFileSync(RATE_SHEETS_SOURCE, 'utf8')) as Sheet[];
  const browser = await chromium.launch({ headless: true, executablePath: CHROME, chromiumSandbox: false });
  try {
    for (const s of sheets) {
      if (/<script|<img|<link|<iframe|url\(\s*['"]?https?:/i.test(s.pages.join(''))) throw new Error(`${s.id}: the page holds a script, an image, a link or a remote URL`);
      const ctx = await browser.newContext({ javaScriptEnabled: false });
      const pg = await ctx.newPage();
      await pg.route('**/*', (r: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => (r.request().url().startsWith('data:') ? r.continue() : r.abort()));
      await pg.setContent(documentOf(s), { waitUntil: 'load' });
      const pdf = await pg.pdf({ format: 'A4', landscape: s.orientation === 'landscape', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' }, preferCSSPageSize: true });
      await ctx.close();
      fs.writeFileSync(path.join(RATE_SHEETS_DIR, `${s.id}.pdf`), pdf);
      console.log(`${s.id}: ${s.pages.length} page(s), ${s.figures.length} figures`);
    }
  } finally { await browser.close(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) main().catch((e) => { console.error(e); process.exit(1); });
