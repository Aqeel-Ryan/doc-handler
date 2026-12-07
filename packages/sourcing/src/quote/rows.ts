import { arabicContainerTypes, plainDigits, routeText } from '@spot/intake';
import type { QuotePlace, QuoteReaderContext } from '../contracts.ts';
import { currenciesIn, squashText, unitsIn } from './ground.ts';

/**
 * TABLES. Pure. Two things a rate sheet needs: a currency or unit stated in a column header or caption counts for the cells under it, and the one row that is
 * about the lane that was asked (origin, destination and equipment) can be told from the others. Nothing here guesses: a place that does not match by code or by name is not a match.
 */

// ── a header or caption above a row of a text table ──
const MAX_LINE = 120;
/** A line that reads as a row or header of a table, not as prose. */
const tabular = (l: string) => l.length <= MAX_LINE && !/[.!?؟]$/.test(l.trim()) && (/\t|\||\S {2,}\S/.test(l.trim()) || l.trim().split(/\s+/).length <= 10);
/** A line that holds a figure that could be an amount: container sizes and years are not. */
const hasAmount = (l: string) => /\d{2,}|\d[.,]\d/.test(plainDigits(l).replace(/\b(?:20|40|45)\s*['’]?\s*(?:ft|gp|dc|dv|hc|hq|st|std|rf)?\b|\b20\d\d\b/gi, ' '));

/** A ruled line of a text table ("--------", "=====", "+----+"). */
const RULE_LINE = /^[\s\-=_*+|.]{3,}$/;

/** The header and caption lines above a table row, nearest first (at most two: header, caption). Empty when the line is not in a table. */
function headersOfLine(lines: string[], i: number): string[] {
  if (!tabular(lines[i]!)) return [];
  let j = i - 1;
  // the rows above it, and (round 3.4) a ruled line between the rows and their total ("-------" over "TOTAL 2,700")
  while (j >= 0 && lines[j]!.trim() && tabular(lines[j]!) && (hasAmount(lines[j]!) || RULE_LINE.test(lines[j]!))) j--;
  const out: string[] = [];
  let blanks = 0;
  for (; j >= 0 && out.length < 2; j--) {
    const l = lines[j]!.trim();
    if (!l) { if (++blanks > 1) break; continue; }
    if (l.length > MAX_LINE || /[.!?؟]$/.test(l) || hasAmount(l)) break;
    out.push(l);
  }
  return out;
}

/**
 * For a sentence copied from a TEXT table: the nearest header or caption line above it that states a currency, and the nearest that states a unit, joined.
 * Where the sentence appears more than once, every place must have the same headers, or there is none.
 */
export function headerAbove(text: string, evidence: string): string | null {
  const e = squashText(evidence).replace(/[\s.,;:]+$/, '');
  if (e.length < 3) return null;
  const lines = text.split('\n');
  const found = new Set<string>();
  lines.forEach((l, i) => {
    if (!squashText(l).includes(e)) return;
    const hs = headersOfLine(lines, i);
    const picked = [hs.find((h) => currenciesIn(h).size > 0), hs.find((h) => unitsIn(h).size > 0)].filter((h): h is string => !!h);
    found.add([...new Set(picked)].join(' | '));
  });
  return found.size === 1 ? [...found][0]! || null : null;
}

// ── the row of the asked lane ──
/** A place name reduced for comparing: Arabic names to English, "port", "airport" and brackets out. */
export const placeKey = (s: string): string => squashText(routeText(s.replace(/\([^)]*\)/g, ' ')))
  .replace(/\b(?:port|of|airport|international|intl|seaport)\b|ميناء|مطار/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The written place is the lane's place: the same resolved code, or (where the written one does not resolve) the same name. */
export function placeMatches(written: string, place: QuotePlace | undefined, codeOf?: (w: string) => string | null): boolean {
  if (!place || !written.trim()) return false;
  const code = codeOf?.(written.trim()) ?? null;
  if (code && place.locode) return code === place.locode;
  const key = placeKey(written);
  return !!key && place.names.some((n) => placeKey(n) === key);
}

/** "40 ft HQ", "40'HC" and "40HC" are one size and kind; "20GP", "20DC" and "20ft standard" another. null when the words are not a container size AND kind. */
export function containerKind(s: string): string | null {
  const arabic = arabicContainerTypes(s);   // "حاويه 40 قدم هاي كيوب"
  if (arabic.size) return arabic.size === 1 ? [...arabic][0]! : null;
  const m = /^(?:1x)?(20|40|45)(?:ft|feet|foot)?(gp|dc|dv|std|st|sd|standard|dry|highcube|hc|hq|rf|reefer|ot|fr)(?:container)?s?$/.exec(plainDigits(s).toLowerCase().replace(/['’\s.-]/g, ''));
  if (!m) return null;
  const k = m[2]!;
  return `${m[1]}${/^(hc|hq|highcube)$/.test(k) ? 'HC' : /^(rf|reefer)$/.test(k) ? 'RF' : /^(ot|fr)$/.test(k) ? k.toUpperCase() : 'GP'}`;
}

const words = (s: string) => plainDigits(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The row's equipment is what was asked. FCL: the same container size and kind. Road: the same truck type. Air and LCL: a row is not told apart by equipment. */
export function equipmentMatches(rowEquipment: string, lane: QuoteReaderContext['lane']): boolean {
  const eq = lane.equipment;
  if (lane.mode === 'FCL') { const want = typeof eq.container_type === 'string' ? containerKind(eq.container_type) : null; return !!want && containerKind(rowEquipment) === want; }
  if (lane.mode === 'FTL' || lane.mode === 'LTL') {
    const want = typeof eq.truck_type === 'string' ? words(eq.truck_type) : '';
    return want ? words(rowEquipment) === want : lane.mode === 'LTL';
  }
  return true;
}

export interface RowKey { row_origin: string; row_destination: string; row_equipment: string }
/** Origin, destination and equipment of the row are those of the asked lane. Without the lane's places nothing matches. */
export function rowMatches(row: RowKey, ctx: QuoteReaderContext): boolean {
  const p = ctx.places;
  return !!p && placeMatches(row.row_origin, p.origin, p.codeOf) && placeMatches(row.row_destination, p.destination, p.codeOf) && equipmentMatches(row.row_equipment, ctx.lane);
}
