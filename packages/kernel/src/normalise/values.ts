import { asciiDigits, collapseWhitespace, normaliseCommercial, normaliseNumericText } from './text.ts';
import type { FieldType } from '../fields.ts';

/**
 * Deterministic value parsing. The model locates and copies text verbatim; this code decides
 * what the text means. A parse failure drives the field's confidence to 0 (SPEC §5.2): it means
 * the extraction is wrong, not that the document is.
 */

export type ParseResult<T> = { ok: true; value: T; note?: string } | { ok: false; error: string };

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12,
  JANUARY: 1, FEBRUARY: 2, MARCH: 3, APRIL: 4, JUNE: 6, JULY: 7, AUGUST: 8, SEPTEMBER: 9, OCTOBER: 10, NOVEMBER: 11, DECEMBER: 12,
};

export type DateOrder = 'DMY' | 'MDY';

/**
 * Parses one number as printed. Handles thousands separators, Arabic-Indic digits and the
 * Arabic decimal separator. Comma-decimal is recognised only when unambiguous (1.234,56).
 * A lone separator followed by exactly three digits is read as a decimal point when it is a dot
 * (freight convention: 171.000 KGS, 2.141 CBM) and as a thousands separator when it is a comma.
 */
export function parseNumber(raw: string): ParseResult<number> {
  const s = asciiDigits(raw).replace(/\s/g, '');
  const m = s.match(/-?[\d.,]*\d/);
  if (!m) return { ok: false, error: `no number in "${raw}"` };
  let t = m[0];
  const lastDot = t.lastIndexOf('.');
  const lastComma = t.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.'); // 1.234,56
    else t = t.replace(/,/g, ''); // 1,234.56
  } else if (lastComma >= 0) {
    const parts = t.split(',');
    const tail = parts[parts.length - 1]!;
    if (parts.length === 2 && tail.length !== 3) t = t.replace(',', '.'); // 12,5 -> decimal comma
    else t = t.replace(/,/g, '');
  } else if ((t.match(/\./g) ?? []).length > 1) {
    t = t.replace(/\./g, ''); // 1.234.567
  }
  const v = Number(t);
  return Number.isFinite(v) ? { ok: true, value: v } : { ok: false, error: `unparseable number "${raw}"` };
}

// A unit may sit straight after the digits ("44,200.00kg", "58.5CBM"): \b does not fire between a digit and
// a letter, so the start is "no letter before" instead. A unit inside a word ("SMT") still does not match.
const WEIGHT_UNITS: Array<[RegExp, number]> = [
  [/(?<![A-Z])(KGS?|K\.G\.S?|KILOS?|KILOGRAMS?|KG\.)\b|كغ|كجم/i, 1],
  [/(?<![A-Z])(LBS?|POUNDS?)\b/i, 0.45359237],
  [/(?<![A-Z])(MT|MTS|TNE|TONNES?|METRIC TONS?)\b/i, 1000],
];

export function parseWeightKg(raw: string): ParseResult<number> {
  const n = parseNumber(raw);
  if (!n.ok) return n;
  for (const [re, factor] of WEIGHT_UNITS) if (re.test(raw)) return { ok: true, value: round(n.value * factor, 3) };
  return { ok: false, error: `no weight unit in "${raw}"` };
}

export function parseVolumeCbm(raw: string): ParseResult<number> {
  const n = parseNumber(raw);
  if (!n.ok) return n;
  if (/(?<![A-Z])(CBM|M3|CUM|CU\.?\s?M)\b|M³|م3/i.test(raw)) return { ok: true, value: round(n.value, 4) };
  if (/(?<![A-Z])(CFT|CU\.?\s?FT)\b/i.test(raw)) return { ok: true, value: round(n.value * 0.0283168466, 4) };
  return { ok: false, error: `no volume unit in "${raw}"` };
}

export function parseInteger(raw: string): ParseResult<number> {
  const s = asciiDigits(raw);
  // "SAY: ONE (1) PALLET ONLY" -> the bracketed figure; else the first integer token.
  const bracket = s.match(/\((\d[\d,]*)\)/);
  const m = bracket ?? s.match(/\d[\d,]*/);
  if (!m) return { ok: false, error: `no integer in "${raw}"` };
  const v = Number((m[1] ?? m[0]).replace(/,/g, ''));
  return Number.isInteger(v) ? { ok: true, value: v } : { ok: false, error: `not an integer "${raw}"` };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** OCR often drops the space between date and time: "2026-11-0612:00" -> "2026-11-06 12:00". Only a 4-digit-year date with a 2-digit day. */
function unglue(s: string): string {
  return s.replace(/\b(\d{4}[-/.]\d{1,2}[-/.]\d{2})(\d{1,2}[:.h]\d{2})(?!\d)/g, '$1 $2');
}

/** Numeric date parts as printed, before day/month order is decided. */
function dateParts(raw: string): { a: number; b: number; y: number; named: boolean } | { iso: [number, number, number] } | null {
  const s = unglue(asciiDigits(raw)).toUpperCase();
  let m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return { iso: [Number(m[1]), Number(m[2]), Number(m[3])] };
  m = s.match(/\b(\d{1,2})[-\s/.]([A-Z]{3,9})[-\s/.,]*(\d{2,4})\b/);
  if (m && MONTHS[m[2]!]) return { iso: [fullYear(Number(m[3])), MONTHS[m[2]!]!, Number(m[1])] };
  m = s.match(/\b([A-Z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (m && MONTHS[m[1]!]) return { iso: [Number(m[3]), MONTHS[m[1]!]!, Number(m[2])] };
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) return { a: Number(m[1]), b: Number(m[2]), y: fullYear(Number(m[3])), named: false };
  return null;
}

function fullYear(y: number): number {
  return y < 100 ? 2000 + y : y;
}

/**
 * Decides day/month order for one document from all its date strings. Any first component > 12
 * proves DMY; any second component > 12 proves MDY. Otherwise the caller's default applies
 * (DMY for every origin that matters to Qatar; MDY only for US-issued paper).
 */
export function inferDateOrder(raws: string[], fallback: DateOrder = 'DMY'): { order: DateOrder; proven: boolean } {
  let dmy = false;
  let mdy = false;
  for (const r of raws) {
    const p = dateParts(r);
    if (p && 'a' in p) {
      if (p.a > 12) dmy = true;
      if (p.b > 12) mdy = true;
    }
  }
  if (dmy && !mdy) return { order: 'DMY', proven: true };
  if (mdy && !dmy) return { order: 'MDY', proven: true };
  return { order: fallback, proven: false };
}

export interface LocalDateTime {
  date: string; // YYYY-MM-DD
  time: string | null; // HH:mm, local to the document's stated zone
}

export function parseDate(raw: string, order: DateOrder): ParseResult<string> {
  const p = dateParts(raw);
  if (!p) return { ok: false, error: `no date in "${raw}"` };
  let y: number, mo: number, d: number;
  if ('iso' in p) [y, mo, d] = p.iso;
  else [y, mo, d] = order === 'DMY' ? [p.y, p.b, p.a] : [p.y, p.a, p.b];
  if (!validYmd(y, mo, d)) return { ok: false, error: `invalid date "${raw}"` };
  return { ok: true, value: `${y}-${pad(mo)}-${pad(d)}` };
}

export function parseDateTime(raw: string, order: DateOrder): ParseResult<LocalDateTime> {
  const d = parseDate(raw, order);
  if (!d.ok) return d;
  const s = unglue(asciiDigits(raw));
  const t = s.match(/\b(\d{1,2})[:.h](\d{2})\s*(AM|PM)?\b(?![-/.]\d)/i);
  let time: string | null = null;
  if (t) {
    let h = Number(t[1]);
    const mi = Number(t[2]);
    const ap = t[3]?.toUpperCase();
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    if (h > 23 || mi > 59) return { ok: false, error: `invalid time in "${raw}"` };
    time = `${pad(h)}:${pad(mi)}`;
  }
  return { ok: true, value: { date: d.value, time } };
}

/** ISO 6346 shape only (4 letters + 7 digits). The check digit is a verifier, not a parse step. */
export function parseContainerNo(raw: string): ParseResult<string> {
  const t = asciiDigits(raw).toUpperCase().replace(/[\s\-./]/g, '');
  return /^[A-Z]{4}\d{7}$/.test(t) ? { ok: true, value: t } : { ok: false, error: `not a container number "${raw}"` };
}

export function parseHsCode(raw: string): ParseResult<string> {
  const t = asciiDigits(raw).replace(/^\s*(HS\s*(CODE)?\s*[:.]?)/i, '').replace(/[\s.-]/g, '');
  return /^\d{4,12}$/.test(t) ? { ok: true, value: t } : { ok: false, error: `not an HS code "${raw}"` };
}

export function parseCurrency(raw: string): ParseResult<string> {
  const m = raw.toUpperCase().match(/\b[A-Z]{3}\b/);
  return m ? { ok: true, value: m[0] } : { ok: false, error: `no currency code in "${raw}"` };
}

function round(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}

export type NormalisedValue =
  | { t: 'text'; v: string; commercial: string }
  | { t: 'number'; v: number }
  | { t: 'date'; v: string }
  | { t: 'datetime'; v: LocalDateTime }
  | { t: 'code'; v: string };

export interface NormaliseContext {
  dateOrder: DateOrder;
}

/** Field-type dispatch used by the extraction pipeline and by human corrections alike. */
export function normaliseValue(type: FieldType, raw: string, ctx: NormaliseContext): ParseResult<NormalisedValue> {
  const text = collapseWhitespace(raw);
  const wrap = <T>(r: ParseResult<T>, f: (v: T) => NormalisedValue): ParseResult<NormalisedValue> =>
    r.ok ? { ok: true, value: f(r.value) } : r;
  switch (type) {
    case 'text':
    case 'place':
    case 'party_name':
      return text ? { ok: true, value: { t: 'text', v: text, commercial: normaliseCommercial(text) } } : { ok: false, error: 'empty' };
    case 'reference':
    case 'imo':
    case 'scac':
    case 'iban':
    case 'unlocode':
      return text ? { ok: true, value: { t: 'code', v: normaliseNumericText(text) } } : { ok: false, error: 'empty' };
    case 'integer':
      return wrap(parseInteger(text), (v) => ({ t: 'number', v }));
    case 'money':
      return wrap(parseNumber(text), (v) => ({ t: 'number', v }));
    case 'weight_kg':
      return wrap(parseWeightKg(text), (v) => ({ t: 'number', v }));
    case 'volume_cbm':
      return wrap(parseVolumeCbm(text), (v) => ({ t: 'number', v }));
    case 'currency':
      return wrap(parseCurrency(text), (v) => ({ t: 'code', v }));
    case 'date':
      return wrap(parseDate(text, ctx.dateOrder), (v) => ({ t: 'date', v }));
    case 'datetime':
      return wrap(parseDateTime(text, ctx.dateOrder), (v) => ({ t: 'datetime', v }));
    case 'container_no':
      return wrap(parseContainerNo(text), (v) => ({ t: 'code', v }));
    case 'hs_code':
      return wrap(parseHsCode(text), (v) => ({ t: 'code', v }));
  }
}
