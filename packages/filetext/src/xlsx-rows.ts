import { unzipEntries, ZipRefused } from './zip.ts';

/**
 * An Excel workbook (.xlsx) as ROWS of text cells, for tables that must keep their columns (a rate sheet), where xlsxToText gives lines.
 * Pure and in-memory; never throws (a problem is `error`). The in-house zip reader (with its zip-bomb guard) and no other library.
 *
 * Cells: shared and inline strings as written; numbers as typed text (1450 -> "1450"); a number under a date format as ISO (2026-03-01, with a time when it has one);
 * booleans TRUE / FALSE; a formula as its CACHED value (what Excel last showed); an error cell as its code (#N/A). A MERGED range repeats its value into every cell of the range
 * and is listed in `mergedCells` ("A2:A4"). `rows[i]` is the sheet's own row i + 1 (a blank row is an empty array), so an index is the row number a person sees in Excel.
 */
export const XLSX_LIMITS = { maxBytes: 20 * 1024 * 1024, maxSheets: 20, maxRows: 5000, maxColumns: 60 } as const;
export const LEGACY_XLS_MESSAGE = 'Save the file as .xlsx or CSV';

export interface XlsxSheet { name: string; hidden: boolean; rows: string[][]; mergedCells: string[]; truncated: boolean }
export interface XlsxRows { sheets: XlsxSheet[]; error?: string; /** More sheets than the limit: the rest were not read. */ sheetsTruncated?: boolean }

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const strip = (xml: string) => decode(xml.replace(/<[^>]+>/g, ''));
const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decode(m[1] ?? m[2] ?? '') : undefined;
};

/** "AB12" -> { col: 27 (0-based), row: 12 }. */
function cellRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(ref.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]!.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
/** A custom number format is a date when it has d, m, y, h or s outside quotes, brackets and escapes (and is not just text/number). */
function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '').replace(/_./g, '');
  return /[dmyhs]/i.test(bare) && !/^(general|@)$/i.test(bare.trim());
}

function dateStyles(styles: string | undefined): Set<number> {
  const out = new Set<number>();
  if (!styles) return out;
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<numFmt\b([^>]*?)\/?>/g)) { const id = attr(m[1]!, 'numFmtId'), code = attr(m[1]!, 'formatCode'); if (id && code !== undefined) custom.set(Number(id), code); }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
  let i = 0;
  for (const m of xfs.matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
    const id = Number(attr(m[1]!, 'numFmtId') ?? 0);
    if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!))) out.add(i);
    i++;
  }
  return out;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
function serialToIso(serial: number, base1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null;
  const days = Math.floor(serial);
  const ms = Math.round((serial - days) * 86_400_000);
  // the 1900 system counts a non-existent 29 Feb 1900, so from serial 61 on the epoch is 1899-12-30
  const epoch = base1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(epoch + days * 86_400_000);
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (ms === 0) return date;
  const mins = Math.round(ms / 60_000);
  return `${date}T${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
}

/** The number as Excel stored it, as text; floating-point dust beyond 15 significant digits is cut (0.30000000000000004 -> 0.3). */
function numberText(v: string): string {
  const t = v.trim();
  if (!/^-?\d*\.?\d+(?:[eE][+-]?\d+)?$/.test(t)) return t;
  const digits = t.replace(/^-/, '').replace(/[eE].*$/, '').replace('.', '').replace(/^0+/, '');
  if (digits.length <= 15) return /[eE]/.test(t) ? String(Number(t)) : t;
  return String(Number(Number(t).toPrecision(15)));
}

function sharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  return [...xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => strip((m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<phoneticPr\b[^>]*\/>/g, '')));
}

function readSheet(xml: string, shared: string[], dates: Set<number>, base1904: boolean): Omit<XlsxSheet, 'name' | 'hidden'> {
  const rows: string[][] = [];
  let truncated = false;
  const put = (r: number, c: number, text: string) => {
    if (r > XLSX_LIMITS.maxRows || c >= XLSX_LIMITS.maxColumns) { truncated = true; return; }
    while (rows.length < r) rows.push([]);
    const row = rows[r - 1]!;
    while (row.length < c) row.push('');
    row[c] = text;
  };
  let seq = 0;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    seq = Number(attr(rm[1]!, 'r') ?? seq + 1) || seq + 1;
    if (!rm[2]) continue;
    let col = 0;
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1]!;
      const ref = cellRef(attr(a, 'r') ?? '');
      const c = ref ? ref.col : col;
      col = c + 1;
      const inner = cm[2] ?? '';
      if (!inner) continue;
      const t = attr(a, 't') ?? 'n';
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let text = '';
      if (t === 'inlineStr') text = strip(inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''));
      else if (v === undefined) continue;
      else if (t === 's') text = shared[Number(v)] ?? '';
      else if (t === 'str') text = decode(v);
      else if (t === 'b') text = v.trim() === '1' ? 'TRUE' : 'FALSE';
      else if (t === 'e') text = decode(v);
      else if (t === 'd') text = decode(v).trim();
      else {
        const style = Number(attr(a, 's') ?? -1);
        text = (dates.has(style) ? serialToIso(Number(v), base1904) : null) ?? numberText(decode(v));
      }
      if (text !== '') put(ref?.row ?? seq, c, text);
    }
  }
  // merged cells: the top-left value is repeated across the whole range (within the limits)
  const mergedCells: string[] = [];
  for (const m of xml.matchAll(/<mergeCell\b([^>]*?)\/?>/g)) {
    const range = attr(m[1]!, 'ref');
    const [a, b] = (range ?? '').split(':');
    const from = a ? cellRef(a) : null, to = b ? cellRef(b) : null;
    if (!range || !from || !to) continue;
    mergedCells.push(range);
    const value = rows[from.row - 1]?.[from.col] ?? '';
    if (value === '') continue;
    for (let r = from.row; r <= Math.min(to.row, XLSX_LIMITS.maxRows); r++) for (let c = from.col; c <= Math.min(to.col, XLSX_LIMITS.maxColumns - 1); c++) if (!(r === from.row && c === from.col)) put(r, c, value);
    if (to.row > XLSX_LIMITS.maxRows || to.col >= XLSX_LIMITS.maxColumns) truncated = true;
  }
  while (rows.length && rows[rows.length - 1]!.every((x) => x === '')) rows.pop();
  return { rows, mergedCells, truncated };
}

const joinPath = (target: string): string => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = ['xl'];
  for (const p of target.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
  return parts.join('/');
};

export function readXlsxRows(bytes: Uint8Array): XlsxRows {
  const fail = (error: string): XlsxRows => ({ sheets: [], error });
  try {
    if (!bytes || bytes.byteLength === 0) return fail('The file is empty.');
    if (bytes.byteLength > XLSX_LIMITS.maxBytes) return fail('The file is larger than 20 MB.');
    // an old binary .xls is an OLE2 container, not a zip
    if (bytes.byteLength >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return fail(LEGACY_XLS_MESSAGE);
    let files: Map<string, Buffer>;
    try {
      files = unzipEntries(bytes, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || n === 'xl/styles.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(n));
    } catch (e) {
      return fail(e instanceof ZipRefused ? (e.message === 'not a zip archive' ? 'This is not an Excel (.xlsx) file. Save the file as .xlsx or CSV.' : 'The file was refused: it has too many parts, or declares too much data, to be a normal workbook.') : 'The file could not be read.');
    }
    const text = (n: string) => files.get(n)?.toString('utf8');
    const workbook = text('xl/workbook.xml');
    const shared = sharedStrings(text('xl/sharedStrings.xml'));
    const dates = dateStyles(text('xl/styles.xml'));
    const base1904 = /<workbookPr\b[^>]*date1904\s*=\s*"(?:1|true)"/i.test(workbook ?? '');

    let declared: Array<{ name: string; hidden: boolean; path: string }> = [];
    if (workbook) {
      const rels = new Map<string, string>();
      for (const m of (text('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b([^>]*?)\/?>/g)) { const id = attr(m[1]!, 'Id'), target = attr(m[1]!, 'Target'); if (id && target) rels.set(id, joinPath(target)); }
      let n = 0;
      for (const m of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
        n++;
        const rid = attr(m[1]!, 'r:id') ?? attr(m[1]!, 'id');
        const state = attr(m[1]!, 'state');
        declared.push({ name: attr(m[1]!, 'name') ?? `Sheet${n}`, hidden: state === 'hidden' || state === 'veryHidden', path: (rid && rels.get(rid)) || `xl/worksheets/sheet${n}.xml` });
      }
    }
    if (!declared.length) {
      declared = [...files.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((path, i) => ({ name: `Sheet${i + 1}`, hidden: false, path }));
    }
    if (!declared.length) return fail('This file has no sheets. Save the file as .xlsx or CSV.');
    const sheetsTruncated = declared.length > XLSX_LIMITS.maxSheets;
    const sheets: XlsxSheet[] = [];
    for (const d of declared.slice(0, XLSX_LIMITS.maxSheets)) {
      const xml = text(d.path);
      sheets.push({ name: d.name, hidden: d.hidden, ...(xml === undefined ? { rows: [], mergedCells: [], truncated: false } : readSheet(xml, shared, dates, base1904)) });
    }
    return { sheets, ...(sheetsTruncated ? { sheetsTruncated } : {}) };
  } catch {
    return fail('The file could not be read. Save it as .xlsx or CSV and try again.');
  }
}
