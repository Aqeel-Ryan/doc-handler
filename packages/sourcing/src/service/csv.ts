/**
 * RFC 4180-ish CSV: quoted fields, doubled quotes, commas or semicolons, CRLF. Returns the trimmed cells of every non-blank row with the line of the file it
 * STARTS on (blank lines are skipped but still counted, so a problem is reported on the line a person sees in their spreadsheet). Pure.
 */
export interface CsvRow { line: number; cells: string[] }
export function parseCsvLines(text: string): CsvRow[] {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: CsvRow[] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1, rowLine = 1, fresh = true;
  const endRow = () => { row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push({ line: rowLine, cells: row.map((x) => x.trim()) }); row = []; fresh = true; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (fresh && c !== '\n' && c !== '\r') { rowLine = line; fresh = false; }
    if (quoted) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else { cell += c; if (c === '\n') line++; }
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      line++;
      endRow();
    } else cell += c;
  }
  endRow();
  return rows;
}
