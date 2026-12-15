import { COUNTRY_CODES, portModeOfLane, type PortResolver } from '@spot/kernel';
import { squash } from './ground.ts';
import { plainDigits } from './text.ts';
import type { Mode, ReadPlace } from './types.ts';

/** Arabic names of places, to their English name. The spellings people use vary; one that is not here stays as written for a person to confirm. Not a rule or a rate. */
export const AR_PLACES: Array<[string, string]> = [
  ['جبل علي', 'Jebel Ali'], ['أبو ظبي', 'Abu Dhabi'], ['ابو ظبي', 'Abu Dhabi'], ['رأس لفان', 'Ras Laffan'], ['ميناء حمد', 'Hamad'], ['حمد', 'Hamad'], ['مسيعيد', 'Mesaieed'], ['الدوحة', 'Doha'], ['دبي', 'Dubai'],
  ['الشارقة', 'Sharjah'], ['خليفة', 'Khalifa Port'], ['جدة', 'Jeddah'], ['الدمام', 'Dammam'], ['الرياض', 'Riyadh'], ['صلالة', 'Salalah'], ['صحار', 'Sohar'], ['مسقط', 'Muscat'], ['الكويت', 'Kuwait'], ['البحرين', 'Bahrain'], ['بوسان', 'Busan'],
  ['إنتشون', 'Incheon'], ['انتشون', 'Incheon'], ['إنشون', 'Incheon'], ['انشون', 'Incheon'], ['شنغهاي', 'Shanghai'], ['نينغبو', 'Ningbo'], ['يانتيان', 'Yantian'], ['شنتشن', 'Shenzhen'], ['تشينغداو', 'Qingdao'],
  ['طوكيو', 'Tokyo'], ['يوكوهاما', 'Yokohama'], ['كوبي', 'Kobe'], ['مومباي', 'Mumbai'], ['موندرا', 'Mundra'], ['اسطنبول', 'Istanbul'], ['إسطنبول', 'Istanbul'], ['مرسين', 'Mersin'], ['هامبورغ', 'Hamburg'],
  ['روتردام', 'Rotterdam'], ['أنتويرب', 'Antwerp'], ['سنغافورة', 'Singapore'], ['كراتشي', 'Karachi'], ['ممباسا', 'Mombasa'], ['كولومبو', 'Colombo'], ['تشيناي', 'Chennai'],
];

/** For finding the route: airport words and IATA brackets out, Arabic place names and "من ... إلى" turned into English, so the English route readers see one shape. */
export function routeText(t: string): string {
  let x = plainDigits(t).replace(/\b(?:international|intl)\s+airport\b|\bairport\b|\bairfield\b|مطار/gi, ' ');
  for (const [ar, en] of [...AR_PLACES].sort((a, b) => b[0].length - a[0].length)) x = x.split(ar).join(` ${en} `);
  return x.replace(/(^|\s)من(?=\s)/g, ' from').replace(/(^|\s)(?:إلى|الى|إلي)(?=\s)/g, ' to').replace(/[ \t]{2,}/g, ' ');
}
const arabicToEnglish = (t: string): string => routeText(t).replace(/\s+/g, ' ').trim();

const STOP_WORDS = 'for by via with and then on at in ready cargo goods commodity please pls kindly thanks thank regards best incoterm fob cif exw cfr cpt cip dap dpu ddp fca fas weight wt gross each approx approximately about total volume vol cbm kg kgs ton tons tonnes container containers fcl lcl ftl ltl air sea truck trucks pallet pallets pcs pieces contact urgent asap if as per need needed required from ex to the our your we i رجاء الوزن البضاعة الحجم مع';
const STOP = new RegExp(String.raw`\s(?:${STOP_WORDS.split(' ').join('|')})(?=\s|$|[,;])`, 'i');
const REQUEST_WORDS = new Set('please pls kindly quote quotation rfq rate rates need needs want hi hello dear sir madam we our for the a an'.split(' '));
const NOT_A_PLACE = /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|now|the|our|your|my|us|me|you|them)$/i;

const countryPrefix = (s: string): string | null => {
  const w = s.trim().replace(/[.;]+$/, '').split(/\s+/);
  for (let k = Math.min(3, w.length); k >= 1; k--) { const c = w.slice(0, k).join(' '); if (COUNTRY_CODES[c.toLowerCase()] || (k === 1 && /^[A-Z]{2}$/.test(c) && Object.values(COUNTRY_CODES).includes(c))) return c; }
  return null;
};

/** The place at the start of `s`: up to a stop word, a digit or punctuation, a country after a comma kept ("Busan, South Korea"). At most five words. */
export function cutPlace(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  const head = flat.split(/ ; |[;.()[\]?!:]|،|؛| [-–] |->|→/)[0] ?? '';
  const parts = head.split(',').map((x) => x.trim());
  let place = parts[0] ?? '';
  const stop = STOP.exec(` ${place}`);
  if (stop) place = ` ${place}`.slice(0, stop.index).trim();
  else if (parts[1]) {
    if (countryPrefix(place) === place) {
      const locality = cutPlace(parts[1]);
      if (locality) place += `, ${locality}`;
    } else {
      const country = countryPrefix(parts[1]);
      if (country) place += `, ${country}`;
    }
  }
  const words = place.split(/\s+/).filter(Boolean);
  const digit = words.findIndex((w, i) => i > 0 && /^\d/.test(w));
  const cut = words.slice(0, digit > 0 ? digit : 5).join(' ');
  // round 5.4 (P5): an airport code written right after the place ("Shanghai (PVG)") is kept with it: the code names the airport, the city's name alone names its sea row
  const code = cut && cut === place && !parts[1] ? new RegExp(`^${cut.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(\\s*([A-Z]{3})\\s*\\)`).exec(flat)?.[1] : null;
  return code ? `${cut} (${code})` : cut;
}

const modes = ['sea', 'air', 'road'] as const;
type Status = 'known' | 'name' | 'none';
/** How well the resolver knows a name in ANY mode: known place, a name that names several places, or nothing. Used only to tell a place from other words. */
function standing(r: PortResolver, s: string): Status {
  let seen = false;
  for (const m of modes) {
    const x = r.resolve(s, null, m);
    if (x.status === 'known') return 'known';
    if (x.status === 'uncertain' && (x.reason === 'ambiguous' || x.reason === 'no_airport')) seen = true;
  }
  return seen ? 'name' : 'none';
}

const PORTISH = new Set(['port', 'terminal', 'seaport', 'airport', 'harbour', 'harbor', 'city', 'ميناء']);
/**
 * The longest start of `s` the resolver knows, or knows by name (a name that names several places stays whole: "Doha port"). A filler word such as "port"
 * is kept in the text when the shorter name would have dropped it: "Hamad port" is written down as "Hamad port", never silently turned into "Hamad".
 */
export function placeAfter(s: string, r: PortResolver): string {
  const cut = cutPlace(s);
  const words = cut.split(/\s+/).filter(Boolean);
  const countryFirst = words[0]?.endsWith(',') && r.countryOf(words[0].slice(0, -1));
  for (const want of ['known', 'name'] as const) {
    for (let k = words.length; k >= (countryFirst ? 2 : 1); k--) {
      const c = words.slice(0, k).join(' ').replace(/,$/, '');
      if (standing(r, c) === want || (want === 'name' && standing(r, c) === 'known')) {
        let end = k;
        // the airport code written after the name stays with it ("Shanghai (PVG)"): the city's name alone would name its sea row
        while (end < words.length && (PORTISH.has(words[end]!.toLowerCase()) || /^\([A-Z]{3}\)$/.test(words[end]!))) end++;
        return words.slice(0, end).join(' ').replace(/,$/, '');
      }
    }
  }
  return cut;
}

/** "Need LCL to Hamad", "Groupage Dammam to Doha", "Air to Doha": the words for the kind of shipment are not part of the place. */
const MODE_WORD = /^(?:lcl|fcl|ftl|ltl|air|sea|road|groupage|consol|consolidation|part|full|freight|cargo|shipment)$/i;
function dropModeWords(s: string): string { const w = s.split(/\s+/).filter(Boolean); while (w.length && MODE_WORD.test(w[0]!)) w.shift(); return w.join(' '); }

const plausible = (s: string) => !!s && !/^\d/.test(s) && !NOT_A_PLACE.test(s.trim()) && s.split(/\s+/).length <= 5 && /\p{L}/u.test(s);

/** Every "from X to Y", "ex X - Y" or "X to Y" in the text, in order. The texts are as written; a name the resolver does not know is still a route when a cue word says so. */
export function findRoutes(raw: string, r: PortResolver): Array<{ from: string; to: string }> {
  const flat = raw.replace(/\n\s*\n/g, ' ; ').replace(/\s+/g, ' ');
  const out: Array<{ from: string; to: string }> = [];
  const add = (fromRaw: string, to: string) => {
    const from = dropModeWords(fromRaw);
    if (!plausible(from) || !plausible(to) || squash(from) === squash(to)) return;
    if (!out.some((o) => squash(o.from) === squash(from) && squash(o.to) === squash(to))) out.push({ from, to });
  };
  // A labelled route is bounded by its own line, even when the next line is a cargo field.
  for (const m of raw.matchAll(/^[ \t]*(?:route|lane)[ \t]*:[ \t]*(.+?)[ \t]*(?:→|->|[ \t]+to[ \t]+|[ \t]+[–-][ \t]+)[ \t]*(.+)$/gim)) {
    add(placeAfter(m[1]!.replace(/^from\s+/i, ''), r), placeAfter(m[2]!, r));
  }
  // "From: Doha (DOH)" and "To: Frankfurt (FRA)" on lines of their own (a list in the mail). A forwarded header ("From: a name <address>") is not a place.
  const labelled = (words: string) => new RegExp(String.raw`^[ \t]*(?:[*•·\-–][ \t]*)?(?:${words})[ \t]*:[ \t]*([^\n@<>]{2,80})$`, 'im').exec(raw)?.[1]?.trim();
  const lf = labelled('from|origin|pol|port of loading'), lt = labelled('to|destination|pod|port of discharge');
  if (lf && lt) { const a = placeAfter(lf, r), b = placeAfter(lt, r); if (standing(r, a) !== 'none' || standing(r, b) !== 'none') add(a, b); }
  for (const m of flat.matchAll(/(?:\bfrom|\bex)\s+(.{1,80}?)\s+(?:to|->|→|–|-|till|until)\s+(?=(.{1,100}))/giu)) {
    add(placeAfter(m[1]!, r), placeAfter(m[2]!, r));
  }
  // "Busan to Hamad": capitalised words either side of "to", and at least one of them a place we know.
  for (const m of flat.matchAll(/(?<![\p{L}\p{N}])((?:\p{Lu}[\p{L}'’-]*\s+){0,3}\p{Lu}[\p{L}'’-]*)\s+(?:to|->|→|–)\s+(?=(\p{Lu}.{0,100}))/gu)) {
    const words = m[1]!.split(/\s+/);
    while (words.length > 1 && REQUEST_WORDS.has(words[0]!.toLowerCase())) words.shift();
    let left = words.join(' ');
    for (let k = words.length; k >= 1; k--) { const c = words.slice(-k).join(' '); if (standing(r, c) === 'known') { left = c; break; } }
    const right = placeAfter(m[2]!, r);
    if (r.countryOf(left) && left.length === 2) continue;
    if (standing(r, left) !== 'none' || standing(r, right) !== 'none') add(left, right);
  }
  return out;
}

/** One place named on its own: "destination Jebel Ali", "port of loading: Busan", "deliver to Doha", "by sea to Jebel Ali". */
export function findSingles(raw: string, r: PortResolver): { origin?: string; destination?: string } {
  const flat = raw.replace(/\n\s*\n/g, ' ; ').replace(/\s+/g, ' ');
  const get = (re: RegExp) => { const m = re.exec(flat); const p = m ? placeAfter(m[1]!, r) : ''; return plausible(p) ? p : undefined; };
  const destination = get(/(?:destination|deliver(?:y|ed)?\s+to|ship(?:ping)?\s+to|port\s+of\s+discharge|discharge\s+port|\bPOD\b|consignee\s+in|going\s+to|by\s+(?:sea|air|road|truck|ocean)\s+to|final\s+destination)\s*(?:is|will\s+be|:|=)?\s*(.{1,100})/i);
  const origin = get(/(?:origin|ship(?:ping)?\s+from|port\s+of\s+loading|(?:loading|load)\s+port|\bPOL\b|pick-?up\s+(?:from|in|at)|loading\s+(?:at|in)|coming\s+from|collect(?:ion)?\s+from)\s*(?:is|will\s+be|:|=)?\s*(.{1,100})/i);
  return { ...(origin ? { origin } : {}), ...(destination ? { destination } : {}) };
}

/** The place as the resolver reads it for the lane's mode (sea for FCL and LCL, air for AIR, road for FTL and LTL; sea while the mode is unknown), with the text kept. */
export function resolvePlace(r: PortResolver, written: string | null | undefined, mode: Mode | null): ReadPlace {
  const text = (written ?? '').trim();
  if (!text) return { status: 'empty', text: '' };
  const pm = mode ? portModeOfLane(mode) : 'sea';
  const tries = [text];
  const bracket = /\(\s*([A-Z]{3}|[A-Z]{2}[A-Z2-9]{3})\s*\)/.exec(text)?.[1];
  const noBracket = text.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  // a code the customer wrote in brackets names the place exactly ("Shanghai (PVG)" is that airport, not the city's row), so it is tried first
  if (bracket && (pm === 'air' || bracket.length === 5)) tries.unshift(bracket);
  if (noBracket && noBracket !== text) tries.push(noBracket);
  if (pm === 'air') { const b = noBracket.replace(/\b(?:international|intl)\b/gi, ' ').replace(/\b(?:airport|airfield|apt)\b/gi, ' ').replace(/\s+/g, ' ').trim(); if (b && !tries.includes(b)) tries.push(b); }
  if (/[؀-ۿ]/.test(text)) { const e = arabicToEnglish(text); if (e && !tries.includes(e)) tries.push(e); }
  const results = tries.map((t) => r.resolve(t, null, pm));
  const pick = results.find((x) => x.status === 'known') ?? results.find((x) => x.status === 'uncertain' && x.reason === 'ambiguous') ?? results.find((x) => x.status === 'uncertain' && x.suggestions.length) ?? results[0]!;
  return { ...pick, text };
}
