import { FREE_MAIL_DOMAINS, placeholderClass, type PlaceholderClass } from '@spot/kernel';
import { CLASS_PRIORITY, insertKey, kindOfAddress, kindOfDomain, newNode, type Dictionary, type Entry, type NameClass, type TrieNode } from './dictionary.ts';
import { foldKey, isArabicToken, plainDigitsSameLength, tokenize, type Tok } from './fold.ts';
import { AR_LEGAL_ABBR, AR_LEGAL_PREFIX, AR_LEGAL_SUFFIX, BUSINESS_CUE, CARRIERS, CLOSING_LINE, COMMON, CURRENCIES, EQUIPMENT, INCOTERMS, LEGAL_FORM_LATIN, LINE_GREETINGS, LINE_LABELS, MONTHS, NAME_CONNECTORS, NAME_STOP, PHONE_WORDS_EXTRA, PRODUCT, SALUTATION, STRONG_LEGAL, UNITS } from './words.ts';

/**
 * Shield one text (NAME-SHIELD.md sections 3 and 5): every email address, the known counterparties' bare domains, phone numbers, and the names of the company's records
 * (plus this text's own sender display names, labelled parties, and names after a salutation or in the signature) are replaced by placeholders that carry the kind code
 * decided from the records and nothing else (NAME-SHIELD.md 16): CUSTOMER_1, CUSTOMER_PERSON_1, CUSTOMER_EMAIL_1, PARTNER_1, PARTNER_EMAIL_1, OWN_COMPANY_1, COLLEAGUE_1,
 * COLLEAGUE_EMAIL_1, OUTSIDE_1 (a party), OUTSIDE_PERSON_1, OUTSIDE_EMAIL_1, OUTSIDE_PHONE_1, OUTSIDE_DOMAIN_1 ..., numbered per class in the order they first appear.
 * A sender's display name takes the kind of the sender's address; a name found only by a cue (a salutation, the signature) is OUTSIDE_PERSON. The same input always gives the same output
 * (the cassette key is the hash of the shielded text). The mapping placeholder -> the FIRST written form lives in the returned object only: the gateway keeps it for one call.
 * Never hidden: ports and places, cargo words, units, currencies, Incoterms, references, dates, figures, "MARSA Spot" (they decide the readers' answers).
 * Round 4.0 (NAME-SHIELD.md "[4.0, 8 Dec]"): a company not in the records is hidden by its legal-form words (OUTSIDE unless the records know it), every domain or URL is
 * hidden (OUTSIDE_DOMAIN unless its record or our own domains say otherwise), a local number after a phone word is a phone, and the digits of ids (UUIDs, references,
 * container numbers, HS codes, booking and B/L numbers) and of amounts (with a currency or a unit, or with thousands separators) are never inside a placeholder.
 */
/** The shield cannot hide a text cleanly: the caller refuses the call (the gateway: 'shield_error'; the local image step: the call is refused). Never caught inside the shield. */
export class ShieldError extends Error { constructor(message: string) { super(`name shield: ${message}`); this.name = 'ShieldError'; } }

export type ShieldRule = 'names' | 'emails' | 'phones' | 'domains' | 'sender' | 'parties' | 'cues' | 'companies' | 'none';
export const ALL_RULES: readonly ShieldRule[] = ['names', 'emails', 'phones', 'domains', 'sender', 'parties', 'cues', 'companies'];
export type ShieldClass = PlaceholderClass;

export interface Shielded {
  text: string;
  /** placeholder -> the written form it stands for (the first one seen). */
  mapping: Map<string, string>;
  /** Placeholders issued per class (counts only: safe to log). */
  counts: Partial<Record<ShieldClass, number>>;
  /** Round 4.1 (decision 70): where each hidden item is in the INPUT text, with its class, in order. The local image step blacks out the OCR words under these. */
  spans: Array<{ start: number; end: number; cls: ShieldClass; /** the placeholder written for it (round 4.1: also inside the image's black box) */ ph: string; /** what it stands for (a record's id, or the text's own key): round 4.1 */ entity: string }>;
}

interface Span { start: number; end: number; cls: ShieldClass; entity: string }

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const UNIT_AFTER = /^\s*(?:kg|kgs|kilos?|tons?|tonnes?|mt|cbm|m3|cm|mm|pcs|pallets?|cartons?|usd|aed|qar|sar|eur|days?)\b/i;
// a dot inside a number only alone ("4412.3456"): "… 3456. 18 pallets" ends the number at the sentence's end (round 4.0)
const PHONE_INTL = /(?<![\w+])(?:\+|00)[ \t]?\d(?:(?:[ \t()/-]{0,2}|\.)\d){6,16}(?!\d)/g;
const PHONE_WORD = String.raw`(?:(?<![\p{L}])(?:tel|telephone|phone|ph|mob|mobile|cell|whatsapp|wa|direct|fax|landline|hotline|${PHONE_WORDS_EXTRA})(?![\p{L}])\.?|(?<![\p{L}\p{N}])[TMPF](?=[ \t]*:)|هاتف|الهاتف|جوال|الجوال|موبايل|الموبايل|واتساب|الواتساب|تلفون|التلفون)`;
const PHONE_NUMBER = String.raw`\+?\d(?:(?:[ \t()/-]{0,2}|\.)\d){5,16}`;
export const PHONE_CUE = new RegExp(String.raw`${PHONE_WORD}(?:[ \t]*[/&][ \t]*${PHONE_WORD})*[ \t]*(?:no\.?|number|#|nos\.?)?[ \t]*[:.-]?[ \t]*(${PHONE_NUMBER})(?!\d)`, 'giud');
/** A second number after the first one of a phone word: "Tel: 4412 3456 / 5555 1234". */
const PHONE_MORE = new RegExp(String.raw`^[ \t]*(?:[/,;|&]|or|او|أو)[ \t]*(${PHONE_NUMBER})(?!\d)`, 'iu');
const DIGIT_RUN = /(?<![A-Za-z0-9])\+?\d(?:[ \t()./-]?\d){6,16}(?!\d)/g;
const HEADER_NAME = /^[ \t>]*(?:From|To|Cc|Sender|Reply-To)[ \t]*:[ \t]*"?([^"<>\n@]{2,80}?)"?[ \t]*<([^<>\n]+)>/gim;
const PARTY_LINE = /^[ \t>]*(?:[*•·▪●-][ \t]*)?(?:consignee(?:\s+name)?|shipper(?:\s*\/\s*exporter)?|exporter(?:\s*\/\s*shipper)?|notify(?:ing)?(?:\s+party)?(?:\s+name)?|المرسل\s+(?:إليه|اليه)|المستلم|الشاحن|المصدر|الطرف\s+المخطر|الجهة\s+المخطرة|المخطر)[ \t]*(?:[:：=]|[-–—](?=[ \t]))[ \t]*(.+)$/gimu;
const NOT_A_NAME = /^(?:to\s+order.*|to\s+the\s+order.*|same\s+as.*|as\s+(?:per\s+)?(?:above|b\/?l|bl|l\/?c|lc|instructed).*|tb[acd]|to\s+be\s+.*|n\s*\/\s*a|na|nil|none|not\s+.*|unknown|will\s+.*|عند\s+الطلب|لأمر.*|نفس\s+.*|كما\s+.*|لا\s+يوجد|غير\s+.*|سيتم\s+.*)$/iu;
const SALUTE_NAME = /(?<![\p{L}])(?:[Dd]ear|[Hh]i|[Hh]ello|[Aa]ttn|ATTN|[Aa]ttention)[ \t]*:?[ \t]+((?:(?:Mr|Mrs|Ms|Dr|Eng)\.?[ \t]+)?\p{Lu}[\p{L}'’-]+(?:[ \t]+\p{Lu}[\p{L}'’-]+)?)/gu;
const SIGN_NAME = /^[ \t]*(\p{Lu}[\p{L}'’.-]*(?:[ \t]+\p{Lu}[\p{L}'’.-]*){0,3})[ \t]*$/u;
const SIGN_NAME_AR = /^[ \t]*([ء-ي\p{M}ـ]+(?:[ \t]+[ء-ي\p{M}ـ]+){0,3})[ \t]*$/u;
const TITLES = new Set(['mr', 'mrs', 'ms', 'dr', 'eng']);

/**
 * Ids and amounts (round 4.0, the owner's order: "Digits inside ids and amounts are never touched"): no placeholder ever covers a character of one. UUIDs, references
 * (RFQ-2026-0042, PO/2026/118), container numbers (MSCU1234567), HS codes after "HS", the number after a booking, B/L, AWB, invoice, order or reference word, amounts with a
 * currency before or after them or a unit after them, and figures with thousands separators.
 */
const CUR = String.raw`(?:USD|AED|QAR|SAR|OMR|KWD|BHD|EUR|GBP|CNY|RMB|INR|PKR|EGP|JOD|US\$|\$|€|£|ريال|درهم|دولار|ر\.ق|د\.إ)`;
const NUM = String.raw`\d+(?:[,.' ]\d{3})*(?:[.,]\d+)?`;
const UNIT = String.raw`(?:kgs?|kilos?|kilograms?|tons?|tonnes?|mt|cbm|m3|m³|cm|mm|lbs?|pcs|pieces?|pallets?|plts?|cartons?|ctns?|boxes|crates?|drums?|bags?|rolls?|bundles?|teu|feu|days?|%|كجم|كغ|طن)`;
const KEEP_RES: readonly RegExp[] = [
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
  /(?<![\p{L}\p{N}@.])[A-Z]{2,6}[-/]?\d{3,}(?:[-/][A-Z0-9]+)*(?![\p{L}\p{N}@])/gu,
  /(?<![\p{L}\p{N}])[A-Z]{4}[ ]?\d{6}[ -]?\d(?![\p{L}\p{N}])/gu,
  /(?<![\p{L}])(?:HS|H\.S\.)(?:[ \t]*(?:code|no\.?))?[ \t]*[:#.-]?[ \t]*\d{4}(?:[. ]?\d{2}){0,3}(?!\d)/giu,
  /(?<![\p{L}])(?:booking|bkg|b\/l|bl|bol|awb|mawb|hawb|ref|reference|invoice|inv|po|order|job|shipment|container|cntr|seal|quotation|quote|rfq|file|tracking)\.?(?:[ \t]*(?:no\.?|number|#|ref\.?))?[ \t]*[:#.-]?[ \t]*[A-Z]*\d[A-Z0-9/-]{2,}(?![\p{L}\p{N}])/giu,
  new RegExp(String.raw`${CUR}[ \t]?${NUM}`, 'giu'),
  new RegExp(String.raw`(?<![\p{L}\p{N}])${NUM}[ \t]?(?:${CUR}|${UNIT})(?![\p{L}])`, 'giu'),
  /(?<![\d.,])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d,])/g,
];
export function keepSpans(d: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const re of KEEP_RES) for (const m of d.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/**
 * Every domain or URL (round 4.0): "https://…", "www.x.com", "x.com/path", a bare "x.com". With no scheme and no "www." the last label must be a known top-level domain
 * (so "e.g.", "W.L.L.", "invoice.pdf" and "1.5" are never domains). The path goes with it, cut before an id it holds.
 */
const TLDS = new Set(`com net org edu gov mil int info biz io co ai app dev online site store shop tech xyz me tv asia global group email cloud live world today news agency
company trade trading logistics shipping cargo express services solutions center centre network digital media pro name mobi test example invalid
ae qa sa om kw bh eg jo lb iq ir pk in cn hk sg my id th vn ph jp kr tw au nz uk de fr it es nl be ch at se no dk fi pl pt ru tr gr ie us ca mx br ar za ke ng ma tn dz ly sd ye sy ps eu lk bd np tz et gh cy mt`.split(/\s+/));
const DOMAIN_ANY = /(?<![\p{L}\p{N}@._%+/-])(https?:\/\/)?(www\.)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}))(?![\p{L}\p{N}_@-]|\.[\p{L}\p{N}])((?:\/|\?|#)[^\s<>"'`]*)?/giu;
/**
 * A bare host (no scheme, no "www.") is a domain only when (round 4.0 W3 review) its last label is a known top-level domain WRITTEN IN LOWER CASE (or the whole host in capitals: "RASHIDI.COM"), the label before it has a letter and at least
 * two characters (one is enough when a path follows: "x.co/path"), and none of its other labels is a place, an Incoterm, currency, unit, equipment code, month or day word. So a full stop
 * with no space after it is never a domain: "to Jeddah.My cargo", "2 x 40HC.In addition", "Monday.Cargo is ready".
 */
function bareDomain(host: string, tld: string, hasPath: boolean, dict: Dictionary): boolean {
  if (!TLDS.has(tld.toLowerCase()) || (tld !== tld.toLowerCase() && host !== host.toUpperCase())) return false;   // "x.com" or "X.COM", never "Jeddah.My"
  const labels = host.toLowerCase().split('.');
  const before = labels.at(-2) ?? '';
  if (before.length < (hasPath ? 1 : 2) || !/[a-z]/.test(before)) return false;
  return !labels.slice(0, -1).some((l) => { const k = foldKey(l).join(' '); return NOT_A_DOMAIN_LABEL.has(l) || NOT_A_DOMAIN_LABEL.has(k) || dict.isPlace(k); });
}
/** Never inside a new company name: Incoterms, currencies, units, equipment codes, months, the product. Mode and vehicle words (sea, ocean, air, road, truck ...) may be ("Hanbit Ocean Agency Co."). */
const NAME_OK_EQUIPMENT = new Set(['air', 'sea', 'road', 'rail', 'ocean', 'dry', 'flat', 'rack', 'open', 'top', 'container', 'containers', 'trailer', 'truck', 'trucks', 'lorry', 'lowbed', 'tanker', 'flatbed', 'reefer']);
const HARD_WORDS = new Set([...INCOTERMS, ...CURRENCIES, ...UNITS, ...EQUIPMENT.filter((w) => !NAME_OK_EQUIPMENT.has(w)), ...MONTHS, ...PRODUCT]);
/** Never a label of a bare domain (bareDomain): the hard words (Incoterms, currencies, units), every equipment word, month and day words. Not the product's own words ("marsa", "spot"): they
 *  are in our own domain (round 4.0 W3 review). */
const NOT_A_DOMAIN_LABEL = new Set<string>([...INCOTERMS, ...CURRENCIES, ...UNITS, ...EQUIPMENT, ...MONTHS]);
const MAX_NAME_WORDS = 5, MAX_AR_NAME_WORDS = 3;
const COMMON_SET = new Set(COMMON);
const LABEL_PREFIX = new RegExp(String.raw`^[ \t>]*(?:[*•·▪●-][ \t]*)?(?:(?:${LINE_LABELS})[ \t]*[:：–-]|(?:${LINE_GREETINGS})[ \t]*[:,]?)[ \t]*$`, 'iu');

/** The separator between two tokens of one name: spaces, a little punctuation, at most one line break. */
const joins = (s: string): boolean => s.length <= 6 && /^[ \t.,&'’/-]*\n?[ \t]*$/.test(s) && !/[.,]\s*\n/.test(s);

function cutName(raw: string): string {
  const head = (raw.split(/[;([|\t]|\s[-–—]\s|\s{3,}/)[0] ?? '').split(/[,،]/)[0] ?? '';
  return head.trim().replace(/[\s,;:،.-]+$/, '').slice(0, 200).trim();
}

export function shieldText(text: string, dict: Dictionary, rules: readonly ShieldRule[] = ALL_RULES): Shielded {
  if (rules.includes('none') || !text) return { text, mapping: new Map(), counts: {}, spans: [] };
  const on = (r: ShieldRule): boolean => rules.includes(r);
  const d = plainDigitsSameLength(text);
  const spans: Span[] = [];
  const taken: Array<[number, number]> = [];
  const free = (s: number, e: number): boolean => !taken.some(([a, b]) => s < b && a < e);
  // ids and amounts: no span but an address may cover one of their characters (an id inside an address is the address's)
  let keep: Array<[number, number]> = [];
  const put = (sp: Span): void => { spans.push(sp); taken.push([sp.start, sp.end]); };
  /**
   * A span that overlaps a kept id or amount. A domain or a phone is not taken (its digits are the id's or the amount's: "ref 0097 4441 2345", "00 1500000 kg"). A NAME (`split`) is
   * never left readable for it (round 4.0 W3 review, N2: dropping it was fail-open): the parts of the name outside the kept spans are hidden, each whole words, with the name's own
   * placeholder, and the id or amount stays as written. When a kept span cuts a word of the name, the parts cannot be hidden cleanly: the call is refused (ShieldError).
   */
  const take = (sp: Span, split = false): boolean => {
    if (sp.end <= sp.start || !free(sp.start, sp.end)) return false;
    const hit = keep.filter(([a, b]) => sp.start < b && a < sp.end).sort((x, y) => x[0] - y[0]);
    if (!hit.length) { put(sp); return true; }
    if (!split) return false;
    const word = (i: number): boolean => /[\p{L}\p{N}\p{M}]/u.test(d.charAt(i));
    for (const [a, b] of hit) {
      if (a > sp.start && word(a - 1) && word(a)) throw new ShieldError('a kept id or amount cuts a word of a name');
      if (b < sp.end && word(b - 1) && word(b)) throw new ShieldError('a kept id or amount cuts a word of a name');
    }
    let at = sp.start, any = false;
    for (const [a, b] of [...hit, [sp.end, sp.end] as [number, number]]) {
      let s0 = at, e0 = Math.min(a, sp.end);
      while (s0 < e0 && !word(s0)) s0++;
      while (e0 > s0 && !word(e0 - 1)) e0--;
      if (e0 > s0 && free(s0, e0)) { put({ ...sp, start: s0, end: e0 }); any = true; }
      at = Math.max(at, b);
    }
    return any;
  };

  // 1. addresses, whole, with their kind (the readers tell ours from a customer's, a partner's or an outsider's)
  const domainsHere = new Set<string>();
  if (on('emails')) for (const m of d.matchAll(EMAIL_RE)) {
    const addr = m[0].toLowerCase(), dom = addr.split('@')[1]!;
    if (!FREE_MAIL_DOMAINS.has(dom)) domainsHere.add(dom);
    take({ start: m.index!, end: m.index! + m[0].length, cls: placeholderClass(kindOfAddress(dict, addr), 'email'), entity: `@${addr}` });
  }
  keep = keepSpans(d).filter(([a, b]) => free(a, b));
  // 2. every domain or URL (round 4.0), with the kind of its record (our own: COLLEAGUE_DOMAIN; a known counterparty's: its kind; any other, a free-mail one too: OUTSIDE);
  // then the bare domains of known counterparties and of the addresses in this text, written in any other way
  if (on('domains')) {
    for (const m of d.matchAll(DOMAIN_ANY)) {
      const [all, scheme, www, host, tld, path] = m as unknown as [string, string | undefined, string | undefined, string, string, string | undefined];
      const dom = host.toLowerCase();
      if (!scheme && !www && !bareDomain(host, tld, !!path, dict)) continue;
      const start = m.index!;
      let end = start + all.length;
      if (path) {
        end -= /[.,;:!?)\]}'"’]*$/.exec(path)![0].length;   // the sentence's own punctuation stays outside
        for (const [a] of keep) if (a > start + all.length - path.length && a < end) end = a;   // an id in the path stays readable
        while (end > start && /[/?#&=._-]/.test(d.charAt(end - 1)) && end > start + all.length - path.length) end--;
      }
      const shown = d.slice(start, end).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
      take({ start, end, cls: placeholderClass(kindOfDomain(dict, dom), 'domain'), entity: `#${shown === dom ? dom : shown}` });
    }
    const all = [...new Set([...dict.domains.keys(), ...domainsHere])].filter((x) => !FREE_MAIL_DOMAINS.has(x)).sort((a, b) => b.length - a.length || a.localeCompare(b));
    for (const dom of all) {
      const re = new RegExp(String.raw`(?<![A-Za-z0-9.@_-])(?:https?:\/\/)?(?:www\.)?${esc(dom)}(?![A-Za-z0-9_-]|\.[A-Za-z0-9])`, 'gi');
      for (const m of d.matchAll(re)) take({ start: m.index!, end: m.index! + m[0].length, cls: placeholderClass(kindOfDomain(dict, dom), 'domain'), entity: `#${dom}` });
    }
  }
  // 3. phone numbers: international form, after a phone word, or a known number (last 8 digits); never a figure with a unit
  if (on('phones')) {
    // never inside an identifier: a UUID (the planner's known-id list holds record ids), a hex id, or a token that goes on with a letter (round 3.3 finish: "…-0000000000a1" was taken for a phone)
    const ids = [...d.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?<![\w])[0-9a-f]*[a-f][0-9a-f]*\d[0-9a-f]*(?![\w])|(?<![\w])[0-9a-f]*\d[0-9a-f]*[a-f][0-9a-f]*(?![\w])/gi)].map((m) => [m.index!, m.index! + m[0].length] as const);
    const phone = (start: number, raw: string, min: number, cued = false) => {
      const end = start + raw.length;
      if (ids.some(([a, b]) => start < b && end > a) || /[A-Za-z]/.test(d.charAt(end))) return;
      const digits = raw.replace(/\D/g, '').replace(/^00/, '');
      // after a phone word a local number's leading zeros are its own digits ("هاتف: 000 0000"), not an international prefix
      const counted = cued ? raw.replace(/\D/g, '').length : digits.length;
      if (counted < min || digits.length > 15 || UNIT_AFTER.test(d.slice(start + raw.length, start + raw.length + 12))) return;
      take({ start, end: start + raw.length, cls: placeholderClass(dict.phones.get(digits.slice(-8)) ?? 'OUTSIDE', 'phone'), entity: `tel:${digits.slice(-9)}` });
    };
    for (const m of d.matchAll(PHONE_INTL)) phone(m.index!, m[0], 8);
    for (const m of d.matchAll(PHONE_CUE)) {
      let [s, e] = m.indices![1]!;
      phone(s, m[1]!, 7, true);
      // more numbers after the same phone word: "Tel: 4412 3456 / 5555 1234"
      for (let more = PHONE_MORE.exec(d.slice(e)); more; more = PHONE_MORE.exec(d.slice(e))) {
        s = e + more.index + more[0].length - more[1]!.length;
        phone(s, more[1]!, 7, true);
        e = s + more[1]!.length;
      }
    }
    if (dict.phones.size) for (const m of d.matchAll(DIGIT_RUN)) { const digits = m[0].replace(/\D/g, ''); if (digits.length >= 8 && dict.phones.has(digits.slice(-8))) phone(m.index!, m[0], 8); }
  }
  // 4. names: the company's records, and this text's own sender names, labelled parties and names after a cue
  const toks = tokenize(text);
  const extras = newNode();
  const addExtra = (name: string, cls: NameClass, kind: string, splitTokens: boolean) => {
    const k = foldKey(name);
    if (!k.length || k.every((t) => COMMON_SET.has(t) || TITLES.has(t) || dict.protected.has(t))) return;
    const entity = `${cls}:~${kind}:${k.join(' ')}`;
    insertKey(extras, k, { cls, entity, first: false }, dict.protected);
    if (splitTokens && k.length > 1) for (const t of k) if (t.length >= 3 && !COMMON_SET.has(t) && !TITLES.has(t) && !dict.protected.has(t) && /\p{L}/u.test(t)) insertKey(extras, [t], { cls, entity, first: false }, dict.protected);
  };
  if (on('sender')) for (const m of text.matchAll(HEADER_NAME)) {
    const addr = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(plainDigitsSameLength(m[2]!))?.[0];
    addExtra(m[1]!.trim(), placeholderClass(addr ? kindOfAddress(dict, addr) : 'OUTSIDE', 'person') as NameClass, 's', true);
  }
  if (on('parties')) for (const m of text.matchAll(PARTY_LINE)) { const n = cutName(m[1] ?? ''); if (n.length >= 2 && /\p{L}/u.test(n) && !NOT_A_NAME.test(n)) addExtra(n, 'OUTSIDE', 'p', false); }
  if (on('companies')) companiesByLegalForm(text, toks, dict, extras);
  const lines = text.split('\n');
  const lineStart: number[] = [];
  { let p = 0; for (const l of lines) { lineStart.push(p); p += l.length + 1; } }
  const signLines = new Set<number>();
  lines.forEach((l, i) => { if (CLOSING_LINE.test(l)) for (let k = i + 1; k <= i + 6 && k < lines.length; k++) signLines.add(k); });
  if (on('cues')) {
    for (const m of text.matchAll(SALUTE_NAME)) addExtra(m[1]!.replace(/^(?:Mr|Mrs|Ms|Dr|Eng)\.?[ \t]+/, ''), 'OUTSIDE_PERSON', 'c', true);
    lines.forEach((l, i) => {
      if (!CLOSING_LINE.test(l)) return;
      for (let k = i + 1; k <= i + 2 && k < lines.length; k++) {
        if (!lines[k]!.trim()) continue;
        const m = SIGN_NAME.exec(lines[k]!) ?? SIGN_NAME_AR.exec(lines[k]!);
        if (m) addExtra(m[1]!, 'OUTSIDE_PERSON', 'c', true);
        break;
      }
    });
  }
  const lineOf = (pos: number): number => { let lo = 0, hi = lineStart.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStart[mid]! <= pos) lo = mid; else hi = mid - 1; } return lo; };
  const cue = (i: number, j: number, start: number): boolean => {
    const next = toks[j + 1], prev = toks[i - 1];
    if (next && joins(text.slice(toks[j]!.end, next.start)) && BUSINESS_CUE.has(next.f)) return true;
    if (prev && /^[ \t.:,]{0,3}$/.test(text.slice(prev.end, toks[i]!.start)) && SALUTATION.has(prev.f)) return true;
    const ln = lineOf(start);
    if (LABEL_PREFIX.test(text.slice(lineStart[ln]!, start))) return true;
    return signLines.has(ln);
  };
  const choose = (entries: Entry[]): { cls: NameClass; entity: string; needsContext: boolean; first: boolean } => {
    const best = Math.min(...entries.map((e) => CLASS_PRIORITY[e.cls]));
    const top = entries.filter((e) => CLASS_PRIORITY[e.cls] === best);
    const ids = [...new Set(top.map((e) => e.entity))];
    return { cls: top[0]!.cls, entity: ids.length === 1 ? ids[0]! : `${top[0]!.cls}:~same:${ids.sort().join('|')}`, needsContext: top.every((e) => e.needsContext), first: top.every((e) => e.first) };
  };
  const scan = (matched: ReadonlySet<string>, commit: boolean): Set<string> => {
    const found = new Set<string>();
    const tries: TrieNode[] = on('names') ? [dict.trie, extras] : [extras];
    let i = 0;
    while (i < toks.length) {
      const t0 = toks[i]!;
      const firsts: Array<{ f: string; start: number }> = [{ f: t0.f, start: t0.start }];
      if (isArabicToken(t0.f) && t0.f.length > 3 && /^[وفبل]/.test(t0.f)) {
        // the clitic letter and any vowel mark on it stay outside the placeholder
        const skip = /^.\p{M}*/u.exec(text.slice(t0.start, t0.end))![0].length;
        firsts.push({ f: t0.f.slice(1), start: t0.start + skip });
      }
      const cands: Array<{ j: number; start: number; entries: Entry[] }> = [];
      for (const trie of tries) for (const first of firsts) {
        let node = trie.next.get(first.f);
        let j = i;
        while (node) {
          if (node.entries.length) cands.push({ j, start: first.start, entries: node.entries });
          const nx = toks[j + 1];
          if (!nx || !joins(text.slice(toks[j]!.end, nx.start))) break;
          node = node.next.get(nx.f);
          j++;
        }
      }
      cands.sort((a, b) => b.j - a.j || a.start - b.start);
      let done = false;
      for (const c of cands) {
        const pick = choose(c.entries);
        // "W.L.L." keeps its last dot inside the placeholder
        const end = toks[c.j]!.end + (toks[c.j]!.f.length === 1 && text[toks[c.j]!.end] === '.' && c.j > i ? 1 : 0);
        const ok = !pick.needsContext || (pick.first ? matched.has(pick.entity) || cue(i, c.j, c.start) : cue(i, c.j, c.start));
        if (!ok || !free(c.start, end)) continue;
        if (!pick.first) found.add(pick.entity);
        if (commit) take({ start: c.start, end, cls: pick.cls, entity: pick.entity }, true);
        i = c.j + 1;
        done = true;
        break;
      }
      if (!done) i++;
    }
    return found;
  };
  scan(scan(new Set(), false), true);

  // 5. placeholders, per class, in order of first appearance
  spans.sort((a, b) => a.start - b.start);
  const counters: Partial<Record<ShieldClass, number>> = {};
  const byEntity = new Map<string, string>();
  const mapping = new Map<string, string>();
  let out = '', at = 0;
  const phs: string[] = [];   // round 4.1: the placeholder of each span, in order
  for (const s of spans) {
    let ph = byEntity.get(`${s.cls}\u0000${s.entity}`);
    if (!ph) {
      const n = (counters[s.cls] ?? 0) + 1;
      counters[s.cls] = n;
      ph = `${s.cls}_${n}`;
      byEntity.set(`${s.cls}\u0000${s.entity}`, ph);
      mapping.set(ph, text.slice(s.start, s.end));
    }
    out += text.slice(at, s.start) + ph;
    phs.push(ph);   // round 4.1
    at = s.end;
  }
  out += text.slice(at);
  return { text: out, mapping, counts: counters, spans: spans.map((s, i) => ({ start: s.start, end: s.end, cls: s.cls, ph: phs[i]!, entity: s.entity })) };   // spans: round 4.1
}

/** A folded n-gram of tokens [a, b] joined by a space. */
const gram = (toks: readonly Tok[], a: number, b: number): string => toks.slice(a, b + 1).map((t) => t.f).join(' ');
/** A place, a carrier or a hard word (Incoterm, currency, unit, equipment, month, the product) that ends at token k (1 to 3 tokens). */
function stopsAt(toks: readonly Tok[], k: number, dict: Dictionary): boolean {
  if (HARD_WORDS.has(toks[k]!.f)) return true;
  for (let n = 1; n <= 3 && k - n + 1 >= 0; n++) { const g = gram(toks, k - n + 1, k); if (dict.isPlace(g) || CARRIERS.has(g)) return true; }
  for (let n = 2; n <= 3 && k + n - 1 < toks.length; n++) { const g = gram(toks, k, k + n - 1); if (dict.isPlace(g) || CARRIERS.has(g)) return true; }
  return false;
}
const distinctive = (f: string, dict: Dictionary): boolean => f.length >= 2 && /\p{L}/u.test(f) && !COMMON_SET.has(f) && !TITLES.has(f) && !dict.protected.has(f) && !NAME_STOP.has(f) && !HARD_WORDS.has(f);

/**
 * Companies named for the first time (round 4.0): a run of capitalised words (at most 5) right before a legal-form word (LLC, W.L.L., Co., Est., FZE, FZCO, Trading ...), or
 * Arabic words (at most 3) after شركة/مؤسسة or before للتجارة/تجارة/ذ.م.م/ش.م.م. The run never crosses a line break or a sentence end, never takes a place, a carrier, a
 * stop word (a label, a salutation, a function word), a figure or a hard word, and must hold one word that is not a common or protected one (or two words before a strong
 * legal form: "Gulf Steel LLC"). The name with its legal form, and the name alone, become keys of this text's own trie: OUTSIDE, or the class of the record whose name is
 * the same words (the records say otherwise).
 */
function companiesByLegalForm(text: string, toks: readonly Tok[], dict: Dictionary, extras: TrieNode): void {
  if (!toks.length) return;
  const legal = new Map<number, boolean>();   // token index -> strong legal form
  const idxAt = (pos: number): number => { let lo = 0, hi = toks.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (toks[mid]!.end <= pos) lo = mid + 1; else hi = mid; } return lo; };
  for (const m of text.matchAll(LEGAL_FORM_LATIN)) {
    const strong = STRONG_LEGAL.test(m[0]);
    for (let i = idxAt(m.index!); i < toks.length && toks[i]!.start < m.index! + m[0].length; i++) legal.set(i, strong);
  }
  const add = (a: number, b: number, coreStart: number, coreEnd: number) => {
    // an Arabic clitic letter stays outside, as the scan keeps it: "ومؤسسة …", "والفجر …"
    const noClitic = (k: string[]): string[] => (k.length && isArabicToken(k[0]!) && (/^[وفبل]ال/.test(k[0]!) || (!AR_LEGAL_PREFIX.has(k[0]!) && AR_LEGAL_PREFIX.has(k[0]!.slice(1)))) ? [k[0]!.slice(1), ...k.slice(1)] : k);
    const key = noClitic(gram(toks, a, b).split(' '));
    const core = coreEnd >= coreStart ? noClitic(gram(toks, coreStart, coreEnd).split(' ')) : [];
    // the records say otherwise: the same words are a record's name (with or without the legal form): that record's class and placeholder
    const recordOf = (k: string[]): Entry | undefined => {
      let n: TrieNode | undefined = dict.trie;
      for (const t of k) { n = n?.next.get(t); if (!n) return undefined; }
      return [...n.entries].filter((e) => !e.first).sort((x, y) => CLASS_PRIORITY[x.cls] - CLASS_PRIORITY[y.cls])[0];
    };
    // the record's own form, or a record's name with this legal form after it ("ABC Trading LLC" of the records inside "… of ABC Trading LLC"): the records' trie hides it
    for (let i = 0; i < key.length; i++) if (recordOf(key.slice(i))) return;
    const rec = core.length ? recordOf(core) : undefined;
    const e = rec ? { cls: rec.cls, entity: rec.entity, first: false } : { cls: 'OUTSIDE' as NameClass, entity: `OUTSIDE:~f:${key.join(' ')}`, first: false };
    insertKey(extras, key, e, dict.protected);
    if (!rec && core.length && core.some((f) => distinctive(f, dict))) insertKey(extras, core, e, dict.protected);
  };
  // a name of the records ends at token k (a person's or another company's): a new company name never takes it in ("Ahmed Saleh of ABC Trading LLC")
  const recordStart = (k: number): number => {   // the first token of the longest record name that ends at token k, or -1
    let at = -1;
    for (let n = 1; n <= 6 && k - n + 1 >= 0; n++) {
      let node: TrieNode | undefined = dict.trie;
      for (let j = k - n + 1; j <= k && node; j++) { node = node.next.get(toks[j]!.f); if (node && j < k && !joins(text.slice(toks[j]!.end, toks[j + 1]!.start))) node = undefined; }
      if (node?.entries.some((e) => !e.first && !e.needsContext)) at = k - n + 1;
    }
    return at;
  };
  const recordEndsAt = (k: number): boolean => recordStart(k) >= 0;
  // Latin: walk left from each run of legal-form tokens
  const sepOk = (k: number): boolean => {   // the gap between token k and token k+1 may be inside one name
    const sep = text.slice(toks[k]!.end, toks[k + 1]!.start);
    if (/^[ \t]*(?:[&'’-][ \t]*)?$/.test(sep)) return true;
    // the dot of an initial or of an abbreviation ("A. Zamzam", "Co. W.L.L.")
    return /^\.[ \t]*$/.test(sep) && (toks[k]!.f.length === 1 || legal.has(k));
  };
  for (const [li] of legal) {
    if (legal.has(li + 1) && sepOk(li)) continue;   // not the last legal token of its run
    let first = li, words = 0, k = li - 1, strong = false, firstLegal = li;
    for (let j = li; j >= 0 && legal.has(j) && (j === li || sepOk(j)); j--) { strong ||= legal.get(j)!; first = j; firstLegal = j; k = j - 1; }
    while (k >= 0 && sepOk(k)) {
      const t = toks[k]!, raw = text.slice(t.start, t.end);
      if (legal.has(k)) { if (legal.get(k)) break; first = k; k--; continue; }   // "Zamzam Trading Contracting Co."; never across another company's LLC
      if (/\d/.test(raw) || !/^\p{Lu}/u.test(raw) && !(NAME_CONNECTORS.has(t.f) && raw === raw.toLowerCase())) break;
      if (NAME_CONNECTORS.has(t.f) && raw === raw.toLowerCase()) {   // a connector only between two name words
        if (k === 0 || !sepOk(k - 1) || words === 0) break;
        const l = toks[k - 1]!, lraw = text.slice(l.start, l.end);
        if (legal.has(k - 1) || recordEndsAt(k - 1) || /\d/.test(lraw) || !/^\p{Lu}/u.test(lraw) || NAME_STOP.has(l.f) || stopsAt(toks, k - 1, dict) || words >= MAX_NAME_WORDS) break;
        first = k - 1; words++; k -= 2; continue;
      }
      // a record's name right before the legal form ("Zamzam Foods FZE" of the customer Zamzam Foods): the record's placeholder takes the legal form too
      if (!words && recordEndsAt(k)) { const r0 = recordStart(k); add(r0, li, r0, k); break; }
      if (NAME_STOP.has(t.f) || stopsAt(toks, k, dict) || recordEndsAt(k) || words >= MAX_NAME_WORDS) break;
      first = k; words++; k--;
    }
    if (first === firstLegal && !words) continue;
    const name = toks.slice(first, li + 1).map((t, i) => ({ f: t.f, legal: legal.has(first + i) })).filter((x) => !x.legal && !NAME_CONNECTORS.has(x.f)).map((x) => x.f);
    if (!name.length || !(name.some((f) => distinctive(f, dict)) || (name.length >= 2 && strong))) continue;
    let coreStart = first; while (legal.has(coreStart)) coreStart++;
    let coreEnd = coreStart; while (coreEnd + 1 <= li && !legal.has(coreEnd + 1)) coreEnd++;
    add(first, li, coreStart, coreEnd);
  }
  // Arabic: a prefix (شركة X, مؤسسة X) or a suffix (X للتجارة, X ذ.م.م)
  const arWord = (k: number): boolean => {
    const t = toks[k]!;
    return isArabicToken(t.f) && !/\d/.test(t.f) && t.f.length >= 2 && !NAME_STOP.has(t.f) && !AR_LEGAL_PREFIX.has(t.f) && !AR_LEGAL_SUFFIX.has(t.f) && !stopsAt(toks, k, dict);
  };
  const spaceAfter = (k: number): boolean => k + 1 < toks.length && /^[ \t]+$/.test(text.slice(toks[k]!.end, toks[k + 1]!.start));
  const abbrAt = (k: number): number => {   // ذ.م.م at token k: the index of its last letter, or -1
    for (const a of AR_LEGAL_ABBR) {
      if (k + 2 >= toks.length) continue;
      if (a.every((x, i) => toks[k + i]!.f === x) && [0, 1].every((i) => /^[ \t]?\.?[ \t]?$/.test(text.slice(toks[k + i]!.end, toks[k + i + 1]!.start)))) return k + 2;
    }
    return -1;
  };
  const suffixEnd = (k: number): number => (k < toks.length && AR_LEGAL_SUFFIX.has(toks[k]!.f) ? k : k < toks.length ? abbrAt(k) : -1);
  const arValid = (a: number, b: number): boolean => toks.slice(a, b + 1).some((t) => distinctive(t.f, dict));
  const prefixAt = (i: number): boolean => { const f = toks[i]!.f; return AR_LEGAL_PREFIX.has(f) || (/^[وفبل]/.test(f) && AR_LEGAL_PREFIX.has(f.slice(1))); };
  for (let i = 0; i < toks.length; i++) {
    if (prefixAt(i)) {   // شركة X [للتجارة]: up to 3 words when a suffix closes the name, else 2
      let b = i, n = 0, se = -1;
      while (n < MAX_AR_NAME_WORDS && spaceAfter(b) && arWord(b + 1)) {
        b++; n++;
        if (spaceAfter(b) && suffixEnd(b + 1) >= 0) { se = suffixEnd(b + 1); break; }
      }
      if (se < 0) b = Math.min(b, i + 2);
      if (!n || !arValid(i + 1, b)) continue;
      add(i, se >= 0 ? se : b, i + 1, b);
      continue;
    }
    const se = suffixEnd(i);
    if (se < 0 || i === 0) continue;   // X للتجارة, X ذ.م.م
    let a = i, n = 0;
    while (n < MAX_AR_NAME_WORDS && a - 1 >= 0 && spaceAfter(a - 1) && arWord(a - 1)) { a--; n++; }
    if (a - 1 >= 0 && spaceAfter(a - 1) && prefixAt(a - 1)) a--;   // شركة X للتجارة: already found from the prefix, same key with the suffix
    if (!n || !arValid(a, i - 1)) { if (se !== i) i = se; continue; }
    add(a, se, prefixAt(a) ? a + 1 : a, i - 1);
    if (se !== i) i = se;
  }
}
