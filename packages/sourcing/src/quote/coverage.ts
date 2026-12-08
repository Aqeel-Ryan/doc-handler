import type { Coverage } from '../contracts.ts';
import { CURRENCIES } from './currencies.ts';

/** What a person sees when the partner said nothing about where the rate stops: the data stays null, and the lane is taken as asked. Web and compare use this one text. */
export const COVERAGE_NOT_STATED_TEXT = 'Coverage not stated (taken as the lane asked)';

/**
 * Where the partner's rate stops, and how the cargo goes, from the partner's OWN WORDS only. Nothing is inferred from the mode, the lane or the Incoterm:
 * a mail that does not say it leaves coverage and routing null.
 */

const PLACE = String.raw`([A-Z][A-Za-z'’-]*(?:\.[A-Za-z]+)*(?:[ \t]+[A-Z][A-Za-z'’-]*(?:\.[A-Za-z]+)*){0,3})`;
const NOT_PLACE = /^(?:The|This|That|Our|Your|Please|Rate|Rates|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|January|February|March|April|June|July|August|September|October|November|December|Further|Notice|Email|Mail|Phone|Whatsapp|Link|Portal|Weekly|Daily|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i;

const kindOfPlace = (place: string): 'port' | 'airport' | 'door' | null =>
  /\bairport\b|\bapt\b/i.test(place) ? 'airport' : /\b(?:port|terminal|harbou?r|cfs|cy|icd)\b/i.test(place) ? 'port' : /\b(?:door|warehouse|factory|premises|site|plant)\b/i.test(place) ? 'door' : null;

const placeOf = (raw: string | undefined): string | null => {
  const p = (raw ?? '').trim().replace(/[.,;:]+$/, '');
  // "up to QAR 5,000,000" (a signature's insured amount) is a sum of money, not a place
  return p && /^[A-Z]/.test(p) && !NOT_PLACE.test(p) && !CURRENCIES.includes(p.split(/\s+/)[0]!) ? p.slice(0, 80) : null;
};

/** A word matched in any case, spelled out, so a regex that also holds a capitalised place need not be case-insensitive. */
const ci = (w: string): string => w.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`).replace(/ /g, '\\s+');
type Kind = 'port' | 'airport' | 'door';
interface Rule { re: RegExp; from?: Kind; to?: Kind; place?: number; placeKind?: boolean }
/** "delivery to Doha" followed by "is not included" is the opposite of a delivery place. */
const NOT_BEFORE_PLACE = String.raw`(?![^.\n]{0,30}\b(?:not\s+(?:included|covered)|excluded)\b)`;

/** "up to Jebel Ali only": a place, then "only". */
const PLACE_ONLY = new RegExp(String.raw`\b(?:${ci('up to')}|${ci('valid to')}|${ci('valid up to')}|${ci('until')}|${ci('till')}|${ci('to')})[ \t]+${PLACE}[ \t]+${ci('only')}\b`);
// The first rule that finds its words fills what it states; a later rule only fills what is still open.
const RULES: Rule[] = [
  { re: /\bdoor[\s-]*to[\s-]*door\b|\bD2D\b|\bdoor\s*\/\s*door\b/i, from: 'door', to: 'door' },
  { re: /\bairport[\s-]*to[\s-]*airport\b|\bA2A\b|\bairport\s*\/\s*airport\b/i, from: 'airport', to: 'airport' },
  { re: /\bport[\s-]*to[\s-]*port\b|\bP2P\b|\bCY\s*[/-]\s*CY\b|\bCY\s+to\s+CY\b|\bCFS\s*[/-]\s*CFS\b|\bCFS\s+to\s+CFS\b/i, from: 'port', to: 'port' },
  { re: /من\s+الباب\s+إلى\s+الباب/, from: 'door', to: 'door' },
  { re: /من\s+مطار\s+إلى\s+مطار/, from: 'airport', to: 'airport' },
  { re: /من\s+ميناء\s+إلى\s+ميناء/, from: 'port', to: 'port' },
  { re: /(?<!غير\s)(?<!غير\s\s)شامل\s+التوصيل/, to: 'door' },
  // "rate valid to Jebel Ali only": the rate stops at that port. (Case-insensitive keywords are spelled out by ci(): the place must keep its capitals.)
  { re: new RegExp(String.raw`\b${ci('rates?')}\s+(?:${ci('is')}\s+|${ci('are')}\s+)?${ci('valid')}\s+(?:${ci('to')}|${ci('up to')}|${ci('until')}|${ci('till')})\s+${PLACE}\s+${ci('only')}\b`), to: 'port', place: 1, placeKind: true },
  { re: PLACE_ONLY, to: 'port', place: 1, placeKind: true },
  { re: new RegExp(String.raw`\b(?:${ci('excluding')}|${ci('excl')}\.?|${ci('not including')}|${ci('not incl')}\.?|${ci('exclusive of')}|${ci('without')})\s+(?:${ci('the')}\s+)?(?:${ci('inland')}|${ci('trucking')}|${ci('haulage')}|${ci('local delivery')}|${ci('delivery')}|${ci('onward delivery')}|${ci('onward carriage')}|${ci('last-mile')})(?:\s+(?:${ci('haulage')}|${ci('trucking')}|${ci('transport')}|${ci('delivery')}|${ci('charges?')}))?(?:\s+(?:${ci('to')}|${ci('at')}|${ci('beyond')})\s+${PLACE})?`), to: 'port', place: 1 },
  { re: new RegExp(String.raw`\bDAP[ \t]+${PLACE}`), to: 'door', place: 1, placeKind: true },
  { re: new RegExp(String.raw`\b(?:${ci('delivered')}|${ci('delivery')}|${ci('door delivery')}|${ci('final delivery')})[ \t]+(?:${ci('to')}[ \t]+|${ci('at')}[ \t]+)?${PLACE}${NOT_BEFORE_PLACE}`), to: 'door', place: 1, placeKind: true },
  { re: new RegExp(String.raw`\b${ci('to')}[ \t]+${PLACE}[ \t]+${ci('door')}\b`), to: 'door', place: 1, placeKind: true },
  // Limiting words that name no separate place: "port to port only", "CY only", "ميناء ... فقط", "غير شامل التوصيل". The port is where the rate stops.
  { re: /\bCY\s+only\b|\bCFS\s+only\b/i, to: 'port' },
  { re: /\bport[\s-]*to[\s-]*port\s+only\b/i, from: 'port', to: 'port' },
  { re: /حتى\s+(?:ميناء\s+)?[\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+){0,2}\s+فقط/, to: 'port' },
  { re: /غير\s+شامل(?:ة)?\s+(?:ال)?(?:توصيل|تسليم)|لا\s+يشمل\s+(?:ال)?(?:توصيل|تسليم)/, to: 'port' },
  { re: /\bto[\s-]door\b/i, to: 'door' },
  { re: /\bex[\s-]*works\s+pick-?\s*up\b|\bEXW\s+pick-?\s*up\b|\bpick-?\s*up\s+(?:at|from)\s+(?:the\s+)?(?:shipper'?s?|supplier'?s?)\s+(?:door|warehouse|premises|factory)/i, from: 'door' },
  { re: new RegExp(String.raw`\b(?:${ci('until')}|${ci('up')}\s+${ci('to')}|${ci('up')}\s+${ci('until')})\s+${PLACE}`), place: 1, placeKind: true },
];

/** The partner's OWN words that the rate stops before the destination. Nothing else sets `limited` (no place alone, no mode, no Incoterm does). */
const LIMITING: RegExp[] = [
  PLACE_ONLY,
  new RegExp(String.raw`\b(?:${ci('excluding')}|${ci('excl')}\.?|${ci('not including')}|${ci('not incl')}\.?|${ci('exclusive of')}|${ci('without')})\s+(?:${ci('the')}\s+)?(?:${ci('inland')}|${ci('trucking')}|${ci('haulage')}|${ci('local delivery')}|${ci('delivery')}|${ci('onward delivery')}|${ci('onward carriage')}|${ci('last-mile')})`),
  /\b(?:inland|onward|final|local|door)\s+(?:delivery|haulage|trucking|carriage)\b[^.\n]{0,40}\b(?:not\s+(?:included|covered)|excluded)\b/i,
  /\bport[\s-]*to[\s-]*port\s+only\b|\bP2P\s+only\b|\b(?:CY|CFS)\s+only\b/i,
  // round 3.4: "Delivery not included", "delivery to Doha is excluded" (a delivery order fee is not a delivery). Never across a comma or a semicolon: "Delivery included, duties not
  // included" names another thing as not included.
  /\bdelivery(?!\s+order)\b[^.,;\n]{0,30}\b(?:not\s+(?:included|covered)|excluded)\b/i,
  // round 3.4: "airport to airport only" is the air form of "port to port only"
  /\bairport[\s-]*to[\s-]*airport\s+only\b|\bA2A\s+only\b/i,
  /(?:حتى|لغاية)\s+(?:ميناء\s+|منفذ\s+|مطار\s+)?[\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+){0,2}\s+فقط/,
  /غير\s+شامل(?:ة)?\s+(?:ال)?(?:توصيل|تسليم)|لا\s+يشمل\s+(?:ال)?(?:توصيل|تسليم)/,
  // round 3.4: "لا يشمل التخليص الجمركي ولا التوصيل" / "... والتوصيل": the delivery is excluded further on in the same clause. The words between never cross a comma ("،"), a full stop
  // or a word joined by "و" ("لا يشمل التخليص، السعر شامل التوصيل" and "لا يشمل التخليص والسعر شامل التوصيل" exclude the clearance only); "و" / "ولا" may lead the delivery word itself.
  /(?:لا\s+يشمل|غير\s+شامل(?:ة)?)(?:\s+(?!و)[^\s.,،;؛\n]+){0,6}?\s+(?:و?لا\s+|و)?(?:ال)?(?:توصيل|تسليم)/,
];
/** Does the text hold a limiting phrase of the partner's own? */
export const limitedSaid = (text: string): boolean => LIMITING.some((re) => re.test(text));

/** The line of the text that holds the partner's limiting words (trimmed), or null: the words a person is shown beside a stop-short reading. */
export function limitingLine(text: string): string | null {
  for (const line of text.split('\n')) if (LIMITING.some((re) => re.test(line))) return line.trim().replace(/\s+/g, ' ').slice(0, 200);
  return null;
}

/**
 * Round 3.4: a person's correction of a quote's coverage never drops the partner's limiting words. When the reading before was `limited`, the corrected coverage stays `limited`
 * (an empty correction keeps the limit and the words it came from), so the comparison still treats the rate as stopping short (quoting compare/coverage.ts).
 * NOT USED (round 3.4 W3 review): wiring it into correctQuote (change D) was reverted, a person's correction stores what they set. Kept for the owner's proposal (COVERAGE-EFFECT.md).
 */
export function keepLimited(before: Coverage | null | undefined, next: Coverage | null | undefined): Coverage | null {
  if (before?.limited !== true) return next ?? null;
  if (!next) return { from: null, to: null, covers_to: null, text: before.text ?? null, limited: true };
  return { ...next, text: next.text ?? before.text ?? null, limited: true };
}

// ── Proposal C (owner, round 4.0): where a LIMITED rate ends ──
// The place is taken from "<place> only" ("port to port, Jebel Ali only") or from the end of a route the partner writes in the same sentence as limiting words of a kind of place
// ("SIN to DOH, airport to airport only"). It is used ONLY to say where a rate that already stops short stops (`limited` stays true): it never makes a reading reach the destination.
const KIND_END = /(?:[ \t]+(?:port|airport|apt|terminal|harbou?r|seaport|cy|cfs|icd))+$/i;
const NUMBER_WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million lakh';
const NOT_LIMIT_PLACE = new Set(`${NUMBER_WORDS} port airport door terminal cy cfs icd p2p a2a d2d fcl lcl ftl ltl air sea ocean road rate rates price prices offer valid validity cash all in freight cargo shipment our your the this that only total amount net prepaid collect transit local inland delivery`.split(' '));
const LATIN_WORD = String.raw`[A-Z][A-Za-z'’-]*`;
const BEFORE_ONLY = new RegExp(String.raw`((?:${LATIN_WORD}[ \t]+){0,3}${LATIN_WORD})((?:[ \t]+(?:port|airport|terminal|CY|CFS))?)[ \t]+[Oo]nly\b`, 'g');
const ROUTE = new RegExp(String.raw`\b((?:${LATIN_WORD}[ \t]+){0,2}${LATIN_WORD})[ \t]*(?:[Tt][Oo]|-|–|—|→|>)[ \t]*((?:${LATIN_WORD}[ \t]+){0,2}${LATIN_WORD})`, 'g');
const LIMITED_KIND = /\bairport[\s-]*to[\s-]*airport\s+only\b|\bA2A\s+only\b|\bport[\s-]*to[\s-]*port\s+only\b|\bP2P\s+only\b|\b(?:CY|CFS)\s+only\b/i;
const EXCLUDING = /\b(?:excl\w*|not\s+(?:included|covered|including)|without|except)\b/i;

/** A name that can be a place where a rate ends: Latin script, not a kind of place, a number word, a currency, a country or a word that is never a place. Stored as the name ("DOH airport" → "DOH"). */
function limitPlaceName(raw: string, countries: ReadonlySet<string>): string | null {
  const name = raw.trim().replace(KIND_END, '').trim();
  if (!name || !/^[A-Za-z][A-Za-z'’ .-]*$/.test(name)) return null;
  const words = name.toLowerCase().split(/\s+/);
  if (words.some((w) => NOT_LIMIT_PLACE.has(w)) || CURRENCIES.includes(name.split(/\s+/)[0]!.toUpperCase()) || NOT_PLACE.test(name) || countries.has(name.toLowerCase())) return null;
  return name.slice(0, 80);
}

/**
 * Proposal C: the place a LIMITED rate stops at, from the partner's own words. The caller asks only when the mail holds limiting words (`limitedSaid`). "<place> only" counts when the
 * place opens its clause or follows to / up to / till / until / at ("port to port, Jebel Ali only"; not "valid for Hapag Lloyd only"); a route end counts only in a sentence with
 * "airport to airport only", "port to port only" or "CY only". Never a clause that excludes something ("Excl. delivery to Doha" names what is NOT covered). Null when there is no such place.
 * `countries`: lower-case country names, which are not a place a rate stops at.
 */
export function limitPlaceOf(text: string, countries: ReadonlySet<string> = new Set()): string | null {
  // sentences: a full stop after "Excl", "incl", "approx" or "No" is an abbreviation, not the end of the sentence ("Excl. delivery to Doha only" stays one clause that excludes)
  const sentences = text.split(/\n+|(?<=[a-z)])(?<!\b(?:[Ee]xcl|[Ii]ncl|[Aa]pprox|[Nn]o|[Ee]tc|vs))[.!?](?=\s)/);
  for (const s of sentences) {
    const clauses = s.split(/[,;]/);
    for (const c of clauses) {
      if (EXCLUDING.test(c)) continue;
      for (const m of c.matchAll(BEFORE_ONLY)) {
        const before = c.slice(0, m.index).trim();
        if (before && !/\b(?:to|up to|till|until|at)$/i.test(before)) continue;
        const p = limitPlaceName(m[1]!, countries);
        if (p) return p;
      }
    }
    // the end of a route written in the same sentence as "airport to airport only" / "port to port only" / "CY only"
    if (!LIMITED_KIND.test(s)) continue;
    for (const c of clauses) {
      if (EXCLUDING.test(c)) continue;
      let end: string | null = null;
      for (const m of c.matchAll(ROUTE)) { const from = limitPlaceName(m[1]!, countries), to = limitPlaceName(m[2]!, countries); if (from && to) end = to; }
      if (end) return end;
    }
  }
  return null;
}

/** The partner's own words about where the rate starts and stops. Null when the text does not say. `limited: true` only from their limiting words. */
export function coverageSaid(text: string): Coverage | null {
  let from: Kind | null = null;
  let to: Kind | null = null;
  let coversTo: string | null = null;
  const phrases: string[] = [];
  for (const r of RULES) {
    for (const m of text.matchAll(new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : `${r.re.flags}g`))) {
      const place = r.place ? placeOf(m[r.place]) : null;
      if (r.placeKind && !place) continue; // "until further notice", "up to 30 days": not a place, so not a coverage
      let toHere: Kind | null = r.to ?? null;
      if (r.placeKind) { const k = kindOfPlace(place!); toHere = r.to ? (k ?? r.to) : k; }
      const addFrom: Kind | null = r.from && !from ? r.from : null;
      const addTo: Kind | null = toHere && !to ? toHere : null;
      const addPlace: string | null = place && !coversTo ? place : null;
      if (!addFrom && !addTo && !addPlace) break;
      if (addFrom) from = addFrom;
      if (addTo) to = addTo;
      if (addPlace) coversTo = addPlace;
      phrases.push(m[0].trim().replace(/\s+/g, ' '));
      break;
    }
  }
  if (!from && !to && !coversTo) return null;
  return { from, to, covers_to: coversTo, text: phrases.join('; ').slice(0, 200), ...(limitedSaid(text) ? { limited: true } : {}) };
}

const VIA = /\b(?:[Vv]ia|[Vv]\/[Aa]|[Tt]\/[Ss](?:\s+(?:at|in|via))?|[Tt]rans-?ship(?:ment|ped)?(?:\s+(?:at|in|via))?|[Cc]onnecting (?:at|in|via))[ \t]*[:-]?[ \t]*([A-Z][A-Za-z]+(?:[ \t]+[A-Z][A-Za-z]+){0,2})/;
const NOT_A_PORT = /^(?:The|This|Our|Your|Weekly|Daily|Email|Mail|Phone|Whatsapp|Link|Portal|Reply|Return)$/i;

/** The routing a partner states: "via Jebel Ali", "T/S at Salalah", "transhipment Jebel Ali" is via a hub; "direct service" or "direct sailing" is direct. Nothing said, nothing recorded. */
export function routingSaid(text: string): { routing: 'direct' | 'via_hub'; via_port: string | null } | null {
  const via = VIA.exec(text);
  if (via && !NOT_A_PORT.test(via[1]!.split(/\s+/)[0]!) && !NOT_A_PORT.test(via[1]!)) return { routing: 'via_hub', via_port: via[1]!.trim().slice(0, 100) };
  if (/(?<!\bnot\s)(?<!\bno\s)\bdirect\s+(?:service|sailing|vessel|ship|call|transit|flight|route|routing|truck|delivery)\b|\bno\s+trans-?s?hip(?:ment)?\b|\b(?:routing|service|transit|sailing|flight)\s*[:-]\s*direct\b|\bnon-?stop\b/i.test(text)
    || /(?:شحن|رحلة|خدمة|إبحار)\s+مباشر(?:ة)?/.test(text)) return { routing: 'direct', via_port: null };
  return null;
}
