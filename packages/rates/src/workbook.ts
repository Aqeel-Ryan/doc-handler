import { readXlsxRows } from '@spot/filetext';
import type { CsvRow } from '@spot/sourcing/service';
import { knownHeaderCount } from './parse.ts';

/**
 * A rate sheet that came as an Excel workbook, turned into the table the CSV reader reads. PURE (bytes in, table out). The sheet's own Excel row numbers are kept as the `line`
 * of each row, so a problem on "row 14" is row 14 in Excel. A header row is the first row, within the first 20, with at least 3 cells that are column names Spot knows (English or Arabic);
 * rows above it (a title, a date, the company's name) are skipped and counted. Without such a row the first filled row is taken as the header and the reader says which column is missing.
 */
export const MAX_XLSX_BYTES = 10 * 1024 * 1024;
export interface SheetChoice { name: string; /** Rows with something in them. */ rows: number; /** The first filled row, cells that have something. */ firstRow: string[] }
export interface WorkbookNote { code: 'rows_above_header' | 'sheet_cut'; params: Record<string, string | number> }
export type WorkbookRead =
  | { error: string; params?: Record<string, string> }
  | { needsSheet: true; sheets: SheetChoice[] }
  | { sheet: string; grid: CsvRow[]; mergedCells: string[]; headerRow: number; notes: WorkbookNote[] };

const filled = (r: string[] | undefined): boolean => !!r && r.some((c) => c.trim() !== '');

export function readWorkbook(bytes: Uint8Array, sheet?: string): WorkbookRead {
  const wb = readXlsxRows(bytes);
  if (wb.error) return { error: wb.error };
  const usable = wb.sheets.filter((s) => !s.hidden && s.rows.some(filled));
  const chosen = sheet ? wb.sheets.find((s) => s.name === sheet) : usable.length === 1 ? usable[0] : undefined;
  if (sheet && !chosen) return { error: 'The workbook has no sheet called “{name}”.', params: { name: sheet } };
  if (!chosen) {
    if (!usable.length) return { error: 'The workbook has no sheet with anything in it.' };
    return { needsSheet: true, sheets: usable.map((s) => ({ name: s.name, rows: s.rows.filter(filled).length, firstRow: (s.rows.find(filled) ?? []).map((c) => c.trim()).filter(Boolean).slice(0, 8).map((c) => c.slice(0, 40)) })) };
  }
  const rows = chosen.rows;
  if (!rows.some(filled)) return { error: 'The sheet “{name}” has nothing in it.', params: { name: chosen.name } };
  let header = rows.slice(0, 20).findIndex((r) => knownHeaderCount(r.map((c) => c.trim()).filter(Boolean)) >= 3);
  if (header < 0) header = rows.findIndex(filled);
  const grid: CsvRow[] = [];
  for (let i = header; i < rows.length; i++) if (filled(rows[i])) grid.push({ line: i + 1, cells: rows[i]!.map((c) => c.trim()) });
  const notes: WorkbookNote[] = [];
  const above = rows.slice(0, header).filter(filled).length;
  if (above > 0) notes.push({ code: 'rows_above_header', params: { count: above, row: header + 1 } });
  if (chosen.truncated) notes.push({ code: 'sheet_cut', params: { rows: 5000, columns: 60 } });
  return { sheet: chosen.name, grid, mergedCells: chosen.mergedCells, headerRow: header + 1, notes };
}

export function decodeBase64(b64: string): Uint8Array | null {
  const t = b64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!t || !/^[A-Za-z0-9+/]*={0,2}$/.test(t)) return null;
  return Buffer.from(t, 'base64');
}
