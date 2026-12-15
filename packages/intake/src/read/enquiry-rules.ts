import type { PortResolver } from '@spot/kernel';
import { dateAssumptions, conventionsFor, tonAssumption } from './ambiguity.ts';
import { readCargoFacts } from './cargo-facts.ts';
import { findRoutes, findSingles, routeText } from './route.ts';
import { firstLegFamily } from './two-legs.ts';
import { DATE_SOURCE, hasArabic, parseAmount, parseLooseDate, plainDigits } from './text.ts';
import type { Assumption, Flag, Mode, Piece, PossibleSecondLeg } from './types.ts';

/** The rules reader's building blocks for a shipment enquiry (English and Arabic): mode, equipment, weights, pieces, dates, flags, second leg. Pure. */

// Round 4.0 (rule G1): the plural and the plain nouns of moving cargo ("containers", "shipments", "cargo", "consignment") count like the singular; the sorter already counted them (sort/rules.ts SHIPPING).
export const KEYWORDS = /\b(quotes?|quotations?|quoting|rate|rates|enquiry|enquiries|inquiry|inquiries|price|pricing|freight|shipments?|shipping|fcl|lcl|ftl|ltl|containers?|cargo|consignments?|cbm|teu|feu|booking|airfreight|awb|pallets?|trucks?|rfq)\b|عرض\s*سعر|سعر|أسعار|شحن|شحنة|حاوية|حاويات|شاحنة|شاحنات|شاحنت(?:ين|ان)|منصات/i;
export const NOT_AN_ENQUIRY = /\b(unsubscribe|newsletter|out of office|automatic reply|auto-?reply|delivery status notification|undeliverable)\b|إلغاء الاشتراك|رد تلقائي|خارج المكتب/i;
/** Mail that offers us rates or bills us: not a request to move cargo, unless it also asks for a quote. A card for a person (labelled by the classifier), never an RFQ and never dropped. */
export const OFFER_OR_BILL = /\b(?:statement of account|please remit|remit to|payment (?:is )?due|(?:our|your) invoice|payment advice|invoice\s+(?:no\.?|number|#)?\s*\d+|our (?:new )?(?:rates|tariff)|new rates effective|rates (?:effective|valid)|valid until|dear partner|we are pleased to (?:offer|announce))\b|فاتورة رقم|كشف حساب|أسعارنا|عزيزي الشريك|صالحة حتى/i;
const ASK_CUE = /\b(?:please quote|pls quote|kindly quote|quote (?:me|us|for)|rfq|rate request|request (?:for )?(?:a )?(?:quote|quotation|rate)|please advise (?:the )?(?:rate|price)|kindly share|share your (?:best )?rates?|looking for rates?|need (?:a )?(?:rates?|quote)|your best rates?)\b|نرجو\s*(?:عرض|تزويدنا)|مطلوب\s*سعر|نحتاج\s*سعر/i;
/** Mail that offers us rates or bills us and does not ask for a quote (see OFFER_OR_BILL). */
export const isOfferOrBill = (text: string): boolean => OFFER_OR_BILL.test(text) && !ASK_CUE.test(text);
const NO_REPLY = /(^|[^a-z])(no-?reply|donotreply|mailer-daemon|postmaster|notifications?)@/i;

/**
 * The cheap gate. True when the mail is worth reading closely: shipping words (G1), or a cargo fact the customer states (G2). Automatic, bulk, offer and bill mail never passes.
 * G2 (round 4.0): a mail that states a cargo fact a forwarder must act on (decision 49: a piece's size or weight, stackable, a UN number or a dangerous-goods class, a temperature) is about moving
 * cargo even when it names no shipping word ("each crate is 120 cm long ...", "UN1203 class 3, in drums", "frozen beef ... each piece around 35kg"). The same rules that read the facts decide it
 * (readCargoFacts): a fact they are unsure of (negated) does not count. Whether it is a REQUEST stays the model's call (is_enquiry) and the sorter's before it.
 */
export function looksLikeEnquiry(m: { from?: string | null; subject: string; body: string }): boolean {
  if (m.from && NO_REPLY.test(m.from)) return false;
  const text = `${m.subject}\n${m.body.slice(0, 6000)}`;
  if (NOT_AN_ENQUIRY.test(text)) return false;
  if (OFFER_OR_BILL.test(text) && !ASK_CUE.test(text)) return false;
  return KEYWORDS.test(text) || statesCargoFact(text);
}
/** G2: the rules read at least one of the five cargo facts in the text. */
export const statesCargoFact = (text: string): boolean => Object.keys(readCargoFacts(text)).length > 0;

const AIR_RE = /\b(?:air\s*freight|airfreight|by\s+air|air\s+cargo|air\s+shipment|airway\s*bill|awb|airport)\b|شحن\s*(?:ال)?جوي|(?:ال)?شحن\s*الجوي|بالطائرة|شحنة\s*جوية|جوًّا|جوا\b|مطار/i;
const ROAD_RE = /\b(?:road\s+freight|by\s+road|by\s+truck|trucking|haulage|ftl|ltl|full\s+truck(?:\s*load)?|part\s*load|truck\s*load|trucks?)\b|شحن\s*بري|نقل\s*بري|بالشاحنة|شاحنة|شاحنات|شاحنت(?:ين|ان)/i;
const SEA_RE = /\b(?:fcl|lcl|container|containers|teu|feu|ocean|sea\s+freight|by\s+sea|vessel|20\s*gp|40\s*(?:gp|hc|hq))\b|حاوية|حاويات|بحري|سفينة/i;
type Family = 'air' | 'road' | 'sea';

export function familiesOf(text: string): Set<Family> {
  const f = new Set<Family>();
  if (AIR_RE.test(text)) f.add('air');
  if (ROAD_RE.test(text)) f.add('road');
  if (SEA_RE.test(text) || /\b\d{1,3}\s*[x×*]\s*(?:20|40|45)\b|\b(?:20|40|45)\s*['’]?\s*(?:gp|dc|hc|hq|rf|ot)\b/i.test(text)) f.add('sea');
  return f;
}
/** Air wins when named (a mail naming sea and air is asked, but is read as air first); road only when no sea words; else sea. `prefer` is the first leg of a two-mode mail. */
export function pickFamily(f: Set<Family>, prefer?: Family | null): Family | null {
  if (prefer && f.has(prefer)) return prefer;
  if (f.has('air')) return 'air';
  if (f.has('road') && !f.has('sea')) return 'road';
  if (f.has('sea')) return 'sea';
  return f.has('road') ? 'road' : null;
}

// ── pieces ──
const PIECE_WORD = String.raw`(?:pcs?|pieces?|pallets?|plts?|cartons?|ctns?|boxes|crates|packages?|pkgs?|items?|units?|قطعة|قطع|طرد|طرود|منصة|منصات|صندوق|صناديق|كرتونة|كراتين)`;
const UNIT_CM = (u: string | undefined): number => (/^mm|^ملم/i.test(u ?? '') ? 0.1 : /^(?:m|متر|م)$/i.test(u ?? '') ? 100 : /^in/i.test(u ?? '') ? 2.54 : 1);

/** "3 pallets 120x80x100 cm", "2 x 60x50x40 cm, 25 kg each", "طرد 50×40×30 سم": one entry per size. A size with no unit is read as cm only when it is plausible for a piece. */
export function readPieces(text: string): Piece[] {
  const t = plainDigits(text);
  const out: Piece[] = [];
  const DIM = /(?:(\d{1,5})\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m|in(?:ch(?:es)?)?|سم|ملم|متر|م)?(?![\w])/gi;
  const n = (v: string) => parseAmount(v) ?? NaN;
  for (const m of t.matchAll(DIM)) {
    const k = UNIT_CM(m[5]);
    const [l, w, h] = [n(m[2]!) * k, n(m[3]!) * k, n(m[4]!) * k];
    if (![l, w, h].every((v) => v > 0) || (!m[5] && [l, w, h].some((v) => v > 600))) continue;
    const before = t.slice(Math.max(0, m.index! - 45), m.index!);
    const qm = m[1] ? null : new RegExp(String.raw`(\d{1,5})\s*(?:[x×*]\s*)?${PIECE_WORD}?\s*[,;،]?\s*(?:of|@|at|each|كل|بأبعاد|أبعاد|:|-)?\s*(?:${PIECE_WORD})?\s*(?:of|@|at|each|بأبعاد|أبعاد|:|-)?\s*$`, 'i').exec(before);
    const qty = m[1] ? +m[1] : qm ? +qm[1]! : 1;
    const after = t.slice(m.index! + m[0].length, m.index! + m[0].length + 40);
    const wm = /^[\s,;،(-]*(?:at|@|weighing|weight|وزن|الوزن|ووزنها|وزنها|ووزنه|وزنه)?\s*(\d[\d,.]*)\s*(kgs?|kilograms?|كجم|كغم|كغ|كيلو)\s*(each|per\s+(?:piece|pallet|pc|box|carton)|\/\s*(?:pc|piece|pallet)|لكل)?/i.exec(after);
    // A weight is one piece's only when the mail says "each" / "per piece"; otherwise it is a total and is read as the total weight.
    const eachBefore = /(?:\beach|كل)\s*(?:كرتونة|طرد|قطعة|منصة|صندوق|carton|box|pallet|piece)?\s*$/i.test(before);
    const perPiece = wm && (wm[3] || eachBefore) ? n(wm[1]!) : NaN;
    out.push({ qty, length_cm: Math.round(l * 100) / 100, width_cm: Math.round(w * 100) / 100, height_cm: Math.round(h * 100) / 100, weight_kg: perPiece > 0 ? perPiece : null });
  }
  return out;
}

// ── mode and equipment ──
const WORDS: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

function roadMode(text: string): { mode: 'FTL' | 'LTL'; trucks?: number; truckType?: string } | null {
  const tm = /\b(\d{1,3}|one|a|an|two|three|four|five)\s*(?:x\s*)?(?:full\s*)?(?:(?:flatbed|tautliner|curtain-?sider|reefer|box|open|covered)\s+)?(?:trucks?|lorr(?:y|ies)|truck\s*load)|(\d{1,3})\s*(?:شاحنات|شاحنة)|(شاحنتين|شاحنتان)|(شاحنة\s*واحدة)/i.exec(text);
  const trucks = tm ? (tm[3] ? 2 : tm[4] ? 1 : tm[2] ? +tm[2] : (WORDS[tm[1]!.toLowerCase()] ?? +tm[1]!)) : undefined;
  const type = /\b(tautliner|flat-?bed|curtain-?sider|reefer|box truck|13\.6\s*m)\b/i.exec(text)?.[1];
  // "less than a truck load" is a part load, whatever else the words say
  if (/less than (?:a )?truck(?:\s*load)?|\bltl\b|part\s*load|groupage/i.test(text) && !/\bftl\b|full\s+truck/i.test(text)) return { mode: 'LTL' };
  if (/\bftl\b|full\s+truck(?:\s*load)?|truck\s*load\b|شاحنة\s*كاملة/i.test(text) || (trucks && trucks >= 1 && !/\bltl\b|part\s*load/i.test(text))) return { mode: 'FTL', trucks, truckType: type?.toUpperCase() };
  if (/\bltl\b|part\s*load|less than (?:a )?truck|groupage|شحنة\s*جزئية|مشتركة|pallets?|منصات|منصة/i.test(text)) return { mode: 'LTL' };
  return null;
}

const CONTAINER_TYPE: Record<string, string> = { GP: 'GP', DC: 'GP', STANDARD: 'GP', HC: 'HC', HQ: 'HC', HIGHCUBE: 'HC', RF: 'RF', REEFER: 'RF', REFRIGERATED: 'RF', OT: 'OT', OPENTOP: 'OT', FR: 'FR', FLATRACK: 'FR' };
const normType = (t: string | undefined): string | null => (t ? CONTAINER_TYPE[t.toUpperCase().replace(/[\s-]+/g, '')] ?? null : null);
const TYPE = String.raw`(GP|DC|HC|HQ|RF|OT|FR|reefer|refrigerated|high[\s-]*cube|standard|open[\s-]*top|flat[\s-]*rack)`;

export interface ContainerRead { count?: number; size?: string; type?: string | null }
/**
 * The container as the customer wrote it, then Round 6.4 (decision 72): reefer words (reefer, refrigerated, chilled, frozen) or a set temperature written with a degree sign or a sign
 * make a dry type (none, GP or HC) a reefer; a type the customer named as open top or flat rack stays. Reefer, open top and flat rack exist in 20 and 40 only: a 45 foot one is left without
 * a type, so the person is asked.
 */
export function readContainers(text: string): ContainerRead | null {
  const c = readContainersAsWritten(text);
  if (!c) return null;
  const cold = /\b(?:reefer|refrigerated|chilled|frozen)\b|[-+]\s?\d{1,2}\s?°?\s?C\b|\b\d{1,2}\s?°\s?C\b|\b\d{1,2}\s?degrees?\b/i.test(text);
  const type = cold && (!c.type || c.type === 'GP' || c.type === 'HC') ? 'RF' : c.type;
  return { ...c, type: c.size === '45' && type && ['RF', 'OT', 'FR'].includes(type) ? null : type };
}
function readContainersAsWritten(text: string): ContainerRead | null {
  const cont = new RegExp(String.raw`(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?\s*(?:ft|feet|foot)?\s*${TYPE}?\b`, 'i').exec(text)
    ?? new RegExp(String.raw`\b(\d{1,3})\s+(20|40|45)\s*['’]?\s*(?:ft|feet|foot)?\s*${TYPE}\b`, 'i').exec(text);
  if (cont) return { count: +cont[1]!, size: cont[2]!, type: normType(cont[3]) };
  const rev = new RegExp(String.raw`\b(20|40|45)\s*['’]?\s*(?:ft|feet|foot)?\s*${TYPE}?\s*[x×*]\s*(\d{1,3})\b`, 'i').exec(text);
  if (rev) return { count: +rev[2]!, size: rev[1]!, type: normType(rev[3]) };
  const ar = /(\d{1,3})\s*حاوي(?:ة|ات)\s*(?:بحجم\s*|من\s*)?(20|40|45)|(حاويتين|حاويتان)\s*(?:بحجم\s*|من\s*)?(20|40|45)/.exec(text);
  if (ar) return { count: ar[3] ? 2 : +ar[1]!, size: (ar[3] ? ar[4] : ar[2])!, type: null };
  const wc = new RegExp(String.raw`\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:x\s*)?(20|40|45)\s*['’]?\s*(?:ft|feet|foot)?[\s-]*${TYPE}?\b`, 'i').exec(text);
  if (wc) return { count: WORDS[wc[1]!.toLowerCase()]!, size: wc[2]!, type: normType(wc[3]) };
  const single = new RegExp(String.raw`\b(20|40|45)\s*['’]?\s*(?:ft|feet|foot)?\s*${TYPE}\b`, 'i').exec(text);
  if (single) {
    // "40HC, 5 containers": the type is named once and the number of containers on its own
    const n = /\b(\d{1,3})\s*(?:x\s*)?(?:containers?|boxes|units)\b/i.exec(text);
    return { count: n ? +n[1]! : 1, size: single[1]!, type: normType(single[2]) };
  }
  const bare = /\b(?:one\s+|a\s+|1\s+)?(20|40|45)\s*(?:ft|feet|foot|')\s*(?:container|box|fcl)/i.exec(text);
  if (bare) return { count: 1, size: bare[1]!, type: null };
  return null;
}

export interface SecondLegRead { leg: PossibleSecondLeg | null; firstFamily: Family | null }
const SEA_W = String.raw`(?:by\s+sea|sea\s*freight|ocean|vessel|fcl|lcl|container|(?:20|40|45)\s*['’]?\s*(?:gp|ft|hc|hq)|بحري|بحرا|حاوية)`;
const AIR_W = String.raw`(?:by\s+air|air\s*freight|airfreight|air\s+cargo|flight|بالجو|جوي|جوا)`;
const ROAD_W = String.raw`(?:by\s+(?:truck|road)|truck(?:ing|s)?|trailer|lorry|haulage|road\s+(?:freight|transport)|بالشاحنة|شاحنة|برا|بري)`;
const THEN = String.raw`(?:then|and\s+then|followed\s+by|after\s+that|afterwards?|onward(?:s)?|on-?carriage|and\s+on|next|ثم|بعدها)`;
const JOIN = String.raw`(?:and|plus|\+|&|with|,)`;
const familyOfWord = (w: string): Family => (new RegExp(`^${AIR_W}$`, 'i').test(w) ? 'air' : new RegExp(`^${ROAD_W}$`, 'i').test(w) ? 'road' : 'sea');

/**
 * The customer's own words about a second leg: two modes ("by sea to Jebel Ali, then truck to Doha") or a place inland beyond the port ("door delivery",
 * "on-carriage", "inland haulage"). REPORTED only: the reader never creates a lane from it. The evidence is the customer's words, as written.
 */
export function findSecondLeg(raw: string, mode: Mode | null): SecondLegRead {
  const text = raw.replace(/\s+/g, ' ');
  const ANY = `(${SEA_W}|${AIR_W}|${ROAD_W})`;
  const clause = (end: number) => { const rest = text.slice(end); const stop = rest.search(/[.;!?]|\s-\s/); return text.slice(0, end) + rest.slice(0, stop < 0 ? 40 : Math.min(stop, 40)); };
  const seq = new RegExp(String.raw`${ANY}([^.;!?]{0,100}?)\b${THEN}\b([^.;!?]{0,60}?)${ANY}`, 'gi');
  for (const m of text.matchAll(seq)) {
    const [a, b] = [familyOfWord(m[1]!), familyOfWord(m[4]!)];
    if (a !== b) { const end = m.index! + m[0].length; return { leg: { kind: 'two_modes', evidence: clause(end).slice(m.index!).trim() }, firstFamily: a }; }
  }
  const joined = new RegExp(String.raw`(${SEA_W}|${AIR_W})([^.;!?]{0,80}?)\s*${JOIN}\s*([^.;!?]{0,30}?)(${ROAD_W})`, 'gi');
  for (const m of text.matchAll(joined)) {
    const end = m.index! + m[0].length;
    return { leg: { kind: 'two_modes', evidence: clause(end).slice(m.index!).trim() }, firstFamily: familyOfWord(m[1]!) };
  }
  if (mode === 'FCL' || mode === 'LCL' || mode === 'AIR' || mode === null) {
    const inland = /(?:door[- ](?:to[- ])?door|door\s+delivery|final\s+delivery|inland\s+(?:haulage|delivery|transport|trucking)|on-?carriage|last[- ]mile|delivery\s+to\s+(?:our\s+)?(?:warehouse|factory|site|yard|plant|store))[^.;!?]{0,60}/i.exec(text);
    if (inland) return { leg: { kind: 'inland_beyond_port', evidence: inland[0].trim() }, firstFamily: null };
  }
  return { leg: null, firstFamily: null };
}

// ── flags ──
/**
 * What a person must look at before partner requests go out, whoever read the mail. None of these is acted on: they are said on the RFQ.
 * A missed "dangerous goods" or a dropped second container size is the kind of error that produces a wrong quote nobody notices.
 */
export function enquiryFlags(rawText: string, resolver: PortResolver): Flag[] {
  const out: Flag[] = [];
  const t = plainDigits(rawText).replace(/\s+/g, ' ');
  const dg = /\b(?:dangerous goods?|hazardous|hazmat|haz\b|imdg|imo class|un ?\d{4}|class [1-9](?:\.\d)?\b|msds|flammable|corrosive|lithium batter(?:y|ies))\b|\bDG\b(?! ?free)|بضائع خطرة|مواد خطرة|بضاعة خطرة/i.exec(t);
  if (dg && !/\bnon[- ]?(?:dg|haz(?:ardous)?|dangerous)\b/i.test(t)) out.push({ kind: 'dangerous_goods', text: `Dangerous goods are mentioned (“${dg[0]}”): say so in the partner requests; acceptance, rates and documents differ.` });
  const reefer = /\b(?:reefer|refrigerated|frozen|chilled|temperature[- ]controlled|cold chain|RF\b|[-+]?\d{1,2} ?°? ?C\b)|مبرد|مبردة|مجمد|تبريد/i.exec(t);
  if (reefer) out.push({ kind: 'reefer', text: `Temperature-controlled cargo is mentioned (“${reefer[0].trim()}”): a reefer and its set temperature must be in the partner requests.` });
  const oog = /\b(?:out of gauge|oog|over-?siz(?:e|ed)|over-?dimension(?:al|ed)?|flat ?rack|open ?top|break ?bulk|heavy lift|project cargo)\b|زائد الأبعاد|خارج المقاس|بضائع ضخمة/i.exec(t);
  if (oog) out.push({ kind: 'out_of_gauge', text: `Out-of-gauge or special equipment is mentioned (“${oog[0]}”): standard rates will not apply.` });
  // More than one container size: an RFQ holds one. A mention with no type ("40'") fits any type of the same size, and "High Cube" is HC, so only a different size (20 and 40) or two types of one size (40HC and 40GP) are flagged.
  const sized = [...t.matchAll(new RegExp(String.raw`(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?(?:\s*(GP|DC|HC|HQ|FT|RF|OT)\b|\s+(high[\s-]*cube|standard|general[\s-]*purpose|dry)\b)?`, 'gi'))].map((m) => ({
    qty: m[1]!, size: m[2]!, type: m[3] ? m[3].toUpperCase().replace('HQ', 'HC') : m[4] ? (/high/i.test(m[4]) ? 'HC' : 'GP') : null,
  }));
  const typesOf = (size: string) => new Set(sized.filter((x) => x.size === size && x.type && x.type !== 'FT').map((x) => x.type));
  const conflict = new Set(sized.map((x) => x.size)).size > 1 || [...new Set(sized.map((x) => x.size))].some((sz) => typesOf(sz).size > 1);
  if (conflict) out.push({ kind: 'multiple_container_sizes', text: `More than one container size is asked for (${[...new Set(sized.map((x) => `${x.qty} x ${x.size}${x.type ?? ''}`))].join(', ')}): this RFQ holds the first only. Ask for each separately.` });
  const routes = findRoutes(hasArabic(rawText) ? routeText(rawText) : t, resolver);
  if (routes.length > 1) out.push({ kind: 'multiple_routes', text: `More than one route is asked for (${routes.map((r) => `${r.from} to ${r.to}`).join('; ')}): this RFQ is for the first only. A second route is a second RFQ.` });
  return out;
}

// ── the rest of the facts ──
export interface Facts {
  customerName?: string; mode?: Mode; originText?: string; destText?: string;
  containerSize?: string; containerType?: string | null; containerCount?: number;
  trucks?: number; truckType?: string; pallets?: number; pieceCount?: number; pieces?: Piece[];
  weightKg?: number; volumeCbm?: number; chargeableKg?: number;
  goods?: string; incoterm?: string; readyDate?: string; neededBy?: string; customerRef?: string;
  urgency?: 'urgent'; transPref?: 'direct_only' | 'via_hub'; viaHubText?: string;
  /** Fields that came from the model (and passed the check): the only ones the model's own doubts apply to. */
  fromModel: Set<string>;
  assumptions: Assumption[];
  routeFound: boolean;
}

const URGENT_RE = /\b(?:urgent(?:ly)?|asap|as soon as possible|rush|express|emergency|immediately|same[- ]day|next[- ]day)\b|عاجل|مستعجل|بأسرع وقت|فوراً|فورا|طارئ/i;
const NOT_URGENT_RE = /\b(?:not urgent|no rush|non[- ]urgent)\b|غير\s*عاجل/i;
const DIRECT_RE = /\b(?:direct\s+(?:only|service|vessel|sailing|flight|shipping|transit)|no\s+trans-?ship(?:ment)?s?|non-?stop|without\s+trans-?ship(?:ment)?|trans-?shipment\s+(?:is\s+)?not\s+(?:allowed|accepted|ok|acceptable))\b|مباشر\s*فقط|شحن\s*مباشر|بدون\s*(?:ترانزيت|تحويل|نقل)/i;

/** The deterministic reader. `text` is the subject and body; digits plain. */
export function readFacts(rawText: string, ctx: { resolver: PortResolver; companyCountry: string; today: Date }): Facts {
  const raw = plainDigits(rawText);
  const arabic = hasArabic(raw);
  const text = raw;
  const rtext = arabic ? routeText(raw) : raw;
  const f: Facts = { fromModel: new Set(), assumptions: [], routeFound: false };

  const second = findSecondLeg(rtext, null);
  const fam = firstLegFamily(rtext) ?? pickFamily(familiesOf(text), second.firstFamily);   // decision 7: "a box to Jebel Ali and truck to Doha" goes by sea first
  const routes = findRoutes(rtext, ctx.resolver);
  const singles = findSingles(rtext, ctx.resolver);
  if (routes[0]) { f.originText = routes[0].from; f.destText = routes[0].to; f.routeFound = true; }
  else { if (singles.origin) f.originText = singles.origin; if (singles.destination) f.destText = singles.destination; }

  // mode
  if (fam === 'air') f.mode = 'AIR';
  else if (fam === 'road') { const r = roadMode(text); if (r) { f.mode = r.mode; if (r.trucks) f.trucks = r.trucks; if (r.truckType) f.truckType = r.truckType; } }
  else if (fam === 'sea') {
    if (/\bFCL\b|full container|حاوية\s*كاملة/i.test(text)) f.mode = 'FCL';
    else if (/\bLCL\b|less than (?:a )?container|consol|part\s*container|مجمع|حمولة\s*جزئية|شحنة\s*مجمعة/i.test(text)) f.mode = 'LCL';
  }
  const cont = fam === 'sea' || fam === null ? readContainers(text) : null;
  if (cont) {
    f.containerCount = cont.count; if (cont.size) f.containerSize = cont.size;
    f.containerType = cont.type ? `${cont.size}${cont.type}` : null;
    f.mode ??= 'FCL';
  }
  if (URGENT_RE.test(text) && !NOT_URGENT_RE.test(text)) f.urgency = 'urgent';

  // pieces and pallets
  if (f.mode === 'AIR' || f.mode === 'LTL' || f.mode === 'LCL') {
    const pcs = readPieces(text);
    if (pcs.length) { f.pieces = pcs; f.pieceCount = pcs.reduce((n, p) => n + p.qty, 0); }
  }
  const pal = /(\d{1,5})\s*(?:pallets?\b|plts?\b|منصات|منصة)/i.exec(text);
  if (pal && f.mode === 'LTL') f.pallets = +pal[1]!;
  const piecesWord = /(\d{1,5})\s*(pallets?|plts?|cartons?|ctns?|packages?|pkgs?|pieces|pcs|boxes|crates|drums|bags|bundles|rolls|coils)\b/i.exec(text);
  if (f.mode === 'AIR' && !f.pieceCount && piecesWord) f.pieceCount = +piecesWord[1]!;

  // weight and volume; a per-unit figure is multiplied by the units and the reading is stated
  const w = /(\d[\d,.]*)\s*(?:metric\s+)?(kgs?|kilograms?|tons?|tonnes?|mts?|كجم|كغم|كغ|كيلوغرام|كيلو|طن)(?![A-Za-z])/i.exec(text);
  const unitsOf = (after: string): { n: number; of: string } | null => {
    const m = /^\s*(?:\/|per|a|each|ea\.?)\s*(pallet|plt|carton|ctn|package|pkg|piece|pc|box|crate|drum|bag|bundle|roll|coil|container|cntr|unit)?/i.exec(after);
    if (!m || !/^\s*(?:\/|per|a\b|each|ea\b)/i.test(after)) return null;
    const what = (m[1] ?? '').toLowerCase();
    const cc = f.containerCount;
    if (/^(container|cntr)/.test(what) || (!what && cc && !piecesWord)) return cc ? { n: cc, of: `${cc} container${cc === 1 ? '' : 's'}` } : null;
    return piecesWord ? { n: +piecesWord[1]!, of: `${piecesWord[1]} ${piecesWord[2]!.toLowerCase()}` } : cc ? { n: cc, of: `${cc} container${cc === 1 ? '' : 's'}` } : null;
  };
  if (w) {
    const n = parseAmount(w[1]!);
    if (n) {
      const one = /^(?:k|كجم|كغم|كغ|كيلو)/i.test(w[2]!) ? n : n * 1000;
      // the words may stand BEFORE the figure: "Each load is about 24 tons" with two trucks is 48 tonnes in all
      const eachBefore = f.trucks && f.trucks > 1 && /\beach\s+(?:load|truck)\b[^.\n\d]{0,20}$/i.test(text.slice(0, w.index!)) ? { n: f.trucks, of: `${f.trucks} trucks` } : null;
      const per = eachBefore ?? unitsOf(text.slice(w.index! + w[0].length, w.index! + w[0].length + 24));
      f.weightKg = per && per.n > 1 ? one * per.n : one;
      if (per && per.n > 1) f.assumptions.push({ field: 'weight_kg', said: `${w[0].trim()} each`, text: `“${w[0].trim()}” is given per unit: multiplied by ${per.of}, ${(one * per.n).toLocaleString('en-US')} kg in total`, taken: { value: String(one * per.n), label: `${(one * per.n).toLocaleString('en-US')} kg in total (${per.of})` }, alternatives: [{ value: String(one), label: `${one.toLocaleString('en-US')} kg in total` }], note: `“${w[0].trim()}” is given per unit: multiplied by ${per.of}` });
    }
  }
  const v = /(\d[\d,.]*)\s*(cbm|m3|m³|cubic met(?:er|re)s?|متر\s*مكعب)/i.exec(text);
  if (v) {
    const one = parseAmount(v[1]!);
    const per = one ? unitsOf(text.slice(v.index! + v[0].length, v.index! + v[0].length + 24)) : null;
    if (one) f.volumeCbm = per && per.n > 1 ? Math.round(one * per.n * 1000) / 1000 : one;
    if (one && per && per.n > 1) f.assumptions.push({ field: 'volume_cbm', said: `${v[0].trim()} each`, text: `“${v[0].trim()}” is given per unit: multiplied by ${per.of}, ${f.volumeCbm} cbm in total`, taken: { value: String(f.volumeCbm), label: `${f.volumeCbm} cbm in total (${per.of})` }, alternatives: [{ value: String(one), label: `${one} cbm in total` }], note: `“${v[0].trim()}” is given per unit: multiplied by ${per.of}` });
  } else {
    const d = /(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m|in(?:ch(?:es)?)?)\b/i.exec(text);
    if (d && f.mode !== 'FCL') {
      const k = /^mm/i.test(d[4]!) ? 0.001 : /^cm/i.test(d[4]!) ? 0.01 : /^in/i.test(d[4]!) ? 0.0254 : 1;
      const each = [d[1]!, d[2]!, d[3]!].map((x) => (parseAmount(x) ?? 0) * k).reduce((a, b) => a * b, 1);
      const count = piecesWord ? +piecesWord[1]! : 1;
      if (each > 0 && each * count < 5000) {
        f.volumeCbm = Math.round(each * count * 1000) / 1000;
        f.assumptions.push({ field: 'volume_cbm', said: d[0].trim(), text: `${f.volumeCbm} cbm worked out from ${count} x ${d[0].trim()}`, taken: { value: String(f.volumeCbm), label: `${f.volumeCbm} cbm (${count} x ${d[0].trim()})` }, alternatives: [], note: `worked out from the dimensions${count > 1 ? ` of ${count} ${piecesWord![2]!.toLowerCase()}` : ''}` });
      }
    }
  }
  // Pieces listed with their sizes are the better source: the volume is their sum, and the weight is theirs when every piece states one.
  // "Pieces: 12 insulated boxes" with "Dims per box: ...": the labelled count is the number of pieces, and of the one size that is given per box
  const counted = +(/^[ \t]*(?:[*•·\-–][ \t]*)?(?:pieces|pcs|quantity|qty|no\.? of (?:pieces|packages|boxes|cartons))[ \t]*:[ \t]*(\d{1,3}(?:,\d{3})+|\d{1,5})(?![\d.,]*\d)(?![ \t]*(?:kgs?|kilograms?|tons?|tonnes?|mts?|lbs?|cbm|m3|m³|x\b|×|containers?|teu|feu)(?![A-Za-z]))/im.exec(rawText)?.[1]?.replace(/,/g, '') ?? 0);
  if (counted > 0) {
    f.pieceCount = counted;
    if (f.pieces?.length === 1 && f.pieces[0]!.qty === 1 && /\b(?:per|each)\s+(?:box|piece|carton|pallet|crate|package)\b/i.test(text)) f.pieces = [{ ...f.pieces[0]!, qty: counted }];
  }
  if (f.pieces?.length) {
    const cm3 = f.pieces.reduce((n, p) => n + p.qty * p.length_cm * p.width_cm * p.height_cm, 0);
    f.volumeCbm = Math.round(cm3 / 1000) / 1000;
    f.assumptions = f.assumptions.filter((a) => a.field !== 'volume_cbm');
    if (f.pieces.every((p) => p.weight_kg != null && p.weight_kg > 0)) {
      f.weightKg = Math.round(f.pieces.reduce((n, p) => n + p.qty * p.weight_kg!, 0) * 1000) / 1000;
      f.assumptions = f.assumptions.filter((a) => a.field !== 'weight_kg');
    }
  }
  const ch = /chargeable\s+weight[^\d\n]{0,15}(\d[\d,.]*)\s*(?:kgs?|kilograms?)/i.exec(text);
  if (ch) f.chargeableKg = parseAmount(ch[1]!) ?? undefined;

  const inc = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/.exec(text.toUpperCase());
  if (inc) f.incoterm = inc[1];
  const date = (re: RegExp) => { const m = re.exec(text); return m ? parseLooseDate(m[1]!, ctx.today) ?? undefined : undefined; };
  const D = DATE_SOURCE;
  f.readyDate = date(new RegExp(String.raw`(?:cargo\s+)?(?:ready|readiness|available|pick-?up)[^.\n]{0,30}?(?:on|by|from|date|:)?\s*${D}`, 'i'));
  f.neededBy = date(new RegExp(String.raw`(?:required|needed|deliver(?:y)?|arrive|arrival|eta)[^.\n]{0,20}?(?:by|before|on|latest|:)\s*${D}`, 'i'));
  const c = /(?:cargo|commodity|goods|product|shipment of|description)\s*(?:is|are|:|-|–)\s*([^\n.;]{3,80})/i.exec(text) ?? /(?:البضاعة|البضائع|نوع البضاعة)\s*[:：-]\s*([^\n.;،]{3,80})/.exec(text);
  if (c) f.goods = c[1]!.trim();
  const cref = /\b(?:our\s+ref(?:erence)?|your\s+ref(?:erence)?|customer\s+ref(?:erence)?|P\.?O\.?|purchase\s+order|order\s+(?:no|number))\s*(?:no\.?|number|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{3,24})/i.exec(text)?.[1];
  if (cref && /\d/.test(cref)) f.customerRef = cref.toUpperCase();

  // transshipment preference: only the customer's own words
  if (DIRECT_RE.test(text)) f.transPref = 'direct_only';
  const via = /\b(?:via|trans-?ship(?:ped|ment)?\s+(?:at|via|in|through))\s+(\p{Lu}[\p{L}' -]{2,30})|عبر\s+([\p{L} ]{2,30})/u.exec(rtext.replace(/\s+/g, ' '));
  if (via && f.mode !== 'FTL' && f.mode !== 'LTL') f.viaHubText = (via[1] ?? via[2])!.trim();

  // what the customer's country convention decides, stated
  const conv = conventionsFor(ctx.companyCountry);
  // words that say WHEN or HOW FAR without giving the value (decision 80): the value is only suggested; the person confirms it with one press
  if (!f.readyDate && /\b(?:ready|readiness|available|pick-?up)\b[^.\n]{0,25}?\bnext\s+week\b/i.test(text)) {
    const monday = new Date(Date.UTC(ctx.today.getUTCFullYear(), ctx.today.getUTCMonth(), ctx.today.getUTCDate() + (7 - ((ctx.today.getUTCDay() + 6) % 7))));
    const iso = monday.toISOString().slice(0, 10);
    f.assumptions.push({ field: 'ready_date', said: 'next week', text: 'The customer wrote “ready next week”. No date is set until you confirm one.', taken: { value: iso, label: iso }, alternatives: [], note: 'next week' });
  }
  if (!f.incoterm && /\bdoor[\s-]*(?:to|2)[\s-]*door\b/i.test(text)) {
    f.assumptions.push({ field: 'incoterm', said: 'door to door', text: 'The customer asked for a door-to-door price and states no Incoterm. Until one is set, prices are compared on the freight only.', taken: { value: 'door_to_door', label: 'door to door' }, alternatives: [], note: 'door to door' });
  }
  const d = { readyDate: f.readyDate, neededBy: f.neededBy };
  f.assumptions.push(...dateAssumptions(text, d, conv.monthFirst));
  f.readyDate = d.readyDate; f.neededBy = d.neededBy;
  const wk = { weightKg: f.weightKg };
  const ton = tonAssumption(text, wk, conv.shortTons);
  if (ton) { f.assumptions.push(ton); f.weightKg = wk.weightKg; }
  return f;
}
