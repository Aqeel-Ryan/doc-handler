/**
 * Format validators per critical field (model routing, D-54). A failure is a "failed sanity check": it is a routing trigger (`failed_check`) for the
 * stronger model and it keeps the value out of auto-apply (capped at CHECK_FAILED_CAP) unless the value passes after escalation.
 *
 * These are checks of FORM, not of what is allowed: a container's ISO 6346 check digit, a reference's plausible shape, a date inside a plausible
 * range, a positive amount or weight within a generous sanity bound, a currency code. The bounds (CHECK_BOUNDS) are sanity limits to catch a misread
 * digit or a swapped unit, not rules about cargo or price; they are ESTIMATED, uncalibrated. Nothing here invents a customs rule or a tariff.
 *
 * Also: the SAME value in two different fields (a container number in the bill-of-lading field, a booking number copied into the B/L field) is the
 * commonest confident mistake on a scan, so both fields are flagged.
 */
import { checkContainerNumber, type NormalisedValue } from '@marsa/kernel';
import type { FieldCandidate } from './postprocess.ts';

export const CHECK_PREFIX = 'check failed: ';
/** A field whose check still fails after escalation never reaches auto-apply. */
export const CHECK_FAILED_CAP = 0.9;

/** Sanity bounds, ESTIMATED. Wide on purpose: they catch a misread digit group, not an unusual shipment. */
export const CHECK_BOUNDS = {
  weightKg: { min: 0, max: 50_000_000 },
  volumeCbm: { min: 0, max: 1_000_000 },
  money: { min: -1_000_000_000_000, max: 1_000_000_000_000 },
  packages: { min: 1, max: 100_000_000 },
  year: { min: 2000, max: 2060 },
} as const;

/** Common trade currencies (ISO 4217). Used only to catch a near miss of one of them ("USO", "EUP"), never to reject an unlisted code: the list is partial. */
const KNOWN_CURRENCIES = ['AED', 'AUD', 'BHD', 'CAD', 'CHF', 'CNY', 'DKK', 'EGP', 'EUR', 'GBP', 'HKD', 'INR', 'JOD', 'JPY', 'KRW', 'KWD', 'LKR', 'MYR', 'NOK', 'NZD', 'OMR', 'PKR', 'PLN', 'QAR', 'RUB', 'SAR', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'VND', 'ZAR'];
const editDistanceOne = (a: string, b: string) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1;

const squash = (s: string) => s.toUpperCase().replace(/[\s\-./]/g, '');

/** The failure reason for one value, or null when it passes (or there is no check for this field). */
export function checkValue(path: string, type: string, raw: string, norm: NormalisedValue | null): string | null {
  const text = raw.trim();
  if (!text) return null;
  const num = norm?.t === 'number' ? norm.v : null;
  switch (type) {
    case 'container_no': {
      const r = checkContainerNumber(text);
      if (r.ok) return null;
      return r.reason === 'check_digit' ? `container ${r.number}: ISO 6346 check digit should be ${r.expected}` : r.reason === 'category' ? `container ${r.number}: the fourth letter is not U, J, Z or R` : `container "${text}": not 4 letters and 7 digits`;
    }
    case 'reference': {
      if (!/^refs\.(bl_no|booking_no|document_no)$/.test(path.replace(/\[\d+\]/g, ''))) return null;
      const s = squash(text);
      const range = path === 'refs.booking_no' ? [5, 24] : [6, 28];
      if (s.length < range[0]! || s.length > range[1]!) return `reference "${text}": ${s.length} characters, expected ${range[0]} to ${range[1]}`;
      if (!/^[A-Z0-9_]+$/.test(s)) return `reference "${text}": has characters a reference does not carry`;
      if (!/\d/.test(s)) return `reference "${text}": no digit`;
      if (/^(.)\1+$/.test(s)) return `reference "${text}": one character repeated`;
      // A valid container number in a B/L or booking field is the commonest confident mistake on a scan (the container line read as the B/L line).
      if (path !== 'refs.document_no' && checkContainerNumber(s).ok) return `reference "${text}" is a valid container number (ISO 6346), not a ${path === 'refs.booking_no' ? 'booking' : 'B/L'} number`;
      return null;
    }
    case 'date': case 'datetime': {
      const d = norm?.t === 'date' ? norm.v : norm?.t === 'datetime' ? norm.v.date : null;
      if (!d) return `date "${text}": cannot be read as a date`;
      const y = Number(d.slice(0, 4));
      if (y < CHECK_BOUNDS.year.min || y > CHECK_BOUNDS.year.max) return `date "${text}": year ${y} is outside ${CHECK_BOUNDS.year.min} to ${CHECK_BOUNDS.year.max}`;
      return null;
    }
    case 'weight_kg':
      if (num === null) return `weight "${text}": cannot be read as a weight`;
      return num <= CHECK_BOUNDS.weightKg.min || num > CHECK_BOUNDS.weightKg.max ? `weight ${num} kg: outside a plausible range` : null;
    case 'volume_cbm':
      if (num === null) return `volume "${text}": cannot be read as a volume`;
      return num <= CHECK_BOUNDS.volumeCbm.min || num > CHECK_BOUNDS.volumeCbm.max ? `volume ${num} CBM: outside a plausible range` : null;
    case 'money': {
      if (num === null) return `amount "${text}": cannot be read as an amount`;
      if (num < CHECK_BOUNDS.money.min || num > CHECK_BOUNDS.money.max) return `amount ${num}: outside a plausible range`;
      const dp = (String(num).split('.')[1] ?? '').length;
      return dp > 3 ? `amount ${num}: more than 3 decimal places` : null;
    }
    case 'integer':
      if (!/(^|\.)package_count$/.test(path)) return null;
      if (num === null) return `count "${text}": cannot be read as a count`;
      return num < CHECK_BOUNDS.packages.min || num > CHECK_BOUNDS.packages.max || !Number.isInteger(num) ? `count ${num}: not a plausible whole number of packages` : null;
    case 'currency': {
      const code = norm?.t === 'code' ? norm.v : null;
      if (!code) return `currency "${text}": no three-letter code`;
      if (KNOWN_CURRENCIES.includes(code)) return null;
      const near = KNOWN_CURRENCIES.find((k) => editDistanceOne(k, code));
      return near ? `currency ${code}: one character from ${near}` : null;
    }
    default: return null;
  }
}

/** Which two fields may legitimately carry the same value. A document's own number is often its B/L or booking number, so it is exempt. */
const sameValueKind = (c: FieldCandidate): 'container' | 'bl' | 'booking' | null => {
  const p = c.path.replace(/\[\d+\]/g, '');
  if (c.type === 'container_no') return 'container';
  if (p === 'refs.bl_no') return 'bl';
  if (p === 'refs.booking_no') return 'booking';
  return null;
};

/** The same value in two different fields: both are flagged (we cannot tell which one is wrong). Returns path -> reason. */
export function duplicatedAcrossFields(cands: readonly FieldCandidate[]): Map<string, string> {
  const seen = new Map<string, FieldCandidate[]>();
  for (const c of cands) {
    const k = sameValueKind(c);
    const v = squash(c.raw);
    if (!k || v.length < 6) continue;
    seen.set(v, [...(seen.get(v) ?? []), c]);
  }
  const out = new Map<string, string>();
  for (const group of seen.values()) {
    const kinds = new Set(group.map((c) => sameValueKind(c)));
    if (kinds.size < 2) continue;
    for (const c of group) out.set(c.path, `the same value "${c.raw.trim()}" is also in ${group.filter((o) => sameValueKind(o) !== sameValueKind(c)).map((o) => o.path).join(', ')}`);
  }
  return out;
}

/**
 * Runs every check on the candidates, IN PLACE and idempotently (earlier "check failed" reasons are replaced), and caps a failing field at
 * CHECK_FAILED_CAP. Returns the paths that fail. Call it after the first read and again after escalation: a value the stronger model corrected
 * then passes, one it confirmed unchanged stays capped.
 */
export function applyChecks(cands: FieldCandidate[]): string[] {
  const dup = duplicatedAcrossFields(cands);
  const failed: string[] = [];
  for (const c of cands) {
    c.reasons = c.reasons.filter((r) => !r.startsWith(CHECK_PREFIX));
    const why = checkValue(c.path, c.type, c.raw, c.norm) ?? dup.get(c.path) ?? null;
    if (!why) continue;
    c.reasons.push(CHECK_PREFIX + why);
    if (c.confidence > CHECK_FAILED_CAP) c.confidence = CHECK_FAILED_CAP;
    failed.push(c.path);
  }
  return failed;
}
