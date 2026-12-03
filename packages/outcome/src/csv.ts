// CSV for people who open it in Excel: UTF-8 with a byte order mark (so Arabic shows), CRLF lines, and no cell that Excel could run as a formula.
/** A cell: a leading = + - @ (or a tab or return) gets an apostrophe in front, so a spreadsheet shows the text instead of running it; then quoted when it needs to be. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvRow = (cells: unknown[]): string => cells.map(csvCell).join(',');
export const BOM = '﻿';
export const csvText = (rows: unknown[][]): string => BOM + rows.map(csvRow).join('\r\n') + '\r\n';
