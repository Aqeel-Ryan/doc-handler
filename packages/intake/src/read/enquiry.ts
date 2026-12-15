import { z } from 'zod';
import { chargeableWeight, DEFAULT_VOLUMETRIC_DIVISOR, type JsonReader, type PortResolver } from '@spot/kernel';
import { stripQuoted } from '@spot/mail';
import { BLOCKING_FIELDS, FIELD_LABEL, blocks, missingFor, modeContradiction, placeQuestion, type Missing } from './ambiguity.ts';
import { isReeferBox, type CargoChecks, type CargoFacts } from '@spot/kernel/cargo';
import { readCargoFacts } from './cargo-facts.ts';
import { mergeCargoFacts, mergeCargoFlags } from './cargo-merge.ts';
import { scrubAddresses } from '../sort/rules.ts';
import { CARGO_MODEL_KEYS, CARGO_MODEL_PROPERTIES, CargoModelZ, groundModelCargo, type ModelCargo } from './cargo-model.ts';
import { MAIL_READING_BLOCK, wrapEmail } from './prompt-blocks.ts';
import { enquiryFlags, findSecondLeg, looksLikeEnquiry, readFacts, statesCargoFact, type Facts } from './enquiry-rules.ts';
import { arabicContainerTypes, arabicModeStated, type CountNoun } from './arabic.ts';
import { appearsIn, countWordsIn, datesIn, incotermSpelled, numberAppears } from './ground.ts';
import { externalIds, extractIds } from './identifiers.ts';
import { resolvePlace, routeText } from './route.ts';
import { readTwoLegs, type TwoLegs } from './two-legs.ts';
import { DATE_SOURCE, EMAIL_RE, plainDigits } from './text.ts';
import type { Assumption, Equipment, Flag, MailText, Mode, Piece, PossibleSecondLeg, Question, ReadPlace } from './types.ts';

export { enquiryFlags, looksLikeEnquiry, readPieces } from './enquiry-rules.ts';
export type { Facts } from './enquiry-rules.ts';

/**
 * Reading a customer's text as ONE lane: origin to destination in one mode with that mode's equipment, plus the cargo facts of the RFQ.
 *   1. rules first (words, numbers and the place resolver), English and Arabic;
 *   2. the model, through the JsonReader interface, when the cheap gate says it could be an enquiry: for what the rules left open and, on every such mail (round 4.0, also when the rules read the lane
 *      completely), for the five cargo facts, which the rules cross-check (cargo-merge.ts);
 *   3. the rules CHECK the model: every value must appear in the mail text (normalised) or it is dropped.
 * A place is never guessed: what the resolver cannot pin down stays as the text as written, with status uncertain. A second leg is only REPORTED.
 */

export interface EnquiryContext {
  reader: JsonReader | null;
  /** Already `withAliases(company aliases).withHome(company country)`. */
  resolver: PortResolver;
  /** ISO 3166 alpha-2 of the company: decides numeric dates (month/day only for US and PH) and tons. */
  companyCountry: string;
  today: Date;
  /** The company's volumetric divisor (cm3 per kg, from Settings) for the chargeable weight of an air enquiry. The readers have no database: the caller loads it. */
  volumetricDivisor?: number;
}

export interface EnquiryRead {
  mode: Mode | null;
  origin: ReadPlace;
  dest: ReadPlace;
  equipment: Equipment;
  /** The customer's company as written in the mail when the mail names one (the sender's display name for a plain mail); never invented. */
  customerName: string | null;
  customerEmail: string | null;
  customerRef: string | null;
  cargo: {
    goods: string | null; weightKg: number | null; volumeCbm: number | null; pieces: Piece[];
    dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean;
    incoterm: string | null; readyDate: string | null; neededBy: string | null; urgency: 'urgent' | null;
  };
  /** The customer's preference only: "direct only", or "via Jebel Ali". Never a second lane. */
  transshipment: { pref: 'direct_only' | 'acceptable' | 'via_hub'; viaHub: ReadPlace | null };
  flags: Flag[];
  /**
   * What the customer stated about the pieces (size, weight, stackable, dangerous goods, temperature), each with its sentence (decision 49). Read by the rules; when the enquiry model was asked it read
   * them too, and only a fact both agree on is here (how 'agreed'); without the model's reading nothing is here (the rules' facts go to `cargoChecks`, why 'rules_only'). Empty when nothing was stated.
   */
  cargoFacts: CargoFacts;
  /** The facts the model and the rules did not agree on (they differ, or only one read it): never shown as a fact; a person confirms or removes each ("check this", decisions 43 and 60). */
  cargoChecks: CargoChecks;
  assumptions: Assumption[];
  questions: Question[];
  missing: Missing[];
  /** Partner requests wait: a blocking gap or question, or a place nobody has confirmed yet. */
  blocks: boolean;
  /** The customer's words about a second leg. With `secondLane` set the lane is made; without it the coordinator is asked. */
  possibleSecondLeg: PossibleSecondLeg | null;
  /** Decision 7: both legs were stated plainly, so this is lane 2 (`dest` is then where lane 1 ends). */
  secondLane?: TwoLegs['second'];
  /** Container, booking and B/L numbers the mail quotes, kept to link later mail. */
  ids: string[];
  confidence: 'certain' | 'likely' | 'unsure';
  readBy: 'rules' | 'model' | 'rules+model';
  /** The model was asked and failed (an API error); the rules read stands. */
  modelFailed: boolean;
}

/** What reading a mail gave. A failed model call is never "not an enquiry". */
export type EnquiryResult =
  | { status: 'read'; read: EnquiryRead }
  | { status: 'not_enquiry'; by: 'rules' | 'model'; reason: string }
  /** The model call FAILED and the rules could not read it: a person looks (triage kind processing_failed). */
  | { status: 'failed'; reason: string }
  /** It passed the gate but nothing could be read and the model had no usable answer: a person looks (triage kind unreadable). */
  | { status: 'unread'; reason: string };

// ── the model ──
const BaseZ = z.object({
  is_enquiry: z.boolean(), customer_name: z.string().max(200), mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL', 'none']),
  origin: z.string().max(120), destination: z.string().max(120), goods: z.string().max(300),
  container_type: z.string().max(30), container_count: z.number().int().min(0).max(10000), trucks: z.number().int().min(0).max(1000), truck_type: z.string().max(40),
  pallets: z.number().int().min(0).max(100000), pieces: z.number().int().min(0).max(100000),
  weight_kg: z.number().min(0).max(1e9), volume_cbm: z.number().min(0).max(1e7), incoterm: z.string().max(10),
  ready_date: z.string().max(10), needed_by: z.string().max(10),
  transshipment: z.enum(['direct_only', 'via_hub', 'none']), via_hub: z.string().max(120),
  confidence: z.enum(['certain', 'likely', 'unsure']), unsure_fields: z.array(z.string().max(40)).max(20),
});
/** The lane-and-cargo fields every enquiry-like reader shares (the classifier, the colleague's request and the image reader build on it). */
export type ModelEnquiry = z.infer<typeof BaseZ>;
/**
 * The enquiry reader's own answer: the shared fields, plus the five cargo facts each with its sentence (round 3.3), parsed apart: an answer whose cargo part does not fit is still read for the lane,
 * and its cargo is null (the model's cargo reading failed: the rules' facts stand, as when the model is not asked).
 */
export type ModelEnquiryAnswer = ModelEnquiry & { cargo: ModelCargo | null };

// Plain (not nullable) on purpose: the model API refuses a schema with many optional fields. "" and 0 mean "not stated".
const str = (description: string) => ({ type: 'string', description });
/** The shared fields (no cargo facts): the classifier and the colleague's request schema are built from this one, so their schemas do not grow with the enquiry's. */
export const ENQUIRY_BASE_SCHEMA = {
  type: 'object',
  properties: {
    is_enquiry: { type: 'boolean', description: 'true only when the sender is asking for a freight quote or rate for a shipment' },
    customer_name: str('the sender\'s company as written in the mail; empty when not stated'),
    mode: { type: 'string', enum: ['FCL', 'LCL', 'AIR', 'FTL', 'LTL', 'none'], description: 'FCL full container, LCL part container, AIR air freight, FTL full truck, LTL part truck load; none when the mail does not say' },
    origin: str('the place the cargo ships from, copied exactly as written in the mail (in the language written); empty when not stated'),
    destination: str('the place the cargo goes to, copied exactly as written in the mail; empty when not stated'),
    goods: str('the cargo, copied as written; empty when not stated'),
    container_type: str('for example 20GP, 40GP, 40HC; empty when the mail does not say the type'),
    container_count: { type: 'integer', description: 'number of containers; 0 when not stated' },
    trucks: { type: 'integer', description: 'number of trucks; 0 when not stated' },
    truck_type: str('for example tautliner, flatbed, reefer; empty when not stated'),
    pallets: { type: 'integer', description: 'number of pallets; 0 when not stated' },
    pieces: { type: 'integer', description: 'number of pieces or cartons; 0 when not stated' },
    weight_kg: { type: 'number', description: 'total weight in kilograms (convert tonnes); 0 when not stated' },
    volume_cbm: { type: 'number', description: 'total volume in cubic metres; 0 when not stated' },
    incoterm: str('EXW, FOB, CIF ...; empty when not stated'),
    ready_date: str('YYYY-MM-DD when the cargo is ready for pickup; empty if unstated'),
    needed_by: str('YYYY-MM-DD when the cargo is needed at destination; exclude deadlines to reply or submit a quote; empty if unstated'),
    transshipment: { type: 'string', enum: ['direct_only', 'via_hub', 'none'], description: 'direct_only when the customer says direct only / no transshipment; via_hub when the customer names a transshipment port; else none' },
    via_hub: str('the named transshipment port as written; empty when none'),
    confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] },
    unsure_fields: { type: 'array', items: { type: 'string' }, description: 'names of the fields above whose value you are not sure the sender meant' },
  },
  required: ['is_enquiry', 'customer_name', 'mode', 'origin', 'destination', 'goods', 'container_type', 'container_count', 'trucks', 'truck_type', 'pallets', 'pieces', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'needed_by', 'transshipment', 'via_hub', 'confidence', 'unsure_fields'],
  additionalProperties: false,
};
/** The enquiry reader's schema: the shared fields and the five cargo facts (P15). */
export const ENQUIRY_SCHEMA = {
  ...ENQUIRY_BASE_SCHEMA,
  properties: { ...ENQUIRY_BASE_SCHEMA.properties, ...CARGO_MODEL_PROPERTIES },
  required: [...ENQUIRY_BASE_SCHEMA.required, ...CARGO_MODEL_KEYS],
};
export const ENQUIRY_INSTRUCTIONS = `You read an email received by a freight forwarder, in English or Arabic, and decide whether the sender is asking for a quote to move cargo as one shipment from one place to one place.
${MAIL_READING_BLOCK}
When the email names a second leg (for example by sea to a port, then by truck inland), describe the first leg only; a person handles the second.
<example>
Email: "Please quote 2 x 40HC Shanghai to Jebel Ali by sea, then trucking to Riyadh." Read: mode FCL, origin Shanghai, destination Jebel Ali, container_type 40HC, container_count 2. The truck leg to Riyadh is the second leg: leave it out.
</example>
When a value could mean two things, give your best reading and list its field in unsure_fields.
Cargo facts (piece_size, piece_weight, stackable, dangerous_goods, temperature): fill one only when the customer states it, and copy into its sentence the one sentence or line of the email that states it, exactly as written. A total weight of the shipment is not a piece weight. Leave a fact empty (0, "" or not_stated) when the email does not state it. Fill the cargo facts whatever you decide for is_enquiry.
Set is_enquiry to true for a request to move cargo, also when the email does not say "quote" or "please": an email that describes cargo it wants shipped (for export, for import, or the pieces of a shipment) and asks nothing else of us is a request to move cargo, even when the destination or the mode is missing. An email that gives a route, or says "please advise", "can you handle this" or "transport ... please", is a request to move cargo whatever else it says. Set it to false for newsletters, invoices, receipts, automatic replies, replies to a quote already sent, an email that says in its own words that it follows an earlier exchange ("as discussed", "as agreed", "following our call", "the quote you sent", "our booking") and any other mail.`;

const MODE_WORDS: Record<Mode, RegExp> = {
  FCL: /\bfcl\b|container|\b(?:20|40|45)\s*['’]?\s*(?:ft|gp|dc|hc|hq|rf|ot|fr)\b|full container|open[\s-]*top|flat[\s-]*rack|\breefer\s*(?:20|40)\b|حاوية|حاويات/i,
  LCL: /\blcl\b|less than (?:a )?container|consol|part\s*container|\bcbm\b|m3|m³|مجمع|جزئي|مجمعة/i,
  AIR: /air\s*freight|airfreight|by\s+air|air\s+cargo|awb|airport|شحن\s*جوي|جوي|الطائرة|مطار/i,
  FTL: /\bftl\b|full\s+truck|truck|lorry|trailer|شاحنة|شاحنات|شاحنت/i,
  LTL: /\bltl\b|part\s*load|groupage|pallet|less than (?:a )?truck|منصة|منصات|جزئية|مشتركة/i,
};
/**
 * The container type as the model wrote it, to a code (round 7.3, decision 72). The model is asked for "20GP, 40GP, 40HC" but answers in the customer's words too ("40ft reefer", "reefer 40ft", "40 open top",
 * "40FR", "20 flat rack"); a phrase it wrote is read here, never trusted: the code must then appear in the mail (containerTypeAppears). Reefer, open top and flat rack exist in 20 and 40 only (a 45 foot one: null,
 * so the person is asked, as the rules do).
 */
const TYPE_CODE: Record<string, 'GP' | 'HC' | 'RF' | 'OT' | 'FR'> = { GP: 'GP', DC: 'GP', DV: 'GP', STD: 'GP', STANDARD: 'GP', HC: 'HC', HQ: 'HC', HIGHCUBE: 'HC', RF: 'RF', REEFER: 'RF', REFRIGERATED: 'RF', OT: 'OT', OPENTOP: 'OT', FR: 'FR', FLATRACK: 'FR' };
const TYPE_WORD = 'GP|DC|DV|STD|STANDARD|HC|HQ|HIGHCUBE|RF|REEFER|REFRIGERATED|OT|OPENTOP|FR|FLATRACK';
export function modelContainerType(t: string): string | null {
  const u = t.toUpperCase().replace(/[\s'’`.\-_]+/g, '');
  const front = new RegExp(`^(20|40|45)(?:FT|FEET|FOOT)?(${TYPE_WORD})(?:CONTAINER|BOX)?$`).exec(u);
  const back = front ? null : new RegExp(`^(${TYPE_WORD})(?:CONTAINER|BOX)?(20|40|45)(?:FT|FEET|FOOT)?$`).exec(u);
  const m = front ? [front[0], front[1], front[2]] : back ? [back[0], back[2], back[1]] : null;
  if (!m) return null;
  const size = m[1]!, code = TYPE_CODE[m[2]!];
  if (!code || (size === '45' && (code === 'RF' || code === 'OT' || code === 'FR'))) return null;
  return `${size}${code}`;
}
const containerTypeAppears = (t: string, text: string): boolean => {
  const m = /^(20|40|45)(GP|HC|RF|OT|FR)$/.exec(t.toUpperCase());
  if (!m) return false;
  if (arabicContainerTypes(text).has(m[0])) return true;
  const c = text.toUpperCase().replace(/[\s'’-]+/g, '');
  const alt: Record<string, string> = { GP: 'GP|DC|STANDARD', HC: 'HC|HQ|HIGHCUBE', RF: 'RF|REEFER|REFRIGERATED', OT: 'OT|OPENTOP', FR: 'FR|FLATRACK' };
  const long: Record<string, string> = { RF: 'REEFER|REFRIGERATED', OT: 'OPENTOP', FR: 'FLATRACK' };   // "reefer 40ft", "open top 20", "flat rack 40"
  return new RegExp(`${m[1]}(?:FT|FEET|FOOT)?(?:${alt[m[2]!]})`).test(c) || (!!long[m[2]!] && new RegExp(`(?:${long[m[2]!]})(?:CONTAINER|BOX)?${m[1]}`).test(c));
};

/** Keeps only what the mail itself holds. Everything else the model said is dropped, never kept as a guess. */
export function groundModel(m: ModelEnquiry, text: string, today: Date): Partial<Facts> {
  const out: Partial<Facts> = {};
  const first = (s: string) => s.split(',')[0]!.trim();
  const place = (s: string) => {
    if (appearsIn(s, text)) return s.trim();
    const head = first(s);
    return s.includes(',') && !/^[A-Za-z]{2}$/.test(head) && appearsIn(head, text) ? head : undefined;
  };
  const counts = (n: number, noun: CountNoun) => n > 0 && (numberAppears(n, text, [1]) || countWordsIn(text, noun).has(n)) ? n : undefined;
  if (m.customer_name && appearsIn(m.customer_name, text)) out.customerName = m.customer_name.trim();
  if (m.mode !== 'none' && (MODE_WORDS[m.mode].test(text) || arabicModeStated(m.mode, text))) out.mode = m.mode;
  const o = m.origin ? place(m.origin) : undefined; if (o) out.originText = o;
  const d = m.destination ? place(m.destination) : undefined; if (d) out.destText = d;
  if (m.goods && appearsIn(m.goods, text)) out.goods = m.goods.trim();
  const ct = m.container_type ? modelContainerType(m.container_type) : null;
  if (ct && containerTypeAppears(ct, text)) { out.containerType = ct; out.containerSize = ct.slice(0, 2); }
  const cc = counts(m.container_count, 'container'); if (cc) out.containerCount = cc;
  const tr = counts(m.trucks, 'truck'); if (tr) out.trucks = tr;
  if (m.truck_type && appearsIn(m.truck_type, text)) out.truckType = m.truck_type.toUpperCase();
  const pa = counts(m.pallets, 'pallet'); if (pa) out.pallets = pa;
  const pi = counts(m.pieces, 'piece'); if (pi) out.pieceCount = pi;
  if (m.weight_kg > 0 && numberAppears(m.weight_kg, text, [1, 1000, 907.185, 0.45359237])) out.weightKg = m.weight_kg;   // kilograms, tonnes, US tons, or pounds
  if (m.volume_cbm > 0 && numberAppears(m.volume_cbm, text, [1])) out.volumeCbm = m.volume_cbm;
  if (m.incoterm && (new RegExp(`\\b${m.incoterm.replace(/[^A-Za-z]/g, '')}\\b`, 'i').test(text) || incotermSpelled(m.incoterm, text)) && /^(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)$/i.test(m.incoterm)) out.incoterm = m.incoterm.toUpperCase();
  const replyDeadline = new RegExp(String.raw`\b(?:repl(?:y|ies)|respond|responses?|quot(?:e|es|ation|ations)|offers?|rates?)\s+(?:(?:is|are)\s+due\s+)?(?:by|before|no later than)\s+${DATE_SOURCE}`, 'gi');
  const dates = datesIn(plainDigits(text).replace(replyDeadline, ''), today);
  if (/^\d{4}-\d{2}-\d{2}$/.test(m.ready_date) && dates.has(m.ready_date)) out.readyDate = m.ready_date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(m.needed_by) && dates.has(m.needed_by)) out.neededBy = m.needed_by;
  if (m.transshipment === 'direct_only' && /direct|no\s+trans|non-?stop|مباشر|بدون/i.test(text)) out.transPref = 'direct_only';
  if (m.transshipment === 'via_hub' && m.via_hub && appearsIn(m.via_hub, text)) { out.transPref = 'via_hub'; out.viaHubText = m.via_hub.trim(); }
  return out;
}

const hasSignal = (f: Facts) => !!(f.containerCount || f.containerType || f.weightKg || f.volumeCbm || f.incoterm || f.mode || f.goods || f.pallets || f.trucks);
/**
 * G3 (round 4.0): a request on its face. A NEW mail (not a reply: the model is told a reply to a quote is not an enquiry) that asks us outright to quote or to move the cargo ("please quote", "can you
 * handle this?", "we need to ship ...", "send us your rate") AND describes the shipment (a route the rules read, or a cargo fact they read: G2). Against it the model's "not an enquiry" does not turn
 * the mail away: it is read, and a flag (check_enquiry) tells the person to check that it is one. Otherwise the model's "no" stands and the mail stays a card for a person, as before: an ask with
 * only "see the attached" is the classifier's to place, and a cargo description with no ask may be the details of a shipment already under discussion. The bare nouns "quote", "enquiry" and "RFQ"
 * are NOT an ask here ("your shipping enquiry", "Your questions on RFQ-2026-0042").
 */
const ASKS_US = /\b(?:(?:please|pls|kindly)\s+(?:quote|send\s+(?:us\s+|me\s+)?(?:your\s+|a\s+)?(?:rates?|prices?|quot(?:e|ation)|offer))|quote\s+(?:me|us|for)|(?:request(?:ing)?|need|want|looking\s+for)\s+(?:a\s+|your\s+)?(?:quot(?:e|ation)|rates?|price|offer)\b|(?:can|could|would)\s+you\s+(?:please\s+)?(?:ship|help|handle|arrange|move|transport|quote|offer)\b|(?:need|want|looking|wish|would\s+like)\s+to\s+(?:ship|move|send|transport)\b|your\s+(?:best\s+)?(?:rates?|price|offer)\b)/i;
const REPLY_SUBJECT = /^\s*(?:re|aw|sv|antw|رد)\s*:/i;
export const asksToMoveCargo = (mail: Pick<MailText, 'subject'>, text: string, rules: Pick<Facts, 'routeFound'>): boolean =>
  !REPLY_SUBJECT.test(mail.subject) && ASKS_US.test(scrubAddresses(text)) && (rules.routeFound || statesCargoFact(text));

/** Old rule: a route is an enquiry; otherwise a named place with some sign of the cargo. */
const qualifies = (f: Facts) => f.routeFound || ((!!f.originText || !!f.destText) && hasSignal(f));
const complete = (f: Facts) => {
  if (!f.mode || !f.originText || !f.destText) return false;
  switch (f.mode) {
    case 'FCL': return !!(f.containerType && f.containerCount);
    case 'LCL': return !!(f.volumeCbm && f.weightKg);
    case 'AIR': return !!((f.weightKg || f.volumeCbm) || f.pieceCount);
    case 'FTL': return !!f.trucks;
    case 'LTL': return !!(f.pallets || f.weightKg || f.volumeCbm);
  }
};

const SPLIT_MAIL = (mail: MailText) => `${mail.subject}\n${mail.body.slice(0, 8000)}`;

/** The rules alone, no model. Null when the text does not read as an enquiry. */
export function readEnquiryRules(mail: MailText, ctx: EnquiryContext): EnquiryRead | null {
  const text = SPLIT_MAIL(mail);
  const facts = readFacts(text, ctx);
  return qualifies(facts) ? assemble(facts, text, mail, ctx, { readBy: 'rules', confidence: facts.routeFound ? 'likely' : 'unsure', modelFailed: false }) : null;
}

/** The model's reading of the text, checked against the text. Null when the model gave nothing usable; `failed` says an API error happened. */
export async function askModel<T>(taskName: string, instructions: string, schema: Record<string, unknown>, text: string, ctx: Pick<EnquiryContext, 'reader' | 'today'>, parse: (raw: unknown) => T | null): Promise<{ data: T | null; failed: boolean }> {
  const reader = ctx.reader;
  if (!reader) return { data: null, failed: false };
  const before = reader.failures ?? 0;
  const raw = await reader.readJson({ name: taskName, instructions, schema, text: `Received ${ctx.today.toISOString().slice(0, 10)}\n\n${wrapEmail(text.slice(0, 8000))}` }).catch(() => null);
  const failed = (reader.failures ?? 0) > before;
  return { data: failed ? null : parse(raw), failed };
}
/** The exact text the model is given for an enquiry: one function, so the recording run and the product ask the same question (and meet the same cassette). */
export const enquiryModelText = (mail: MailText): string => `From: ${mail.fromName ?? ''} <${mail.from ?? ''}>\nSubject: ${mail.subject}\n\n${mail.body}`;
export const parseModel = (raw: unknown): ModelEnquiryAnswer | null => {
  const p = BaseZ.safeParse(raw);
  if (!p.success) return null;
  const c = CargoModelZ.safeParse(raw);
  return { ...p.data, cargo: c.success ? c.data : null };
};

/** Merge: a rule's value stands; the model fills only what the rules left blank. */
export function mergeFacts(rules: Facts, model: Partial<Facts>): Facts {
  const out: Facts = { ...rules, fromModel: new Set(rules.fromModel), assumptions: [...rules.assumptions] };
  for (const [k, v] of Object.entries(model)) {
    if (v === undefined || k === 'fromModel' || k === 'assumptions') continue;
    if ((out as unknown as Record<string, unknown>)[k] === undefined) { (out as unknown as Record<string, unknown>)[k] = v; out.fromModel.add(k); }
  }
  return out;
}

/** Reads a customer's mail as an enquiry. `mail.body` is the customer's own text (the caller has unwrapped a forward). */
export async function readEnquiry(mail: MailText, ctx: EnquiryContext): Promise<EnquiryResult> {
  if (!looksLikeEnquiry({ from: mail.from, subject: mail.subject, body: mail.body })) return { status: 'not_enquiry', by: 'rules', reason: 'no shipping words, or automatic or bulk mail' };
  const text = SPLIT_MAIL(mail);
  const rules = readFacts(text, ctx);
  const rulesQualify = qualifies(rules);
  const rulesOnly = (modelFailed: boolean, modelCargo: CargoFacts | null = null): EnquiryResult => ({ status: 'read', read: assemble(rules, text, mail, ctx, { readBy: 'rules', confidence: rules.routeFound ? 'likely' : 'unsure', modelFailed, modelCargo }) });
  if (rulesQualify && !ctx.reader) return rulesOnly(false);

  // Round 4.0 (the owner's order): the model is asked on EVERY mail that reaches here, also when the rules read the lane completely, so every cargo fact and the dangerous-goods and temperature flags
  // have a second reading (agree: shown; differ or one reading: a person checks). Only mail the sorter settled as an RFQ (or a person chose to read) reaches readEnquiry: decision 32 holds.
  const { data, failed } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(mail), ctx, parseModel);
  const modelCargo = data?.cargo ? groundModelCargo(data.cargo, text) : null;
  // the rules read the lane completely: the lane stays the rules' own reading (as before round 4.0); the model's answer is used for the cargo facts and the two flags only
  if (rulesQualify && complete(rules)) return rulesOnly(failed, modelCargo);
  if (data) {
    // the model says "not an enquiry": the mail is not made an RFQ and is NOT dropped either: the caller keeps a card for a person (by: 'model'), UNLESS the rules see a request on its face (G3)
    const overruled = !data.is_enquiry && asksToMoveCargo(mail, text, rules);
    if (!data.is_enquiry && !overruled) return { status: 'not_enquiry', by: 'model', reason: 'the model read it as not a request to move cargo' };
    const merged = mergeFacts(rules, groundModel(data, text, ctx.today));
    const unsure = data.unsure_fields;
    const extraFlags: Flag[] = overruled ? [{ kind: 'check_enquiry', text: 'The model did not read this mail as a request to move cargo, but it asks us for a price or for our help and names the cargo, so it was read as an enquiry: check that it is one.' }] : [];
    return { status: 'read', read: assemble(merged, text, mail, ctx, { readBy: rulesQualify ? 'rules+model' : 'model', confidence: overruled ? 'unsure' : data.confidence, modelFailed: false, unsure, modelCargo, extraFlags }) };
  }
  if (rulesQualify) return { status: 'read', read: assemble(rules, text, mail, ctx, { readBy: 'rules', confidence: rules.routeFound ? 'likely' : 'unsure', modelFailed: failed }) };
  return failed ? { status: 'failed', reason: 'the model call failed and the rules could not read the mail' } : { status: 'unread', reason: 'it looks like an enquiry but could not be read' };
}

/** The model's field names to the question field and the fact that holds the value. */
const UNSURE: Record<string, { field: string; fact: keyof Facts }> = {
  origin: { field: 'origin', fact: 'originText' }, destination: { field: 'destination', fact: 'destText' }, mode: { field: 'mode', fact: 'mode' },
  container_type: { field: 'container_type', fact: 'containerType' }, container_count: { field: 'count', fact: 'containerCount' }, trucks: { field: 'trucks', fact: 'trucks' },
  pallets: { field: 'pallets', fact: 'pallets' }, weight_kg: { field: 'kg', fact: 'weightKg' }, volume_cbm: { field: 'cbm', fact: 'volumeCbm' },
  goods: { field: 'goods', fact: 'goods' }, incoterm: { field: 'incoterm', fact: 'incoterm' }, ready_date: { field: 'ready_date', fact: 'readyDate' }, needed_by: { field: 'needed_by', fact: 'neededBy' },
};

/** Builds the answer from the facts: resolves the places for the mode, works out the equipment, the questions, flags and second-leg report. */
export function assemble(f: Facts, text: string, mail: MailText | null, ctx: EnquiryContext, how: { readBy: EnquiryRead['readBy']; confidence: EnquiryRead['confidence']; modelFailed: boolean; unsure?: string[]; /** The enquiry model's grounded cargo facts; null or absent when the model was not asked about them (the rules' facts then go to the person as 'rules_only' checks). */ modelCargo?: CargoFacts | null; /** Flags the caller adds (check_enquiry). */ extraFlags?: Flag[] }): EnquiryRead {
  const plain = plainDigits(text);
  const mode = f.mode ?? null;
  const assumptions: Assumption[] = [...f.assumptions];
  const questions: Question[] = [];
  const ask = (q: Question | null) => { if (q && !questions.some((x) => x.field === q.field)) questions.push(q); };

  let origin = resolvePlace(ctx.resolver, f.originText, mode);
  let dest = resolvePlace(ctx.resolver, f.destText, mode);
  for (const [field, p] of [['origin', origin], ['destination', dest]] as const) {
    if (p.status === 'known' && p.assumed) assumptions.push({ field, said: p.text, text: `“${p.text}” ${p.assumed}`, taken: { value: p.code, label: `${p.name} (${p.code})` }, alternatives: [], note: p.assumed });
  }
  ask(placeQuestion('origin', origin));
  ask(placeQuestion('destination', dest));

  // the model's own doubts about a blocking value it supplied become a question (never a guess); about the rest, a stated assumption
  const unsureQ: string[] = [];
  for (const u of how.unsure ?? []) {
    const m = UNSURE[u];
    if (!m || !f.fromModel.has(m.fact)) continue;
    if ((m.field === 'origin' && origin.status === 'known') || (m.field === 'destination' && dest.status === 'known')) continue;
    if (BLOCKING_FIELDS.includes(m.field)) {
      unsureQ.push(m.field);
      ask({ field: m.field, said: String(f[m.fact] ?? ''), text: `Please confirm ${FIELD_LABEL[m.field] ?? m.field}.`, options: [], note: 'not sure what was meant' });
    } else assumptions.push({ field: m.field, said: String(f[m.fact] ?? ''), text: `${FIELD_LABEL[m.field] ?? m.field} was read from the mail but is not certain`, taken: { value: String(f[m.fact] ?? ''), label: String(f[m.fact] ?? '') }, alternatives: [], note: 'read from the mail, not certain' });
  }
  if (unsureQ.includes('origin')) origin = { status: 'empty', text: origin.text };
  if (unsureQ.includes('destination')) dest = { status: 'empty', text: dest.text };

  // equipment, only the keys the mode has and the mail stated (the places above may still move: see below)
  const equipment: Equipment = {};
  let weightKg = f.weightKg ?? null; const volumeCbm = f.volumeCbm ?? null;
  const hasContainers = !!(f.containerCount || f.containerSize);
  let effectiveMode = mode;
  const modeQ = modeContradiction(mode, hasContainers);
  if (modeQ) { ask(modeQ); effectiveMode = null; }
  switch (mode) {
    case 'FCL':
      if (f.containerType) equipment.container_type = f.containerType;
      else if (f.containerSize) ask({ field: 'container_type', said: `${f.containerSize}'`, text: `Which ${f.containerSize}-foot container type?`, options: [{ value: `${f.containerSize}GP`, label: `${f.containerSize}GP (standard)` }, { value: `${f.containerSize}HC`, label: `${f.containerSize}HC (high cube)` }], note: `a ${f.containerSize}-foot container: standard or high cube` });
      if (f.containerCount) equipment.count = f.containerCount;
      break;
    case 'LCL': if (volumeCbm) equipment.cbm = volumeCbm; if (weightKg) equipment.kg = weightKg; break;
    case 'AIR': {
      if (f.pieceCount) equipment.pieces = f.pieceCount;
      if (f.chargeableKg) equipment.chargeable_kg = f.chargeableKg;
      else if (weightKg && volumeCbm) {
        // the chargeable weight is the greater of the actual and the volumetric weight (the company's divisor): the one function in the kernel, and stated
        const divisor = ctx.volumetricDivisor ?? DEFAULT_VOLUMETRIC_DIVISOR;
        const ch = chargeableWeight({ actualKg: weightKg, volumeCbm, divisor })!;
        const vol = ch.volumetricKg!;
        equipment.chargeable_kg = ch.chargeableKg;
        assumptions.push({ field: 'chargeable_kg', said: `${weightKg} kg, ${volumeCbm} cbm`, text: `Chargeable weight worked out as the greater of ${weightKg} kg actual and ${vol} kg volumetric (${volumeCbm} cbm at ${divisor} cm³ per kg): ${equipment.chargeable_kg} kg`, taken: { value: String(equipment.chargeable_kg), label: `${equipment.chargeable_kg} kg` }, alternatives: [], note: 'worked out from the weight and volume' });
      }
      break;
    }
    case 'FTL': if (f.trucks) equipment.trucks = f.trucks; if (f.truckType) equipment.truck_type = f.truckType; break;
    case 'LTL': if (f.pallets) equipment.pallets = f.pallets; if (weightKg) equipment.kg = weightKg; if (volumeCbm) equipment.cbm = volumeCbm; break;
    default: break;
  }
  if (!mode) weightKg = f.weightKg ?? null;

  // the dangerous-goods and temperature flags follow the cargo facts' rule (round 4.0): shown when the rules and the model both read it; a check for the person when only one did (or the model was not asked)
  const flags = [...mergeCargoFlags(enquiryFlags(text, ctx.resolver), how.modelCargo ?? null), ...(how.extraFlags ?? [])];
  const second = findSecondLeg(routeText(plain), mode);
  // decision 7: a plainly stated sea leg ends lane 1 at its port; with a plain road leg after it, Spot makes lane 2
  const legs = readTwoLegs(routeText(plain), {
    resolver: ctx.resolver, mode: effectiveMode, origin, destination: dest, equipment, weightKg, volumeCbm, pallets: f.pallets ?? null,
    reefer: flags.some((x) => x.kind === 'reefer' || x.kind === 'check_reefer'), outOfGauge: flags.some((x) => x.kind === 'out_of_gauge'),   // a temperature the mail mentions is enough: a shared truck would be the worse mistake
  });
  if (legs.loadReason) flags.push({ kind: 'second_lane_load', text: legs.loadReason });
  if (legs.hub) dest = legs.hub;
  // a road leg was seen but is not certain: a person is asked, whatever words the customer used
  const possibleLeg = legs.notOnward && second.leg?.kind === 'two_modes' ? null
    : second.leg ?? (legs.seen && !legs.second ? { kind: 'two_modes' as const, evidence: legs.seen } : null);

  let viaHub: ReadPlace | null = null;
  if (f.viaHubText) { const p = resolvePlace(ctx.resolver, f.viaHubText, 'FCL'); if (p.status === 'known') viaHub = p; }
  const pref = f.transPref === 'direct_only' ? 'direct_only' : viaHub ? 'via_hub' : 'acceptable';

  const customerEmail = mail?.from && EMAIL_RE.test(mail.from) ? mail.from.toLowerCase() : null;
  const customerName = f.customerName ?? (mail?.fromName?.trim() || null);
  const laneFacts = { mode: effectiveMode, origin, destination: dest, equipment, goods: f.goods, weightKg, volumeCbm, readyDate: f.readyDate, incoterm: f.incoterm };
  const missing = missingFor(laneFacts, questions.map((q) => q.field));
  const places = [origin, dest].filter((p) => p.status !== 'empty');
  const cargo = mergeCargoFacts(readCargoFacts(text), how.modelCargo ?? null);
  const read: EnquiryRead = {
    mode: effectiveMode, origin, dest, equipment, customerName, customerEmail, customerRef: f.customerRef ?? null,
    // a reefer container named in the mail is a reefer; while the temperature check is open the mark stays off until a person answers it (round 5.0)
    cargo: {
      goods: f.goods ?? null, weightKg, volumeCbm, pieces: f.pieces ?? [],
      dangerousGoods: flags.some((x) => x.kind === 'dangerous_goods'), reefer: flags.some((x) => x.kind === 'reefer') || (isReeferBox(equipment.container_type) && !flags.some((x) => x.kind === 'check_reefer')), outOfGauge: flags.some((x) => x.kind === 'out_of_gauge'),
      incoterm: f.incoterm ?? null, readyDate: f.readyDate ?? null, neededBy: f.neededBy ?? null, urgency: f.urgency ?? null,
    },
    transshipment: { pref, viaHub },
    flags, cargoFacts: cargo.facts, cargoChecks: cargo.checks, assumptions, questions, missing, blocks: blocks(missing, questions, places),
    possibleSecondLeg: possibleLeg, secondLane: legs.second, ids: externalIds(extractIds(plain)),
    confidence: how.confidence, readBy: how.readBy, modelFailed: how.modelFailed,
  };
  return read;
}

/** The customer's own words only: the quoted history and signature cut off. Convenience for callers that hold a whole mail text. */
/** A reader's assumption as it is stored: the words, and for a value the mail only hints at, the value a person can confirm (decision 80). One shape for every path that makes an RFQ. */
export const assumptionNote = (a: Assumption): { field: string; text: string; suggest?: string } => ({ field: a.field, text: a.text, ...(a.note === 'next week' || a.note === 'door to door' ? { suggest: a.taken.value } : {}) });

export const newTextOf = (body: string): string => stripQuoted(body);
