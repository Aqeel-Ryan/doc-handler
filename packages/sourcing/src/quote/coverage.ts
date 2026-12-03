import type { Coverage } from '../contracts.ts';

/**
 * Where the partner's rate stops, and how the cargo goes, from the partner's OWN WORDS only. Nothing is inferred from the mode, the lane or the Incoterm:
 * a mail that does not say it leaves coverage and routing null.
 */

const PLACE = String.raw`([A-Z][A-Za-z'’.-]+(?:[ \t]+[A-Z][A-Za-z'’.-]+){0,3})`;
const NOT_PLACE = /^(?:The|This|That|Our|Your|Please|Rate|Rates|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|January|February|March|April|June|July|August|September|October|November|December|Further|Notice|Email|Mail|Phone|Whatsapp|Link|Portal|Weekly|Daily|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i;

const kindOfPlace = (place: string): 'port' | 'airport' | 'door' | null =>
  /\bairport\b|\bapt\b/i.test(place) ? 'airport' : /\b(?:port|terminal|harbou?r|cfs|cy|icd)\b/i.test(place) ? 'port' : /\b(?:door|warehouse|factory|premises|site|plant)\b/i.test(place) ? 'door' : null;

const placeOf = (raw: string | undefined): string | null => {
  const p = (raw ?? '').trim().replace(/[.,;:]+$/, '');
  return p && /^[A-Z]/.test(p) && !NOT_PLACE.test(p) ? p.slice(0, 80) : null;
};

/** A word matched in any case, spelled out, so a regex that also holds a capitalised place need not be case-insensitive. */
const ci = (w: string): string => w.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`).replace(/ /g, '\\s+');
type Kind = 'port' | 'airport' | 'door';
interface Rule { re: RegExp; from?: Kind; to?: Kind; place?: number; placeKind?: boolean }

// The first rule that finds its words fills what it states; a later rule only fills what is still open.
const RULES: Rule[] = [
  { re: /\bdoor[\s-]*to[\s-]*door\b|\bD2D\b|\bdoor\s*\/\s*door\b/i, from: 'door', to: 'door' },
  { re: /\bairport[\s-]*to[\s-]*airport\b|\bA2A\b|\bairport\s*\/\s*airport\b/i, from: 'airport', to: 'airport' },
  { re: /\bport[\s-]*to[\s-]*port\b|\bP2P\b|\bCY\s*[/-]\s*CY\b|\bCY\s+to\s+CY\b|\bCFS\s*[/-]\s*CFS\b|\bCFS\s+to\s+CFS\b/i, from: 'port', to: 'port' },
  { re: /من\s+الباب\s+إلى\s+الباب/, from: 'door', to: 'door' },
  { re: /من\s+مطار\s+إلى\s+مطار/, from: 'airport', to: 'airport' },
  { re: /من\s+ميناء\s+إلى\s+ميناء/, from: 'port', to: 'port' },
  { re: /شامل\s+التوصيل/, to: 'door' },
  // "rate valid to Jebel Ali only": the rate stops at that port. (Case-insensitive keywords are spelled out by ci(): the place must keep its capitals.)
  { re: new RegExp(String.raw`\b${ci('rates?')}\s+(?:${ci('is')}\s+|${ci('are')}\s+)?${ci('valid')}\s+(?:${ci('to')}|${ci('up to')}|${ci('until')}|${ci('till')})\s+${PLACE}\s+${ci('only')}\b`), to: 'port', place: 1, placeKind: true },
  { re: new RegExp(String.raw`\b(?:${ci('excluding')}|${ci('excl')}\.?|${ci('not including')}|${ci('not incl')}\.?|${ci('exclusive of')}|${ci('without')})\s+(?:${ci('the')}\s+)?(?:${ci('inland')}|${ci('trucking')}|${ci('haulage')}|${ci('local delivery')}|${ci('delivery')}|${ci('onward delivery')}|${ci('onward carriage')}|${ci('last-mile')})(?:\s+(?:${ci('haulage')}|${ci('trucking')}|${ci('transport')}|${ci('delivery')}|${ci('charges?')}))?(?:\s+(?:${ci('to')}|${ci('at')}|${ci('beyond')})\s+${PLACE})?`), to: 'port', place: 1 },
  { re: new RegExp(String.raw`\bDAP[ \t]+${PLACE}`), to: 'door', place: 1, placeKind: true },
  { re: new RegExp(String.raw`\b${ci('delivered')}\s+${ci('to')}\s+${PLACE}|\b${ci('delivery')}\s+${ci('to')}\s+${PLACE}`), to: 'door', place: 1, placeKind: true },
  { re: /\bto[\s-]door\b/i, to: 'door' },
  { re: /\bex[\s-]*works\s+pick-?\s*up\b|\bEXW\s+pick-?\s*up\b|\bpick-?\s*up\s+(?:at|from)\s+(?:the\s+)?(?:shipper'?s?|supplier'?s?)\s+(?:door|warehouse|premises|factory)/i, from: 'door' },
  { re: new RegExp(String.raw`\b(?:${ci('until')}|${ci('up')}\s+${ci('to')}|${ci('up')}\s+${ci('until')})\s+${PLACE}`), place: 1, placeKind: true },
];

/** The partner's own words about where the rate starts and stops. Null when the text does not say. */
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
  return { from, to, covers_to: coversTo, text: phrases.join('; ').slice(0, 200) };
}

const VIA = /\b(?:[Vv]ia|[Vv]\/[Aa]|[Tt]\/[Ss](?:\s+(?:at|in|via))?|[Tt]rans-?ship(?:ment|ped)?(?:\s+(?:at|in|via))?|[Cc]onnecting (?:at|in|via))[ \t]*[:-]?[ \t]*([A-Z][A-Za-z]+(?:[ \t]+[A-Z][A-Za-z]+){0,2})/;
const NOT_A_PORT = /^(?:The|This|Our|Your|Weekly|Daily|Email|Mail|Phone|Whatsapp|Link|Portal|Reply|Return)$/i;

/** The routing a partner states: "via Jebel Ali", "T/S at Salalah", "transhipment Jebel Ali" is via a hub; "direct service" or "direct sailing" is direct. Nothing said, nothing recorded. */
export function routingSaid(text: string): { routing: 'direct' | 'via_hub'; via_port: string | null } | null {
  const via = VIA.exec(text);
  if (via && !NOT_A_PORT.test(via[1]!.split(/\s+/)[0]!) && !NOT_A_PORT.test(via[1]!)) return { routing: 'via_hub', via_port: via[1]!.trim().slice(0, 100) };
  if (/(?<!\bnot\s)(?<!\bno\s)\bdirect\s+(?:service|sailing|vessel|ship|call|transit|flight|route|routing|truck|delivery)\b|\bno\s+trans-?ship(?:ment)?\b|\b(?:routing|service|transit|sailing|flight)\s*[:-]\s*direct\b|\bnon-?stop\b/i.test(text)
    || /(?:شحن|رحلة|خدمة|إبحار)\s+مباشر(?:ة)?/.test(text)) return { routing: 'direct', via_port: null };
  return null;
}
