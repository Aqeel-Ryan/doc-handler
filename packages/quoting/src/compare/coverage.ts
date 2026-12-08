import type { Coverage } from '@spot/sourcing';
import { COUNTRY_CODES, fullKey } from '@spot/kernel';

/** The lane's destination as the RFQ names it, and what the UN/LOCODE table says about it. */
export interface DestinationFacts { locode: string | null; names: string[]; mode: string; /** the table's function flags for the destination; null = not known */ functions: string | null;
  /** True when this is the end of a lane that is not the last of the RFQ (lane 1 of two): a rate that stops where the lane ends is complete for that lane. Absent or false: the final destination. */ interLane?: boolean;
  /** The place names a PERSON confirmed (the company's confirmed or typed aliases, and what a person confirmed on this RFQ): fullKey of the words -> UN/LOCODE. A place the partner writes is the destination when its words are one of these and mean the destination's locode. */
  aliases?: ReadonlyMap<string, string> }

/**
 * The words samePlace ignores: ONLY the words that say what kind of place it is (round 4.0 W3 review, B3). Words that name a DIFFERENT place ("free zone", "inland container depot",
 * "city", "international") are kept: "Jebel Ali Free Zone" is not "Jebel Ali", "Dubai Inland Container Depot" is not "Dubai". samePlace's callers (isDestination, coverage-limits isSide,
 * tools/scripts/partner-fields.ts) all use this one list; none needs the wider one.
 */
const KIND_OF_PLACE_WORDS = new Set(['port', 'airport', 'terminal', 'seaport', 'harbour', 'harbor', 'the', 'of']);
const words = (s: string): string[] => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^bgn\/pcgn\d+\s*-\s*/, '').split(/[^a-z0-9]+/).filter((w) => w && !KIND_OF_PLACE_WORDS.has(w));
const EXCLUDES_DELIVERY = /\b(?:not|no|excl\w*|without)\b[^.]{0,30}\b(?:deliver\w*|door|inland|haulage|trucking|final destination)\b|\b(?:deliver\w*|door)\b[^.]{0,20}\b(?:not (?:included|covered)|excluded|extra)\b/i;

/** A trailing ", <country>" ("Doha, Qatar") is not part of the place's name. */
const withoutCountry = (s: string): string => { const parts = s.split(','); return parts.length > 1 && Object.hasOwn(COUNTRY_CODES, parts[parts.length - 1]!.trim().toLowerCase()) ? parts.slice(0, -1).join(',') : s; };
const sameWords = (a: string[], b: string[]): boolean => a.length > 0 && a.length === b.length && a.every((w) => b.includes(w)) && b.every((w) => a.includes(w));
/** The names one written place stands for: "Doha (Hamad Port)" is written for Doha and for Hamad Port (each whole); anything else is itself. */
const variants = (s: string): string[] => { const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(s.trim()); return m && m[1]!.trim() ? [m[1]!, m[2]!] : [s]; };

/**
 * Does a place written by the partner name the same place as one of the RFQ's names for it? EXACTLY (owner, round 4.0): the same words once normalised (case, accents, the words
 * "port", "airport", "terminal", "seaport", "harbour", "the", "of" and a trailing ", <country>" ignored; "Doha (Hamad Port)" is written for each of its two names), or through an alias a PERSON confirmed (`o.aliases`, fullKey -> locode) that means `o.locode`.
 * Never by a part of the name: "Dubai" is not "Dubai Industrial City", and "Jebel Ali" is not "Jebel Ali, Dubai".
 */
export function samePlace(said: string, names: string[], o: { aliases?: ReadonlyMap<string, string>; locode?: string | null } = {}): boolean {
  const saidNames = variants(said).map((v) => words(withoutCountry(v))).filter((a) => a.length > 0);
  if (!saidNames.length) return false;
  if (names.some((n) => variants(n).some((v) => { const b = words(withoutCountry(v)); return saidNames.some((a) => sameWords(a, b)); }))) return true;
  const code = o.aliases?.get(fullKey(said)) ?? null;
  return !!code && !!o.locode && code === o.locode;
}
/** Is a place the partner writes the lane's destination (its names, its locode, or an alias a person confirmed for that locode)? */
export const isDestination = (said: string, dest: DestinationFacts): boolean => samePlace(said, [...dest.names, ...(dest.locode ? [dest.locode] : [])], { aliases: dest.aliases, locode: dest.locode });

export interface StopsShort { text: string; params: Record<string, string> }

/**
 * Does the rate stop short of the RFQ's destination? Uses ONLY what the coverage says (it is never inferred): a null coverage says nothing and is no judgement. One lane:
 *   - it names a place it covers to ("covers_to") that is not the RFQ's destination;
 *   - the text excludes delivery ("delivery not included");
 *   - a sea rate that ends at "port" while the RFQ's destination is not a port (or an air rate to "airport" where it is not an airport).
 */
export function stopsShort(cov: Coverage | null, dest: DestinationFacts): StopsShort | null {
  if (!cov) return null;
  const where = dest.names.find((n) => n.trim()) ?? dest.locode ?? 'the destination';
  if (cov.covers_to && cov.covers_to.trim() && !isDestination(cov.covers_to, dest)) {
    return { text: `The rate stops at ${cov.covers_to.trim()}, short of ${where}.`, params: { stops: cov.covers_to.trim(), dest: where } };
  }
  if (cov.text && EXCLUDES_DELIVERY.test(cov.text)) return { text: `The partner says delivery is not covered (“${cov.text.trim()}”), so the rate stops short of ${where}.`, params: { said: cov.text.trim(), dest: where } };
  // the partner called the rate limited (a person or the reader marked it): it stops short, whatever else it says
  // A limiting word that names the end of a lane that is NOT the last ("up to Jebel Ali only" on a lane 1 that ends at Jebel Ali) is that lane's end, not a stop short of it. Limiting words
  // with no place, or with another place, still stop short; so does a limited rate on the final destination (a single lane, or the last lane), and "delivery not included" above.
  // A place proposal C supplied from the limiting words (covers_to_from 'limit_words') is never the lane's own end: C may only make a rate read as stopping short (round 4.0 W3 review).
  const limitsAtOwnEnd = dest.interLane === true && cov.covers_to_from !== 'limit_words' && !!cov.covers_to?.trim() && isDestination(cov.covers_to, dest);
  if (cov.limited === true && !limitsAtOwnEnd) {
    return cov.text && cov.text.trim()
      ? { text: `The partner says the rate is limited (“${cov.text.trim()}”), so it stops short of ${where}.`, params: { limited: '1', said: cov.text.trim(), dest: where } }
      : { text: `The partner says the rate is limited, so it stops short of ${where}.`, params: { limited: '1', dest: where } };
  }
  if (dest.functions) {
    const isPort = dest.functions[0] === '1', isAirport = dest.functions[3] === '4';
    if (cov.to === 'port' && ['FCL', 'LCL'].includes(dest.mode) && !isPort) return { text: `The rate ends at the port, and ${where} is not a port.`, params: { dest: where, kind: 'port' } };
    if (cov.to === 'airport' && dest.mode === 'AIR' && !isAirport) return { text: `The rate ends at the airport, and ${where} is not an airport.`, params: { dest: where, kind: 'airport' } };
  }
  return null;
}

/**
 * Does the coverage reading say the partner's rate REACHES the destination (owner, round 4.0: our tariff never fills a destination the partner's price already covers)? Only what the coverage says:
 * a door end ("door to door", "DAP Doha"), or the destination named as where it is delivered with no port or airport end. Never a limited rate, never one that stops short (stopsShort), never a
 * rate that ends at a port or an airport (the port's own destination charges are not in a port-to-port rate), never a coverage that says nothing.
 */
export function reachesDestination(cov: Coverage | null | undefined, dest: DestinationFacts): boolean {
  if (!cov || cov.limited === true || stopsShort(cov, dest)) return false;
  if (cov.to === 'door') return true;
  return !!cov.covers_to?.trim() && cov.to !== 'port' && cov.to !== 'airport' && isDestination(cov.covers_to, dest);
}
