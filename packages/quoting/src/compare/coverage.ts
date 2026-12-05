import type { Coverage } from '@spot/sourcing';

/** The lane's destination as the RFQ names it, and what the UN/LOCODE table says about it. */
export interface DestinationFacts { locode: string | null; names: string[]; mode: string; /** the table's function flags for the destination; null = not known */ functions: string | null;
  /** True when this is the end of a lane that is not the last of the RFQ (lane 1 of two): a rate that stops where the lane ends is complete for that lane. Absent or false: the final destination. */ interLane?: boolean }

const STOP_WORDS = new Set(['port', 'the', 'of', 'international', 'airport', 'terminal', 'harbour', 'harbor', 'city', 'and', 'free', 'zone', 'seaport', 'inland', 'container', 'depot']);
const words = (s: string): string[] => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^bgn\/pcgn\d+\s*-\s*/, '').split(/[^a-z0-9]+/).filter((w) => w && !STOP_WORDS.has(w));
const EXCLUDES_DELIVERY = /\b(?:not|no|excl\w*|without)\b[^.]{0,30}\b(?:deliver\w*|door|inland|haulage|trucking|final destination)\b|\b(?:deliver\w*|door)\b[^.]{0,20}\b(?:not (?:included|covered)|excluded|extra)\b/i;

/** Does a place written by the partner name the same place as one of the RFQ's names for it? Word by word, case and accents ignored. */
export function samePlace(said: string, names: string[]): boolean {
  const a = words(said);
  if (!a.length) return false;
  return names.some((n) => { const b = words(n); return b.length > 0 && (a.every((w) => b.includes(w)) || b.every((w) => a.includes(w))); });
}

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
  if (cov.covers_to && cov.covers_to.trim() && !samePlace(cov.covers_to, [...dest.names, ...(dest.locode ? [dest.locode] : [])])) {
    return { text: `The rate stops at ${cov.covers_to.trim()}, short of ${where}.`, params: { stops: cov.covers_to.trim(), dest: where } };
  }
  if (cov.text && EXCLUDES_DELIVERY.test(cov.text)) return { text: `The partner says delivery is not covered (“${cov.text.trim()}”), so the rate stops short of ${where}.`, params: { said: cov.text.trim(), dest: where } };
  // the partner called the rate limited (a person or the reader marked it): it stops short, whatever else it says
  // A limiting word that names the end of a lane that is NOT the last ("up to Jebel Ali only" on a lane 1 that ends at Jebel Ali) is that lane's end, not a stop short of it. Limiting words
  // with no place, or with another place, still stop short; so does a limited rate on the final destination (a single lane, or the last lane), and "delivery not included" above.
  const limitsAtOwnEnd = dest.interLane === true && !!cov.covers_to?.trim() && samePlace(cov.covers_to, [...dest.names, ...(dest.locode ? [dest.locode] : [])]);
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
