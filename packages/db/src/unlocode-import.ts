/**
 * The UN/LOCODE publication files (UNECE, https://unlocode.unece.org/): CSV, UTF-8, no header line, 12 fields per row:
 *   Change, Country, Location, Name, NameWoDiacritics, SubDiv, Function, Status, Date, IATA, Coordinates, Remarks.
 * The first row of each country is a header (empty location, name starting with a full stop). Pure: no database, no network, no files.
 * A bad row is reported in `problems` and skipped; it never stops the import.
 */
export interface UnlocodeRow {
  code: string;
  country: string;
  name: string;
  nameAscii: string | null;
  subdivision: string | null;
  /** The 8-position function string ("1--45---"), or null when the file's value is missing or malformed. */
  functions: string | null;
  status: string | null;
  /** The IATA column, only when it is three letters or digits. Most rows have none. */
  iata: string | null;
  /** As published ("2515N 05516E"). */
  coordinates: string | null;
  /** The Change column: "" (unchanged), "+" added, "#" name changed, "¦" other change, "!" and others as published. */
  change: string;
}
export interface UnlocodeProblem { record: number; code: string | null; reason: string }
export interface UnlocodeParse {
  rows: UnlocodeRow[];
  /** Rows with 8 or more fields (records seen). */
  read: number;
  skipped: { header: number; removed: number; badCode: number; noName: number; short: number };
  /** The first 100 problems, with their record number; problemCount is the full count. */
  problems: UnlocodeProblem[];
  problemCount: number;
}

/** A small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function csvRecords(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], f = '', q = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0] !== '') out.push(row); row = []; }
    else f += ch;
  }
  if (f !== '' || row.length) { row.push(f); out.push(row); }
  return out;
}

export const FUNCTION_NAMES = ['sea', 'rail', 'road', 'air', 'postal', 'multimodal', 'fixed', 'border'] as const;
export type FunctionName = (typeof FUNCTION_NAMES)[number];

/**
 * "1--45---" -> which functions the place has. Position 1 sea port, 2 rail, 3 road, 4 airport, 5 postal, 6 multimodal, 7 fixed transport, 8 "B" border crossing.
 * "0-------" means the function is not known. Returns null for anything that is not exactly 8 valid characters (never guessed).
 */
export function parseFunctions(fn: string | null | undefined): Record<FunctionName, boolean> | null {
  const s = (fn ?? '').trim();
  if (!/^[0-7B-]{8}$/.test(s)) return null;
  for (let i = 0; i < 7; i++) if (s[i] !== '-' && s[i] !== String(i + 1) && !(i === 0 && s[i] === '0')) return null;
  if (s[7] !== '-' && s[7] !== 'B') return null;
  return { sea: s[0] === '1', rail: s[1] === '2', road: s[2] === '3', air: s[3] === '4', postal: s[4] === '5', multimodal: s[5] === '6', fixed: s[6] === '7', border: s[7] === 'B' };
}

/** The IATA column: three letters or digits, else null ("---" and blanks are "none"). */
export function parseIata(v: string | null | undefined): string | null {
  const s = (v ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{3}$/.test(s) ? s : null;
}

const COORD_RE = /^\d{4}[NS] \d{5}[EW]$/;

export function parseUnlocodeCsv(text: string): UnlocodeParse {
  const res: UnlocodeParse = { rows: [], read: 0, skipped: { header: 0, removed: 0, badCode: 0, noName: 0, short: 0 }, problems: [], problemCount: 0 };
  const problem = (record: number, code: string | null, reason: string) => { res.problemCount++; if (res.problems.length < 100) res.problems.push({ record, code, reason }); };
  let record = 0;
  for (const r of csvRecords(text)) {
    record++;
    if (r.length < 8) { res.skipped.short++; problem(record, null, `only ${r.length} fields (12 expected)`); continue; }
    res.read++;
    const f = r.map((x) => x.trim());
    const [change = '', country = '', location = '', name = '', ascii = '', subdiv = '', fn = '', status = '', , iata = '', coords = ''] = f;
    // a header line of the file itself, and the country header rows (empty location, name starting with a full stop)
    if (/^(ch|change)$/i.test(change) && /^country$/i.test(country)) { res.skipped.header++; continue; }
    if (!location || name.startsWith('.')) { res.skipped.header++; continue; }
    if (change === 'X' || status === 'XX') { res.skipped.removed++; continue; }
    const code = `${country}${location}`.toUpperCase();
    if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(code)) { res.skipped.badCode++; problem(record, code, 'not a UN/LOCODE (two letters, then three of A-Z or 2-9)'); continue; }
    if (!name) { res.skipped.noName++; problem(record, code, 'no name'); continue; }
    const functions = fn === '' ? null : parseFunctions(fn) ? fn : null;
    if (fn !== '' && functions === null) problem(record, code, `function string "${fn}" is not valid; stored empty`);
    const iataOk = parseIata(iata);
    if (iata !== '' && iata !== '---' && !iataOk) problem(record, code, `IATA "${iata}" is not three letters or digits; ignored`);
    const coordsOk = coords === '' ? null : COORD_RE.test(coords) ? coords : null;
    if (coords !== '' && !coordsOk) problem(record, code, `coordinates "${coords}" not in the published form; ignored`);
    res.rows.push({
      code, country: country.toUpperCase(), name, nameAscii: ascii || null, subdivision: subdiv || null,
      functions, status: /^[A-Z]{2}$/.test(status) ? status : null, iata: iataOk, coordinates: coordsOk, change,
    });
  }
  return res;
}

/**
 * A code can be listed twice (a name change keeps the former entry): the row the publication marks as changed ("#", "+", "¦", "!") is the current one, else the first.
 * Fields the chosen row lacks are filled from the others; function positions are the union. Order of first appearance is kept.
 */
export function mergeByCode(rows: UnlocodeRow[]): UnlocodeRow[] {
  const groups = new Map<string, UnlocodeRow[]>();
  for (const r of rows) { const g = groups.get(r.code); if (g) g.push(r); else groups.set(r.code, [r]); }
  const out: UnlocodeRow[] = [];
  for (const g of groups.values()) {
    const base = { ...(g.find((r) => r.change !== '') ?? g[0]!) };
    if (g.length > 1) {
      for (const r of g) {
        base.nameAscii ??= r.nameAscii; base.subdivision ??= r.subdivision; base.status ??= r.status; base.iata ??= r.iata; base.coordinates ??= r.coordinates;
      }
      const fns = g.map((r) => r.functions).filter((x): x is string => !!x);
      if (fns.length) base.functions = [...Array(8).keys()].map((i) => fns.map((f) => f[i]!).find((c) => c !== '-') ?? '-').join('');
    }
    out.push(base);
  }
  return out;
}
