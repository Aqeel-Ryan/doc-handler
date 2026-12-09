// RATE SHEETS AS TEXT (round 5.1, decision 70: a text PDF goes to the model as text, never as an image). Reads each of the 15 synthetic rate sheets (fixtures/rate-sheets/<id>.pdf, made by
// make-rate-sheets.ts from the blind-set writer's draft) and checks, WITHOUT a model call, whether every figure LANDS in its row and column of the text:
//   pnpm exec tsx tools/scripts/rate-sheet-check.ts
// Two layouts:
//   plain  : the text as the product sends it today (packages/filetext: extractText / pdfPageTexts: each printed line, its pieces joined by three spaces);
//   tables : the same pieces with each table line's figures tied to their headers and its row names filled in (packages/filetext/src/pdf-tables.ts, round 5.1, not yet what the product sends).
// LANDS, per figure (the truth: the writer's value, page, row names and column headers):
//   a figure in a table cell is RIGHT when, on a line of its page holding the figure as a cell (a footnote mark, a currency word or sign beside it allowed; a cell with two numbers "165 / 245"
//     counts for each), (row) every one of its row names is on that same line, and (column)
//       plain : its place counted from the right end of the line equals the place, counted from the right end, of its column's own header on the nearest line above that holds that header
//               (a reader of the text has nothing else to tell the column by);
//       tables: the header written with it holds every one of its column headers;
//     WRONG when the figure is there but no such line has both; BLANK when the figure is not on its page as a cell;
//   a figure in a note is RIGHT when it is on a line with the words printed before it (its context), WRONG when only elsewhere, BLANK when not there.
// A money figure read WRONG is a hard stop (the owner's order): the report says so first, and the exit code is 3.
import fs from 'node:fs';
import path from 'node:path';
import { extractText, pdfPageTexts } from '../../packages/filetext/src/index.ts';
import { pdfTableTexts } from '../../packages/filetext/src/pdf-tables.ts';
import { RATE_SHEETS_DIR, RATE_SHEETS_SOURCE, type Sheet, type SheetFigure } from './make-rate-sheets.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
type Verdict = 'right' | 'wrong' | 'blank';
type Layout = 'plain' | 'tables';
const MARK = /[*¹²³⁴⁵⁶⁷⁸⁹⁰†‡]+$|\s*\([a-z]\)$/;
const CUR = /^(?:USD|EUR|AED|QAR|SAR|CNY|GBP|OMR|KWD|BHD|INR)\s*|\s*(?:USD|EUR|AED|QAR|SAR|CNY|GBP|OMR|KWD|BHD|INR)$|^[$€£¥]\s*|\s*[$€£¥]$/g;
const low = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** The figures a cell holds: the cell itself (marks and currency off) and, for a cell with two numbers, each. */
export function cellValues(cell: string): string[] {
  const c = cell.trim().replace(MARK, '').replace(CUR, '').replace(MARK, '').replace(/\s*(?:kgs?|cbm|days?|hrs?|hours)$/i, '').trim();
  const out = [c];
  if (/\s\/\s/.test(c)) out.push(...c.split(/\s*\/\s*/));
  if (/^\d+x\b/i.test(c)) out.push(c.replace(/x\b.*$/i, ''));
  if (/^[\d.,]+\s*[-–]\s*[\d.,]+$/.test(c) && !/^\d{4}-\d{2}-\d{2}$/.test(c)) out.push(...c.split(/\s*[-–]\s*/));
  return out.map((v) => v.replace(MARK, '').trim());
}
interface Cell { text: string; header: string | null; value: string }
function cellsOf(line: string, layout: Layout): Cell[] {
  if (layout === 'plain') return line.split(/ {3,}/).map((t) => ({ text: t, header: null, value: t }));
  return line.split(' | ').flatMap((x) => x.split(/ {3,}/)).map((t) => { const k = t.lastIndexOf(': '); return k > 0 ? { text: t, header: t.slice(0, k), value: t.slice(k + 2) } : { text: t, header: null, value: t }; });
}
const has = (hay: string, needle: string) => low(hay).includes(low(needle));

export function judge(f: SheetFigure, pages: readonly string[], layout: Layout): { v: Verdict; why: string } {
  const lines = (pages[f.page - 1] ?? '').split('\n');
  if (f.where === 'note' || (!f.row.length && !f.column.length)) {
    const at = lines.filter((l) => l.includes(f.value));
    if (!at.length) return { v: 'blank', why: 'not on its page' };
    const ctx = (f.context ?? '').split(/\s+/).filter(Boolean).slice(-3).join(' ');
    return !ctx || at.some((l) => has(l, ctx)) ? { v: 'right', why: '' } : { v: 'wrong', why: `not next to "${ctx}"` };
  }
  const hits: Array<{ li: number; ci: number; cells: Cell[] }> = [];
  if (!f.row.length) {
    // a figure that is itself a header (a weight break over a rate column): right when it is a cell on a line at or below a line holding its group header
    let seenGroup = !f.column.length;
    for (const l of lines) { if (f.column.some((c) => has(l, c))) seenGroup = true; if (cellsOf(l, layout).some((c) => cellValues(c.value).includes(f.value))) return seenGroup ? { v: 'right', why: '' } : { v: 'wrong', why: 'its header is not above it' }; }
    return { v: 'blank', why: 'not a cell on its page' };
  }
  lines.forEach((l, li) => { const cs = cellsOf(l, layout); cs.forEach((c, ci) => { if (cellValues(c.value).includes(f.value)) hits.push({ li, ci, cells: cs }); }); });
  if (!hits.length) return { v: 'blank', why: 'not a cell on its page' };
  const rowOk = (h: (typeof hits)[number]) => f.row.every((r) => has(lines[h.li]!, r));
  const colOk = (h: (typeof hits)[number]): boolean => {
    if (!f.column.length) return true;
    if (layout === 'tables') return h.cells[h.ci]!.header !== null && f.column.every((c) => has(h.cells[h.ci]!.header!, c));
    const leaf = low(f.column.at(-1)!);
    // the nearest line above (this page, then the earlier pages, bottom up) holding the leaf header as a cell
    const above = [...lines.slice(0, h.li).reverse(), ...pages.slice(0, f.page - 1).reverse().flatMap((p) => p.split('\n').reverse())];
    for (const l of above) {
      const cs = cellsOf(l, 'plain').map((c) => low(c.text));
      const k = cs.lastIndexOf(leaf);
      if (k >= 0) return cs.length - 1 - k === h.cells.length - 1 - h.ci;
    }
    return false;
  };
  const best = hits.find((h) => rowOk(h) && colOk(h)) ?? hits.find(rowOk) ?? hits.find(colOk) ?? hits[0]!;
  if (rowOk(best) && colOk(best)) return { v: 'right', why: '' };
  return { v: 'wrong', why: `${rowOk(best) ? '' : 'row names not on its line'}${!rowOk(best) && !colOk(best) ? '; ' : ''}${colOk(best) ? '' : 'column not told by its place'}: "${lines[best.li]!.slice(0, 140)}"` };
}

async function main(): Promise<void> {
  const sheets = JSON.parse(fs.readFileSync(RATE_SHEETS_SOURCE, 'utf8')) as Sheet[];
  const rows: Array<{ sheet: Sheet; f: SheetFigure; plain: { v: Verdict; why: string }; tables: { v: Verdict; why: string } }> = [];
  const sample: string[] = [];
  for (const s of sheets) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(RATE_SHEETS_DIR, `${s.id}.pdf`)));
    const per = await pdfPageTexts(bytes, 200);
    const plain = per.perPage.map((p) => p.text);
    // the plain pages ARE what the product sends: the same lines as extractText's text
    const sent = await extractText({ filename: `${s.id}.pdf`, mime: 'application/pdf', bytes });
    if (!sent.textLayer || sent.scanned || sent.text !== plain.join('\n')) throw new Error(`${s.id}: the page texts differ from what extractText gives (text layer ${sent.textLayer}, scanned ${sent.scanned})`);
    if (per.pages !== s.pages.length) throw new Error(`${s.id}: ${per.pages} pages printed, the draft has ${s.pages.length}`);
    const tables = await pdfTableTexts(bytes, 200);
    if (s.id === 'rs01') sample.push('```', plain[0]!.split('\n').slice(10, 16).join('\n'), '```', '', '```', tables[0]!.split('\n').slice(10, 16).join('\n'), '```');
    for (const f of s.figures) rows.push({ sheet: s, f, plain: judge(f, plain, 'plain'), tables: judge(f, tables, 'tables') });
  }
  const count = (rs: typeof rows, l: Layout) => ({ right: rs.filter((r) => r[l].v === 'right').length, wrong: rs.filter((r) => r[l].v === 'wrong').length, blank: rs.filter((r) => r[l].v === 'blank').length });
  const cell = (rs: typeof rows, l: Layout) => { const c = count(rs, l); return `${c.right} / ${c.wrong} / ${c.blank}`; };
  const moneyWrong = (l: Layout) => rows.filter((r) => r.f.kind === 'money' && r[l].v === 'wrong');
  const FEATURES = ['multi-lane', 'merged-cells', 'equipment-columns', 'surcharge-rows', 'validity-columns', 'multi-currency', 'two-page-table', 'rotated-header', 'footnotes'];
  const KINDS = ['money', 'days', 'date', 'weight', 'count', 'other'];
  const P = count(rows, 'plain'), T = count(rows, 'tables');
  const md = [
    '# Rate sheets as text: does every figure land in its row and column? (round 5.1)', '',
    `Generated by \`tools/scripts/rate-sheet-check.ts\`. ${sheets.length} synthetic partner rate sheets (written by the blind-set writer from \`docs/records/blind-brief/rate-sheets-15.md\`, printed to text PDFs by \`tools/scripts/make-rate-sheets.ts\`), ${rows.length} figures. No model call: the check reads the text only.`, '',
    '- **plain**: the text the product sends today (`extractText`: each printed line, pieces joined by three spaces; checked equal to `pdfPageTexts` page by page).',
    '- **tables**: the same text with each table line rebuilt from where its pieces are printed (`packages/filetext/src/pdf-tables.ts`): the row names on every line (a merged cell given to each of its rows), each figure written with its column headers. Not yet sent to the model.', '',
    '## The owner\'s rule: a wrong money figure is a hard stop', '',
    `- plain (what the product sends today): **${moneyWrong('plain').length} money figures do not land** in their row and column${moneyWrong('plain').length ? ': **STOP, reported to the owner**' : ''}.`,
    `- tables (the rebuilt text): **${moneyWrong('tables').length}**${moneyWrong('tables').length ? ': **STOP**' : ''}.`, '',
    'Right / wrong / blank. Right: on a line with all its row names and its column told (plain: by its place counted from the line\'s right end, against its header\'s place; tables: by the header written with it). Wrong: there, but its row or column cannot be told from the text. Blank: not on its page as a cell.', '',
    '| layout | right | wrong | blank |', '|---|---|---|---|', `| plain | ${P.right} | ${P.wrong} | ${P.blank} |`, `| tables | ${T.right} | ${T.wrong} | ${T.blank} |`, '',
    '## By sheet (right / wrong / blank)', '', '| sheet | figures | covers | plain | tables |', '|---|---|---|---|---|',
    ...sheets.map((s) => { const rs = rows.filter((r) => r.sheet === s); return `| ${s.id} | ${rs.length} | ${s.covers.join(', ')} | ${cell(rs, 'plain')} | ${cell(rs, 'tables')} |`; }), '',
    '## By feature (the sheets that have it; right / wrong / blank)', '', '| feature | sheets | figures | plain | tables |', '|---|---|---|---|---|',
    ...FEATURES.map((ft) => { const rs = rows.filter((r) => r.sheet.covers.includes(ft)); return `| ${ft} | ${new Set(rs.map((r) => r.sheet.id)).size} | ${rs.length} | ${cell(rs, 'plain')} | ${cell(rs, 'tables')} |`; }), '',
    '## By kind of figure (right / wrong / blank)', '', '| kind | figures | plain | tables |', '|---|---|---|---|',
    ...KINDS.map((k) => { const rs = rows.filter((r) => r.f.kind === k); return rs.length ? `| ${k} | ${rs.length} | ${cell(rs, 'plain')} | ${cell(rs, 'tables')} |` : ''; }).filter(Boolean), '',
    '## The same lines in both layouts (rs01)', '', ...sample, '',
    '## Tables layout: every figure not right, listed', '',
    ...(rows.filter((r) => r.tables.v !== 'right').map((r) => `- ${r.sheet.id} p${r.f.page} ${r.f.kind} ${r.f.value} [${r.f.row.join(' / ')}] x [${r.f.column.join(' / ')}]: ${r.tables.v}, ${r.tables.why}`)),
    ...(rows.every((r) => r.tables.v === 'right') ? ['- none'] : []), '',
    '## Plain layout: money figures not right, listed', '',
    ...rows.filter((r) => r.f.kind === 'money' && r.plain.v !== 'right').map((r) => `- ${r.sheet.id} p${r.f.page} ${r.f.value} [${r.f.row.join(' / ')}] x [${r.f.column.join(' / ')}]: ${r.plain.v}, ${r.plain.why}`), '',
  ].join('\n');
  fs.writeFileSync(path.join(root, 'docs/records/RATE-SHEETS-CHECK.md'), `${md}\n`);
  console.log(md.split('\n').slice(0, 60).join('\n'));
  if (moneyWrong('plain').length || moneyWrong('tables').length) process.exitCode = 3;
}
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
