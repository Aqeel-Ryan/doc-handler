/**
 * The UN/LOCODE publication files (UNECE, https://unlocode.unece.org/docs/data-attributes): CSV, no header, 12 fields per row:
 *   Change, Country, Location, Name, NameWoDiacritics, SubDiv, Function, Status, Date, IATA, Coordinates, Remarks.
 * The first row of each country is a header (empty location, name starting with a full stop). Pure: no database, no network.
 */
export interface UnlocodeRow { code: string; country: string; names: string[]; functions: string; status: string; iata: string | null }
export interface UnlocodeParse { rows: UnlocodeRow[]; read: number; skipped: { header: number; removed: number; badCode: number; noName: number } }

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

export function parseUnlocodeCsv(text: string): UnlocodeParse {
  const res: UnlocodeParse = { rows: [], read: 0, skipped: { header: 0, removed: 0, badCode: 0, noName: 0 } };
  for (const r of csvRecords(text)) {
    if (r.length < 8) continue;
    res.read++;
    const [change, country, location, name, ascii, , fn, status, , iata] = r.map((x) => x.trim());
    if (!location || (name ?? '').startsWith('.')) { res.skipped.header++; continue; }
    if (change === 'X' || status === 'XX') { res.skipped.removed++; continue; }
    const code = `${country}${location}`.toUpperCase();
    if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(code)) { res.skipped.badCode++; continue; }
    const names = [...new Set([ascii, name].map((n) => (n ?? '').toUpperCase().replace(/\s+/g, ' ').trim()).filter((n) => n && !n.includes('|')))];
    if (!names.length) { res.skipped.noName++; continue; }
    res.rows.push({ code, country: country!.toUpperCase(), names, functions: fn ?? '', status: status ?? '', iata: iata || null });
  }
  return res;
}

/** The names a port answers to: the ones already held come first (the seed's curated aliases), then any new ones from the release. Never removes a name. */
export function mergeNames(existing: string, incoming: string[]): string {
  const have = existing.split('|').map((n) => n.trim()).filter(Boolean);
  const seen = new Set(have.map((n) => n.toUpperCase()));
  for (const n of incoming) if (!seen.has(n.toUpperCase())) { have.push(n); seen.add(n.toUpperCase()); }
  return have.join('|');
}
