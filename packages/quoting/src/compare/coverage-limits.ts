import { AR_PLACES } from '@spot/intake';
import { arWord, COUNTRY_CODES, foldAr, fullKey, limitingWords, type PortResolver } from '@spot/kernel';
import { samePlace } from './coverage.ts';

/**
 * Why the coverage dialog must NOT pre-answer "Yes": the partner's own sentence has a limiting word, or names a place that is neither the lane's destination nor its origin.
 * PURE. It judges nothing about the rate: it only says "a person must read this sentence". The word list is the owner's (English and Arabic); it is not widened to catch particular mails.
 */

export { foldAr, limitingWords };

/** One end of the lane: its names as the RFQ and the reference table write them, and its locode. */
export interface PlaceSide { names: string[]; locode: string | null }

// words that are written with a capital in a mail and are also (somewhere in the world) a place name, or are never a place
const NOT_PLACES = new Set(('the our your their we you this that these it rate rates price valid validity delivery delivered destination origin side inland local door port airport terminal warehouse factory premises site plant border city zone free ' +
  'only until till from to at via ex of and or for with per all any not no customs clearance handling charges freight ocean sea air road truck trailer container service direct transit time days weeks subject account consignee shipper ' +
  'usd eur gbp aed qar sar cny omr kwd bhd inr jpy cif cfr cpt cip dap dat dpu ddp exw fca fob fas thc pol pod cy cfs icd lcl fcl ftl ltl eta etd please dear sir regards best thanks ' +
  'jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday notice further').split(' '));
const BEFORE = new Set(['to', 'at', 'till', 'until', 'upto', 'via', 'ex', 'from', 'delivered', 'delivery', 'dap', 'dat', 'dpu', 'ddp', 'cif', 'cfr', 'cpt', 'cip', 'fob', 'exw', 'fca', 'border', '-', '–', '—', '→', '>']);
const AFTER = new Set(['port', 'airport', 'border', 'only', 'cy', 'door', 'terminal', '-', '–', '—', '→']);
const AR_BEFORE = new Set(['الي', 'حتي', 'لغايه', 'في', 'من', 'ميناء', 'مطار', 'منفذ']);

const countryName = (s: string): boolean => Object.hasOwn(COUNTRY_CODES, s.toLowerCase());

/** Is it a place the resolver knows (in any mode), by one place or by a name several places have? The locodes when it is exactly one. */
function placeKnown(r: PortResolver, name: string): { codes: string[] } | null {
  const codes: string[] = [];
  let seen = false;
  for (const mode of ['sea', 'air', 'road'] as const) {
    const x = r.resolve(name, null, mode);
    if (x.status === 'known') { codes.push(x.code); seen = true; }
    else if (x.status === 'uncertain' && (x.reason === 'ambiguous' || x.reason === 'no_airport')) seen = true;
  }
  return seen ? { codes } : null;
}

const isSide = (said: string, codes: string[], side: PlaceSide): boolean =>
  samePlace(said, [...side.names, ...(side.locode ? [side.locode] : [])]) || side.names.some((n) => !!fullKey(n) && fullKey(n) === fullKey(said)) || (!!side.locode && codes.includes(side.locode));

/**
 * The places the text names that are NOT the lane's destination and NOT its origin. What is looked at, and nothing else:
 *   - Latin script: one to four capitalised words that follow to/at/via/ex/from/delivery/an Incoterm/a dash (or "port of"), or are followed by port/airport/border/only/CY/door/terminal/a dash,
 *     and that the place resolver knows (reference names and the company's aliases). Three capital letters count only on an air lane, as an airport code. Countries are not places here.
 *   - Arabic script: a name from the list of Arabic place names used to read RFQs, or words after إلى/حتى/من/ميناء/مطار/منفذ that the resolver knows (a company alias).
 * A place written any other way is not detected.
 */
export function otherPlaces(text: string, o: { resolver: PortResolver; mode: string; dest: PlaceSide; origin: PlaceSide }): string[] {
  const out = new Set<string>();
  const consider = (said: string, codes: string[]) => { if (!isSide(said, codes, o.dest) && !isSide(said, codes, o.origin)) out.add(said); };

  const t = text.match(/\p{L}[\p{L}\p{M}'’]*|\d+|[^\s\p{L}\d]/gu) ?? [];
  const low = (i: number) => (t[i] ?? '').toLowerCase();
  const capital = (i: number) => /^[A-Z]/.test(t[i] ?? '');
  for (let i = 0; i < t.length; i++) {
    if (!capital(i) || NOT_PLACES.has(low(i)) && !(low(i) === 'port' && capital(i + 1))) continue;
    for (let len = 4; len >= 1; len--) {
      if (i + len > t.length || !Array.from({ length: len }, (_, k) => capital(i + k)).every(Boolean)) continue;
      const said = t.slice(i, i + len).join(' ');
      if (countryName(said)) { i += len - 1; break; }
      const marked = BEFORE.has(low(i - 1)) || (low(i - 1) === 'of' && ['port', 'airport'].includes(low(i - 2))) || AFTER.has(low(i + len));
      if (!marked && !(len > 1 && /\b(?:Port|Airport)\b/i.test(said))) continue;
      let known: { codes: string[] } | null = null;
      if (len === 1 && /^[A-Z]{3}$/.test(said)) {
        const hits = o.mode === 'AIR' ? o.resolver.byAirportCode(said) : [];
        known = hits.length ? { codes: hits.map((h) => h.code) } : null;
      } else if (said.length > 2) known = placeKnown(o.resolver, said);
      if (!known) continue;
      consider(said, known.codes);
      i += len - 1;
      break;
    }
  }

  let ar = foldAr(text);
  for (const [name, english] of [...AR_PLACES].sort((a, b) => b[0].length - a[0].length)) {
    const re = new RegExp(arWord(foldAr(name).replace(/^ال/, '')).source, 'gu');
    if (!re.test(ar)) continue;
    const codes = placeKnown(o.resolver, english)?.codes ?? [];
    // the Arabic spelling itself may be how the RFQ writes the place
    if (!isSide(name, codes, o.dest) && !isSide(name, codes, o.origin)) consider(english, codes);
    ar = ar.replace(re, ' | ');
  }
  const words = text.match(/[؀-ۿ]+|[^\s؀-ۿ]+/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    if (!AR_BEFORE.has(foldAr(words[i]!).replace(/^[وف]/, ''))) continue;
    for (let len = 3; len >= 1; len--) {
      const said = words.slice(i + 1, i + 1 + len).join(' ').replace(/[،؛.]+$/, '');
      const known = said && /[؀-ۿ]/.test(said) ? placeKnown(o.resolver, said) : null;
      if (known) { consider(said, known.codes); break; }
    }
  }
  return [...out];
}
