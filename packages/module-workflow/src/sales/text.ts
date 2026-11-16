/** Small, dependency-free text helpers shared by the Sales automation. Pure; unit tested. */

/** RFC 4180-ish CSV: quoted fields, doubled quotes, commas or semicolons, CRLF. Returns rows of cells. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const first = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: number, m: number, d: number): string | null => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};

/**
 * A date as people write it in an email to YYYY-MM-DD, or null. Numeric day/month/year is read DAY FIRST (the way
 * freight is written in the Gulf, Europe and Asia); a two-digit year is 20xx; a missing year means the next time
 * that day comes round after `today`.
 */
export function parseLooseDate(s: string, today: Date): string | null {
  const t = s.trim().replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) return iso(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  // "26/11": day/month with no year, the next time that day comes.
  const dm = /^(\d{1,2})[/.](\d{1,2})$/.exec(t);
  if (dm && +dm[2]! >= 1 && +dm[2]! <= 12) {
    const y = today.getUTCFullYear();
    const thisYear = iso(y, +dm[2]!, +dm[1]!);
    return thisYear && thisYear >= today.toISOString().slice(0, 10) ? thisYear : iso(y + 1, +dm[2]!, +dm[1]!);
  }
  // "end Nov", "end of November": the last day of that month.
  const end = /^(?:end|eom)(?: of)?\s+([A-Za-z]{3,9})\.?(?:,?\s+(\d{4}))?$/i.exec(t);
  if (end && MONTHS.indexOf(end[1]!.slice(0, 3).toLowerCase()) >= 0) {
    const mo = MONTHS.indexOf(end[1]!.slice(0, 3).toLowerCase());
    const y0 = end[2] ? +end[2] : today.getUTCFullYear();
    const last = (y: number) => new Date(Date.UTC(y, mo + 1, 0)).toISOString().slice(0, 10);
    return end[2] || last(y0) >= today.toISOString().slice(0, 10) ? last(y0) : last(y0 + 1);
  }
  // "4-Dec-2026", "4 Dec 26", "04-Dec-26"
  const dmy = /^(\d{1,2})[\s/.-]+([A-Za-z]{3,9})\.?[\s/.,-]+(\d{2}|\d{4})$/.exec(t);
  if (dmy && MONTHS.indexOf(dmy[2]!.slice(0, 3).toLowerCase()) >= 0) return iso(dmy[3]!.length === 2 ? 2000 + +dmy[3]! : +dmy[3]!, MONTHS.indexOf(dmy[2]!.slice(0, 3).toLowerCase()) + 1, +dmy[1]!);
  m = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:,?\s+(\d{4}))?$/.exec(t);
  const mon = m ? MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) : -1;
  if (m && mon >= 0) {
    if (m[3]) return iso(+m[3], mon + 1, +m[1]!);
    const y = today.getUTCFullYear();
    const thisYear = iso(y, mon + 1, +m[1]!);
    return thisYear && thisYear >= today.toISOString().slice(0, 10) ? thisYear : iso(y + 1, mon + 1, +m[1]!);
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(t);
  const mon2 = m ? MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) : -1;
  if (m && mon2 >= 0) return parseLooseDate(`${m[2]} ${m[1]}${m[3] ? ` ${m[3]}` : ''}`, today);
  return null;
}

/** "1,850", "1.850,50", "1850.5" -> number. */
export function parseAmount(s: string): number | null {
  let t = s.replace(/[\s'’]/g, ''); // "1 850" and the Swiss "1'850"
  if (!/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (lastComma >= 0) t = /,\d{3}$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.'); // "1,850" thousands; "12,5" decimal
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function money(n: number, currency: string): string {
  return `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

/** Country names (and a few common spellings) -> ISO 3166 alpha-2. Enough for freight enquiries; extend as needed. */
export const COUNTRY_CODES: Record<string, string> = {
  qatar: 'QA', uae: 'AE', 'united arab emirates': 'AE', dubai: 'AE', 'abu dhabi': 'AE', 'saudi arabia': 'SA', ksa: 'SA', saudi: 'SA', kuwait: 'KW', bahrain: 'BH', oman: 'OM',
  india: 'IN', pakistan: 'PK', bangladesh: 'BD', 'sri lanka': 'LK', china: 'CN', 'hong kong': 'HK', taiwan: 'TW', japan: 'JP', korea: 'KR', 'south korea': 'KR', singapore: 'SG',
  malaysia: 'MY', indonesia: 'ID', thailand: 'TH', vietnam: 'VN', philippines: 'PH', turkey: 'TR', egypt: 'EG', 'united kingdom': 'GB', uk: 'GB', england: 'GB', germany: 'DE',
  netherlands: 'NL', belgium: 'BE', france: 'FR', italy: 'IT', spain: 'ES', usa: 'US', 'united states': 'US', america: 'US', canada: 'CA', australia: 'AU', brazil: 'BR', 'south africa': 'ZA',
};

/**
 * A calendar date from the database as 'YYYY-MM-DD'. node-postgres turns a `date` column into a Date at LOCAL midnight, so
 * toISOString() would be a day early east of Greenwich (2026-11-20 in Doha is 2026-11-19T21:00Z). The local parts are the right ones.
 */
export function dateOnly(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v).slice(0, 10);
}

/** 'QA' -> 'Qatar', 'KR' -> 'South Korea': the longest name we know for the code, for text a customer reads. Unknown codes stay as they are. */
export function countryName(code: string | null): string | null {
  if (!code) return null;
  const names = Object.entries(COUNTRY_CODES).filter(([, c]) => c === code.toUpperCase()).map(([n]) => n).sort((a, b) => b.length - a.length);
  return names[0] ? names[0].replace(/\b[a-z]/g, (c) => c.toUpperCase()) : code;
}
