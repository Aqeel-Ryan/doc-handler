import { z } from 'zod';
import type { JobInput, JobPiece } from '../jobs.ts';
import type { JsonReader, MailText, PortIndex } from './ports.ts';
import { findAmbiguities, type Ambiguity, type Assumption } from './ambiguity.ts';
import { externalIds, extractIds } from './identifiers.ts';
import { COUNTRY_CODES, EMAIL_RE, parseAmount, parseLooseDate } from './text.ts';

/**
 * Reading a customer's email as a shipment enquiry. Two readers, same answer shape:
 *   1. the language model (when one is set up), told to copy only what the email says;
 *   2. a deterministic fallback (words, numbers and the port table) that needs nothing external.
 * The model is only asked when a cheap keyword check says the mail could be an enquiry, so ordinary mail costs nothing.
 * A model answer that does not fit the schema is thrown away and the fallback is used.
 */

export interface ReadEnquiry extends JobInput {
  confidence: 'certain' | 'likely' | 'unsure';
  read_by: string;
  /** What could mean two things. The doubtful values are left blank (never guessed) and these become questions for the customer. */
  ambiguities: Ambiguity[];
  /** Readings taken (numeric dates, "tons"): on the job, stated to the customer, corrected when they say otherwise. */
  assumptions: Assumption[];
  /** Things a person must check before anything is sent: dangerous or reefer cargo, more than one container size or shipment in one mail, air freight. Never acted on by the automation. */
  flags?: string[];
  /** How soon the customer needs it, when they say ("urgent", "ASAP", "عاجل"). Kept on the job; it changes nothing by itself. */
  urgency?: 'urgent' | null;
  /** The customer's own reference for this shipment (PO, our ref), to tell a repeat from a duplicate. */
  customer_ref: string | null;
  /** Not job columns, but what a LATE change is usually about: the consignee, notify party or shipper on the documents, and the VGM weight. */
  extra: Record<string, string | number>;
  /** Container, booking and B/L numbers the mail quotes, kept on the job so later mail can be linked to it. */
  ids: string[];
}

const KEYWORDS = /\b(quote|quotation|quoting|rate|rates|enquiry|inquiry|price|pricing|freight|shipment|shipping|fcl|lcl|ftl|ltl|container|cbm|teu|feu|booking|airfreight|awb|pallets?|trucks?)\b|شحن\s*(?:ال)?جوي|شحن\s*بري|شاحنة|شاحنات|شاحنت(?:ين|ان)|منصات/i;
const NOT_AN_ENQUIRY = /\b(unsubscribe|newsletter|out of office|automatic reply|auto-?reply|delivery status notification|undeliverable|invoice\s+no|payment advice)\b/i;
const NO_REPLY = /(^|[^a-z])(no-?reply|donotreply|mailer-daemon|postmaster|notifications?)@/i;

/** The cheap gate. True when the mail is worth reading closely. */
export function looksLikeEnquiry(m: Pick<MailText, 'from' | 'subject' | 'body'>): boolean {
  if (m.from && NO_REPLY.test(m.from)) return false;
  const text = `${m.subject}\n${m.body.slice(0, 6000)}`;
  if (NOT_AN_ENQUIRY.test(text)) return false;
  return KEYWORDS.test(text);
}

const nullable = <T extends z.ZodTypeAny>(t: T) => t.nullable().optional();
const EnquiryZ = z.object({
  is_enquiry: z.boolean(),
  customer_name: nullable(z.string().max(200)),
  direction: nullable(z.enum(['import', 'export', 'transit'])),
  mode: nullable(z.enum(['FCL', 'LCL'])),
  origin_country: nullable(z.string().length(2)),
  origin_port: nullable(z.string().max(120)),
  destination_country: nullable(z.string().length(2)),
  destination_port: nullable(z.string().max(120)),
  commodity: nullable(z.string().max(300)),
  container_type: nullable(z.string().max(30)),
  container_count: nullable(z.number().int().positive().max(10000)),
  weight_kg: nullable(z.number().positive().max(1e9)),
  volume_cbm: nullable(z.number().positive().max(1e7)),
  incoterm: nullable(z.string().max(10)),
  ready_date: nullable(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  required_by: nullable(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  confidence: z.enum(['certain', 'likely', 'unsure']),
  unsure_fields: z.array(z.string().max(40)).max(20).optional(),
  consignee_name: nullable(z.string().max(200)),
  notify_party: nullable(z.string().max(200)),
  shipper_name: nullable(z.string().max(200)),
  vgm_kg: nullable(z.number().min(0).max(1e9)),
}).strict();

const field = (type: unknown) => ({ anyOf: [type, { type: 'null' }] });
export const ENQUIRY_SCHEMA = {
  type: 'object',
  properties: {
    is_enquiry: { type: 'boolean', description: 'true only when the sender is asking for a freight quote or rate for a shipment' },
    customer_name: field({ type: 'string' }),
    direction: field({ type: 'string', enum: ['import', 'export', 'transit'] }),
    mode: field({ type: 'string', enum: ['FCL', 'LCL'] }),
    origin_country: field({ type: 'string', description: 'ISO 3166 alpha-2' }),
    origin_port: field({ type: 'string' }),
    destination_country: field({ type: 'string', description: 'ISO 3166 alpha-2' }),
    destination_port: field({ type: 'string' }),
    commodity: field({ type: 'string' }),
    container_type: field({ type: 'string', description: 'for example 20GP, 40GP, 40HC' }),
    container_count: field({ type: 'integer' }),
    weight_kg: field({ type: 'number' }),
    volume_cbm: field({ type: 'number' }),
    incoterm: field({ type: 'string' }),
    ready_date: field({ type: 'string', description: 'YYYY-MM-DD' }),
    required_by: field({ type: 'string', description: 'YYYY-MM-DD' }),
    confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] },
    // Plain (not nullable) on purpose: the API refuses a schema with more than 16 optional fields. Empty string / 0 means "not stated".
    consignee_name: { type: 'string', description: 'the consignee the sender names or wants on the bill of lading; empty string when not stated' },
    notify_party: { type: 'string', description: 'empty string when not stated' },
    shipper_name: { type: 'string', description: 'empty string when not stated' },
    vgm_kg: { type: 'number', description: 'verified gross mass (VGM) in kilograms; 0 when the sender states none' },
    unsure_fields: { type: 'array', items: { type: 'string' }, description: 'names of the fields above whose value you are not sure the sender meant (for example a place that could be two ports, a date such as 03/04 that reads two ways)' },
  },
  required: ['is_enquiry', 'customer_name', 'direction', 'mode', 'origin_country', 'origin_port', 'destination_country', 'destination_port', 'commodity', 'container_type', 'container_count', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'required_by', 'confidence', 'unsure_fields', 'consignee_name', 'notify_party', 'shipper_name', 'vgm_kg'],
  additionalProperties: false,
};


// ── air and road enquiries (their own reader, so the sea reader's recordings stay valid) ──
const AIR_RE = /\b(?:air\s*freight|airfreight|by\s+air|air\s+cargo|air\s+shipment|airway\s*bill|awb|airport)\b|شحن\s*(?:ال)?جوي|(?:ال)?شحن\s*الجوي|بالطائرة|شحنة\s*جوية|جوًّا|جوا\b|مطار/i;
const ROAD_RE = /\b(?:road\s+freight|by\s+road|by\s+truck|trucking|haulage|ftl|ltl|full\s+truck(?:\s*load)?|part\s*load|truck\s*load|trucks?)\b|شحن\s*بري|نقل\s*بري|بالشاحنة|شاحنة|شاحنات|شاحنت(?:ين|ان)/i;
const SEA_RE = /\b(?:fcl|lcl|container|teu|feu|ocean|sea\s+freight|vessel|20\s*gp|40\s*(?:gp|hc|hq))\b|حاوية|بحري|سفينة/i;
/** True for a mail about air or road cargo (and not about a container): those go to the cargo reader. */
export const looksAirOrRoad = (text: string): boolean => (AIR_RE.test(text) || ROAD_RE.test(text)) && !(SEA_RE.test(text) && !AIR_RE.test(text));

const CargoZ = EnquiryZ.extend({
  mode: nullable(z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL'])),
  pieces: z.array(z.object({ qty: z.number().int().min(0).max(100000), length_cm: z.number().min(0).max(10000), width_cm: z.number().min(0).max(10000), height_cm: z.number().min(0).max(10000), weight_kg: z.number().min(0).max(1e6) }).strict()).max(50).optional(),
  urgency: z.enum(['urgent', 'standard', 'not_stated']).optional(),
  pallet_count: z.number().int().min(0).max(100000).optional(),
}).strict();
export const ENQUIRY_CARGO_SCHEMA = {
  ...ENQUIRY_SCHEMA,
  properties: {
    ...ENQUIRY_SCHEMA.properties,
    mode: field({ type: 'string', enum: ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] }),
    // Plain (not nullable) on purpose, like the fields above: the API refuses more than 16 optional fields. Empty list / 0 / "not_stated" mean "not stated".
    pieces: { type: 'array', description: 'the cargo piece by piece when the sender lists sizes: qty identical pieces, each length x width x height in CENTIMETRES (convert metres and millimetres), weight_kg the weight of ONE piece (0 when not stated); empty list when no sizes are given', items: { type: 'object', properties: { qty: { type: 'integer' }, length_cm: { type: 'number' }, width_cm: { type: 'number' }, height_cm: { type: 'number' }, weight_kg: { type: 'number' } }, required: ['qty', 'length_cm', 'width_cm', 'height_cm', 'weight_kg'], additionalProperties: false } },
    urgency: { type: 'string', enum: ['urgent', 'standard', 'not_stated'], description: 'urgent only when the sender says it is urgent, ASAP, express or needed immediately (including the Arabic words عاجل, مستعجل); standard when they say it is not urgent; otherwise not_stated' },
    pallet_count: { type: 'integer', description: 'number of pallets when stated, else 0' },
  },
  required: [...ENQUIRY_SCHEMA.required, 'pieces', 'urgency', 'pallet_count'],
};
const CARGO_INSTRUCTIONS = `You read an email, in English or Arabic, received by a freight forwarder and decide whether the sender is asking for a quote for moving cargo by AIR or by ROAD (truck).
Copy only what the email actually says. Never guess a value: use null when it is not stated. Weights in kilograms (convert tonnes), volumes in cubic metres, piece sizes in centimetres.
mode: AIR for air freight; FTL for a full truck; LTL for a part load on a truck; FCL or LCL only for sea containers. The origin and destination (origin_port, destination_port) are the airport or place named, in English (for example Incheon, Doha, Dammam); put the country as an ISO 3166 alpha-2 code.
List the cargo piece by piece in pieces when the email gives sizes ("3 pallets 120x80x100 cm", "2 x 60x50x40 cm, 25 kg each"); weight_kg is the weight of ONE piece. The total weight goes in weight_kg only when the email gives a total.
When a value could mean two things, still give your best reading but list its field in unsure_fields.
Set is_enquiry to false for newsletters, invoices, receipts, automatic replies, replies to a quote already sent, and anything that is not a request to move cargo.`;

const INSTRUCTIONS = `You read an email received by a freight forwarder and decide whether the sender is asking for a quote for moving cargo.
Copy only what the email actually says. Never guess a value: use null when it is not stated. Weights in kilograms (convert tonnes), volumes in cubic metres.
Countries are ISO 3166 alpha-2 codes. Dates are YYYY-MM-DD; a day and month with no year means the next time that date comes.
When a value could mean two things, still give your best reading but list its field in unsure_fields.
Set is_enquiry to false for newsletters, invoices, receipts, automatic replies, replies to a quote already sent, and anything that is not a request to move cargo.`;

const FIELDS_INSTRUCTIONS = `You read an email from a customer about a shipment that is already being handled. Copy only the shipment details the email states, whether new or changed: route, mode, cargo, containers, weight, volume, Incoterm, dates.
Never guess a value: use null when it is not stated. Weights in kilograms (convert tonnes), volumes in cubic metres. Countries are ISO 3166 alpha-2 codes. Dates are YYYY-MM-DD.
When a value could mean two things, still give your best reading but list its field in unsure_fields. Always set is_enquiry to true.`;

export interface EnquiryContext { reader: JsonReader | null; ports: PortIndex; tenantCountry: string; today: Date }

/** Details a customer states in a mail that is not a fresh enquiry (an amendment, or the answer to our questions). Null when it states none. */
export async function readFields(mail: MailText, ctx: EnquiryContext): Promise<{ fields: JobInput; extra: Record<string, string | number>; ambiguities: Ambiguity[]; assumptions: Assumption[]; read_by: string } | null> {
  const attempt = async (m: MailText) => {
    const r = await readEnquiryFrom(m, ctx, 'fields');
    if (!r) return null;
    const { confidence: _c, read_by, ambiguities, assumptions, extra, ids: _i, flags: _f, customer_ref: _r, customer_email: _e, customer_name: _n, direction: _d, ...fields } = r;
    return Object.keys(fields).length || Object.keys(extra).length || ambiguities.length ? { fields: fields as JobInput, extra, ambiguities, assumptions, read_by } : null;
  };
  const first = await attempt(mail);
  if (first || !mail.attachmentsText) return first;
  const extra = await mail.attachmentsText().catch(() => '');
  return extra ? attempt({ ...mail, body: `${mail.body}\n\n${extra}`.slice(0, 20000) }) : null;
}

export async function readEnquiry(mail: MailText, ctx: EnquiryContext): Promise<ReadEnquiry | null> {
  if (!looksLikeEnquiry(mail)) return null;
  const first = await readEnquiryFrom(mail, ctx);
  if (first || !mail.attachmentsText) return first;
  // The route may be in an attached enquiry form rather than the email.
  const extra = await mail.attachmentsText().catch(() => '');
  return extra ? readEnquiryFrom({ ...mail, body: `${mail.body}\n\n${extra}`.slice(0, 20000) }, ctx) : null;
}

async function readEnquiryFrom(mail: MailText, ctx: EnquiryContext, purpose: 'enquiry' | 'fields' = 'enquiry'): Promise<ReadEnquiry | null> {
  if (ctx.reader) {
    const cargo = looksAirOrRoad(`${mail.subject}\n${mail.body.slice(0, 6000)}`);
    const raw = await ctx.reader.readJson({
      name: cargo ? 'enquiry_cargo' : purpose === 'fields' ? 'enquiry_fields' : 'enquiry',
      instructions: cargo ? CARGO_INSTRUCTIONS : purpose === 'fields' ? FIELDS_INSTRUCTIONS : INSTRUCTIONS, schema: cargo ? ENQUIRY_CARGO_SCHEMA : ENQUIRY_SCHEMA,
      text: `Received ${ctx.today.toISOString().slice(0, 10)}\nFrom: ${mail.fromName ?? ''} <${mail.from ?? ''}>\nSubject: ${mail.subject}\n\n${mail.body.slice(0, 8000)}`,
    }).catch(() => null);
    const parsed = (cargo ? CargoZ : EnquiryZ).safeParse(raw);
    if (parsed.success) {
      const data = parsed.data as z.infer<typeof CargoZ>;
      if (purpose === 'enquiry' && !data.is_enquiry) return null;
      const { is_enquiry: _is, confidence, unsure_fields, consignee_name, notify_party, shipper_name, vgm_kg, pieces: rawPieces, urgency, pallet_count, ...rest } = data;
      const extra = Object.fromEntries(Object.entries({ consignee_name, notify_party, shipper_name, vgm_kg }).filter(([, v]) => v != null && v !== '' && v !== 0));
      const pieces: JobPiece[] = (rawPieces ?? []).filter((p) => p.qty > 0 && p.length_cm > 0 && p.width_cm > 0 && p.height_cm > 0).map((p) => ({ qty: p.qty, length_cm: p.length_cm, width_cm: p.width_cm, height_cm: p.height_cm, weight_kg: p.weight_kg > 0 ? p.weight_kg : null }));
      const cargoFields: JobInput = { ...(pieces.length ? { pieces } : {}), ...(pallet_count ? { pallet_count } : {}) };
      return finish(mail, { ...clean(rest), ...cargoFields, ...(urgency === 'urgent' ? { urgency: 'urgent' as const } : {}), confidence, read_by: ctx.reader.id, ambiguities: [], assumptions: [], customer_ref: null, extra: extra as Record<string, string | number>, ids: [] }, ctx, {}, unsure_fields ?? []);
    }
  }
  return heuristicRead(mail, ctx, purpose);
}

const clean = (o: Record<string, unknown>): JobInput => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')) as JobInput;

/** Fill what the sender's address and our own country imply, and normalise. */
function finish(mail: MailText, e: ReadEnquiry, ctx: EnquiryContext, said: { origin?: string | null; destination?: string | null } = {}, unsure: string[] = []): ReadEnquiry {
  const out = { ...e };
  if (out.origin_country) out.origin_country = out.origin_country.toUpperCase();
  if (out.destination_country) out.destination_country = out.destination_country.toUpperCase();
  if (out.container_type) out.container_type = out.container_type.toUpperCase().replace(/\s+/g, '');
  // Ports by their canonical name ("Hamad port", "Port of Hamad", "KRPUS" -> "Hamad", "Busan"), so partner lanes and the quote requests use one spelling.
  for (const f of ['origin_port', 'destination_port'] as const) {
    const raw = out[f];
    const hits = raw ? ctx.ports.candidates(raw.split(',')[0]!) : [];
    const place = raw && hits.length === 1 ? hits[0]! : raw ? ctx.ports.resolve(raw) : null;
    if (place?.port) { out[f] = place.port; const c = f === 'origin_port' ? 'origin_country' : 'destination_country'; if (!out[c]) out[c] = place.country; }
  }
  if (!out.direction && out.origin_country && out.destination_country) {
    out.direction = out.destination_country === ctx.tenantCountry ? 'import' : out.origin_country === ctx.tenantCountry ? 'export' : 'transit';
  }
  // Whatever could mean two things is blanked and kept as a question; nothing is silently guessed.
  const text = `${mail.subject}\n${mail.body.slice(0, 8000)}`;
  // The model over-flags: a port our table names once is not in doubt, whatever it says.
  const sure = (f: string) => (f === 'origin_port' || f === 'destination_port') && !!(out as Record<string, unknown>)[f] && ctx.ports.candidates(String((out as Record<string, unknown>)[f]).split(',')[0]!).length === 1;
  const doubts = findAmbiguities(text, out, ctx.ports, said, unsure.filter((f) => !sure(f)), ctx.tenantCountry);
  out.ambiguities = doubts.questions;
  out.assumptions = [...(e.assumptions ?? []).filter((a) => !doubts.assumptions.some((d) => d.field === a.field)), ...doubts.assumptions];
  out.flags = [...new Set([...(out.flags ?? []), ...enquiryFlags(text, ctx.ports)])];
  out.ids = externalIds(extractIds(text));
  out.customer_ref = /\b(?:our\s+ref(?:erence)?|your\s+ref(?:erence)?|customer\s+ref(?:erence)?|P\.?O\.?|purchase\s+order|order\s+(?:no|number))\s*(?:no\.?|number|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{3,24})/i.exec(text)?.[1]?.toUpperCase() ?? null;
  if (mail.from && EMAIL_RE.test(mail.from)) out.customer_email = mail.from.toLowerCase();
  if (!out.customer_name) out.customer_name = mail.fromName?.trim() || (mail.from ? domainName(mail.from) : undefined);
  return out;
}

const domainName = (addr: string): string | undefined => {
  const d = addr.split('@')[1]?.split('.')[0];
  return d ? d.replace(/[-_]/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()) : undefined;
};

export const heuristicEnquiry = (mail: MailText, ctx: EnquiryContext): ReadEnquiry | null => heuristicRead(mail, ctx, 'enquiry');


// ── the deterministic reader's air and road parts (English and Arabic) ──
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** Arabic-Indic digits and separators to plain ones, so one set of patterns reads both. */
export const plainDigits = (t: string): string => t.replace(/[٠-٩]/g, (c) => String(AR_DIGITS.indexOf(c))).replace(/٫/g, '.').replace(/٬/g, ',');

/** Arabic names of the places in the loaded table, to their English name. The spellings people use vary; one that is not here is read by the model, or asked of a person. Not a rule or a rate. */
const AR_PLACES: Array<[string, string]> = [
  ['جبل علي', 'Jebel Ali'], ['أبو ظبي', 'Abu Dhabi'], ['ابو ظبي', 'Abu Dhabi'], ['رأس لفان', 'Ras Laffan'], ['ميناء حمد', 'Hamad'], ['حمد', 'Hamad'], ['مسيعيد', 'Mesaieed'], ['الدوحة', 'Doha'], ['دبي', 'Dubai'],
  ['الشارقة', 'Sharjah'], ['خليفة', 'Khalifa Port'], ['جدة', 'Jeddah'], ['الدمام', 'Dammam'], ['صلالة', 'Salalah'], ['صحار', 'Sohar'], ['بوسان', 'Busan'], ['إنتشون', 'Incheon'], ['انتشون', 'Incheon'], ['إنشون', 'Incheon'], ['انشون', 'Incheon'],
  ['شنغهاي', 'Shanghai'], ['نينغبو', 'Ningbo'], ['يانتيان', 'Yantian'], ['شنتشن', 'Shenzhen'], ['تشينغداو', 'Qingdao'], ['طوكيو', 'Tokyo'], ['يوكوهاما', 'Yokohama'], ['كوبي', 'Kobe'], ['مومباي', 'Mundra'], ['موندرا', 'Mundra'],
  ['اسطنبول', 'Istanbul'], ['إسطنبول', 'Istanbul'], ['مرسين', 'Mersin'], ['هامبورغ', 'Hamburg'], ['روتردام', 'Rotterdam'], ['أنتويرب', 'Antwerp'], ['سنغافورة', 'Singapore'], ['كراتشي', 'Karachi'], ['ممباسا', 'Mombasa'], ['كولومبو', 'Colombo'], ['تشيناي', 'Chennai'],
];
/** For finding the route: airport words and IATA brackets out, Arabic place names and "من ... إلى" turned into English, so the English route readers see one shape. */
export function routeText(t: string): string {
  let x = plainDigits(t).replace(/\(\s*[A-Z]{3}\s*\)/g, ' ').replace(/\b(?:international|intl)\s+airport\b|\bairport\b|\bairfield\b|مطار/gi, ' ');
  for (const [ar, en] of [...AR_PLACES].sort((a, b) => b[0].length - a[0].length)) x = x.split(ar).join(` ${en} `);
  return x.replace(/(^|\s)من(?=\s)/g, ' from').replace(/(^|\s)(?:إلى|الى|إلي)(?=\s)/g, ' to').replace(/[ \t]{2,}/g, ' ');
}

const URGENT_RE = /\b(?:urgent(?:ly)?|asap|as soon as possible|rush|express|emergency|immediately|same[- ]day|next[- ]day)\b|عاجل|مستعجل|بأسرع وقت|فوراً|فورا|طارئ/i;
const NOT_URGENT_RE = /\b(?:not urgent|no rush|non[- ]urgent)\b|غير\s*عاجل/i;
const UNIT_CM = (u: string | undefined): number => (/^mm|^ملم/i.test(u ?? '') ? 0.1 : /^(?:m|متر|م)$/i.test(u ?? '') ? 100 : /^in/i.test(u ?? '') ? 2.54 : 1);
const PIECE_WORD = String.raw`(?:pcs?|pieces?|pallets?|plts?|cartons?|ctns?|boxes|crates|packages?|pkgs?|items?|units?|قطعة|قطع|طرد|طرود|منصة|منصات|صندوق|صناديق|كرتونة|كراتين)`;

/** "3 pallets 120x80x100 cm", "2 x 60x50x40 cm, 25 kg each", "طرد 50×40×30 سم": one entry per size. A size with no unit is read as cm only when it is plausible for a piece. */
export function readPieces(text: string): JobPiece[] {
  const t = plainDigits(text);
  const out: JobPiece[] = [];
  // An optional "2 x" in front is the quantity: "2 x 60 x 50 x 40 cm" is two pieces of 60 x 50 x 40.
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

function cargoMode(text: string): { mode: 'AIR' | 'FTL' | 'LTL'; trucks?: number; truckType?: string } | null {
  if (!looksAirOrRoad(text)) return null;
  if (AIR_RE.test(text)) return { mode: 'AIR' };
  const WORDS: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5 };
  const tm = /\b(\d{1,3}|one|a|an|two|three|four|five)\s*(?:x\s*)?(?:full\s*)?(?:trucks?|lorr(?:y|ies)|truck\s*load)|(\d{1,3})\s*(?:شاحنات|شاحنة)|(شاحنتين|شاحنتان)/i.exec(text);
  const trucks = tm ? [tm[0], String(tm[3] ? 2 : tm[2] ? +tm[2] : (WORDS[tm[1]!.toLowerCase()] ?? +tm[1]!))] as unknown as RegExpExecArray : null;
  const type = /\b(tautliner|flat-?bed|curtain-?sider|reefer|box truck|13\.6\s*m)\b/i.exec(text)?.[1];
  if (/\bftl\b|full\s+truck(?:\s*load)?|truck\s*load\b|شاحنة\s*كاملة/i.test(text) || (trucks && +trucks[1]! >= 1 && !/\bltl\b|part\s*load/i.test(text))) return { mode: 'FTL', trucks: trucks ? +trucks[1]! : undefined, truckType: type?.toUpperCase() };
  if (/\bltl\b|part\s*load|less than (?:a )?truck|groupage|شحنة\s*جزئية|مشتركة|pallets?|منصات|منصة/i.test(text)) return { mode: 'LTL' };
  return null;
}

/**
 * The deterministic reader. For a fresh enquiry it wants a place and some sign of cargo (an enquiry that names no route at all is still
 * kept, with what it does say, so the follow-up can ask for the rest); for the details in a later mail it takes whatever is stated.
 */
function heuristicRead(mail: MailText, ctx: EnquiryContext, purpose: 'enquiry' | 'fields'): ReadEnquiry | null {
  // Arabic words, Arabic-Indic digits and Arabic place names are read only in a mail about air or road cargo; a sea mail is read as it always was (an Arabic sea enquiry goes to a person).
  const rawText = `${mail.subject}\n${mail.body.slice(0, 8000)}`;
  const cargoMail = looksAirOrRoad(rawText);
  const text = cargoMail ? plainDigits(rawText) : rawText;
  const rtext = cargoMail ? routeText(text) : text;
  const route = findRoute(rtext, ctx.ports);
  const places = route ? null : findSinglePlaces(rtext, ctx.ports, purpose === "fields");
  const e: ReadEnquiry = { confidence: route ? 'likely' : 'unsure', read_by: 'rules', ambiguities: [], assumptions: [], customer_ref: null, extra: {}, ids: [] };
  if (route) Object.assign(e, { origin_country: route.from.country, origin_port: route.from.port ?? undefined, destination_country: route.to.country, destination_port: route.to.port ?? undefined });
  if (places?.from) Object.assign(e, { origin_country: places.from.place.country, origin_port: places.from.place.port ?? undefined });
  if (places?.to) Object.assign(e, { destination_country: places.to.place.country, destination_port: places.to.place.port ?? undefined });

  const cm = cargoMode(text);
  if (cm) {
    e.mode = cm.mode;
    if (cm.mode === 'FTL') { if (cm.trucks) e.container_count = cm.trucks; if (cm.truckType) e.container_type = cm.truckType; }
  } else if (/\bFCL\b|full container/i.test(text)) e.mode = 'FCL';
  else if (/\bLCL\b|less than (a )?container|part ?load|consol/i.test(text)) e.mode = 'LCL';
  if (URGENT_RE.test(text) && !NOT_URGENT_RE.test(text)) e.urgency = 'urgent';
  if (cm?.mode === 'AIR' || cm?.mode === 'LTL') {
    const pcs = readPieces(text);
    if (pcs.length) e.pieces = pcs;
    const pal = /(\d{1,5})\s*(?:pallets?\b|plts?\b|منصات|منصة)/i.exec(text);
    if (pal && cm.mode === 'LTL') e.pallet_count = +pal[1]!;
  }

  const cont = /(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)?\b/i.exec(text) ?? /\b(\d{1,3})\s+(20|40|45)\s*(GP|DC|HC|HQ|FT|RF|OT)\b/i.exec(text);
  const single = /\b(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)\b/i.exec(text);
  if (cont) { e.container_count = +cont[1]!; e.container_type = `${cont[2]}${(cont[3] ?? 'GP').toUpperCase().replace('HQ', 'HC')}`; e.mode ??= 'FCL'; }
  else if (single) { e.container_count = 1; e.container_type = `${single[1]}${single[2]!.toUpperCase().replace('HQ', 'HC')}`; e.mode ??= 'FCL'; }

  // Pieces' own weights ("25 kg each") are read apart, so a total weight is the first figure that is not one of them.
  const w = (cargoMail ? /(\d[\d,.]*)\s*(?:metric\s+)?(kgs?|kilograms?|tons?|tonnes?|mts?|كجم|كغم|كغ|كيلوغرام|كيلو|طن)(?![A-Za-z])/i : /(\d[\d,.]*)\s*(?:metric\s+)?(kgs?|kilograms?|tons?|tonnes?|mts?)\b/i).exec(text);
  // "18 tons each", "450 kg per pallet", "0.05 cbm each": a figure for ONE unit is multiplied by the units, and the reading is stated (an assumption the
  // customer sees and can correct), never taken as the total without saying so.
  const pieces = /(\d{1,5})\s*(pallets?|plts?|cartons?|ctns?|packages?|pkgs?|pieces|pcs|boxes|crates|drums|bags|bundles|rolls|coils)\b/i.exec(text);
  const perUnit = (after: string): { n: number; of: string } | null => {
    const m = /^\s*(?:\/|per|a|each|ea\.?)\s*(pallet|plt|carton|ctn|package|pkg|piece|pc|box|crate|drum|bag|bundle|roll|coil|container|cntr|unit)?/i.exec(after);
    if (!m || !/^\s*(?:\/|per|a\b|each|ea\b)/i.test(after)) return null;
    const what = (m[1] ?? '').toLowerCase();
    if (/^(container|cntr)/.test(what) || (!what && e.container_count && !pieces)) return e.container_count ? { n: e.container_count, of: `${e.container_count} container${e.container_count === 1 ? '' : 's'}` } : null;
    return pieces ? { n: +pieces[1]!, of: `${pieces[1]} ${pieces[2]!.toLowerCase()}` } : e.container_count ? { n: e.container_count, of: `${e.container_count} container${e.container_count === 1 ? '' : 's'}` } : null;
  };
  if (w) {
    const n = parseAmount(w[1]!);
    if (n) {
      const one = /^(?:k|كجم|كغم|كغ|كيلو)/i.test(w[2]!) ? n : n * 1000;
      const per = perUnit(text.slice(w.index + w[0].length, w.index + w[0].length + 24));
      e.weight_kg = per && per.n > 1 ? one * per.n : one;
      if (per && per.n > 1) e.assumptions.push({ field: 'weight_kg', said: `${w[0].trim()} each`, taken: { value: String(one * per.n), label: `${(one * per.n).toLocaleString('en-US')} kg in total (${per.of})` }, alternatives: [{ value: String(one), label: `${one.toLocaleString('en-US')} kg in total` }], note: `“${w[0].trim()}” is given per unit: multiplied by ${per.of}` });
    }
  }
  const v = /(\d[\d,.]*)\s*(cbm|m3|m³|cubic met(?:er|re)s?)/i.exec(text);
  if (v) {
    const one = parseAmount(v[1]!);
    const per = one ? perUnit(text.slice(v.index + v[0].length, v.index + v[0].length + 24)) : null;
    if (one) e.volume_cbm = per && per.n > 1 ? Math.round(one * per.n * 1000) / 1000 : one;
    if (one && per && per.n > 1) e.assumptions.push({ field: 'volume_cbm', said: `${v[0].trim()} each`, taken: { value: String(e.volume_cbm), label: `${e.volume_cbm} cbm in total (${per.of})` }, alternatives: [{ value: String(one), label: `${one} cbm in total` }], note: `“${v[0].trim()}” is given per unit: multiplied by ${per.of}` });
  } else {
    // No volume stated, but the size of each piece is: "3 pallets 120x100x150cm".
    const d = /(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|m|in(?:ch(?:es)?)?)\b/i.exec(text);
    if (d) {
      const k = /^mm/i.test(d[4]!) ? 0.001 : /^cm/i.test(d[4]!) ? 0.01 : /^in/i.test(d[4]!) ? 0.0254 : 1;
      const each = [d[1]!, d[2]!, d[3]!].map((x) => (parseAmount(x) ?? 0) * k).reduce((a, b) => a * b, 1);
      const count = pieces ? +pieces[1]! : 1;
      if (each > 0 && each * count < 5000) {
        e.volume_cbm = Math.round(each * count * 1000) / 1000;
        e.assumptions.push({ field: 'volume_cbm', said: d[0].trim(), taken: { value: String(e.volume_cbm), label: `${e.volume_cbm} cbm (${count} x ${d[0].trim()})` }, alternatives: [], note: `worked out from the dimensions${count > 1 ? ` of ${count} ${pieces![2]!.toLowerCase()}` : ''}` });
      }
    }
  }
  // Pieces listed with their sizes are the better source: the volume is their sum, and the weight is theirs when every piece states one. The readings taken above for the same figures are dropped.
  if (e.pieces?.length) {
    const cm3 = e.pieces.reduce((n, p) => n + p.qty * p.length_cm * p.width_cm * p.height_cm, 0);
    e.volume_cbm = Math.round(cm3 / 1000) / 1000;
    e.assumptions = e.assumptions.filter((a) => a.field !== 'volume_cbm');
    if (e.pieces.every((p) => p.weight_kg != null && p.weight_kg > 0)) {
      e.weight_kg = Math.round(e.pieces.reduce((n, p) => n + p.qty * p.weight_kg!, 0) * 1000) / 1000;
      e.assumptions = e.assumptions.filter((a) => a.field !== 'weight_kg');
    }
  }
  const inc = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/.exec(text.toUpperCase());
  if (inc) e.incoterm = inc[1];
  const date = (re: RegExp) => { const m = re.exec(text); return m ? parseLooseDate(m[1]!, ctx.today) ?? undefined : undefined; };
  const D = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[\s/.-]+[A-Za-z]{3,9}\.?[\s/.,-]+(?:\d{4}|\d{2}(?![:\d]))|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}[/.]\d{1,2}(?![/.\d]))`;
  e.ready_date = date(new RegExp(String.raw`(?:cargo\s+)?(?:ready|readiness|available|pick-?up)[^.\n]{0,30}?(?:on|by|from|date|:)?\s*${D}`, 'i'));
  e.required_by = date(new RegExp(String.raw`(?:required|needed|deliver(?:y)?|arrive|arrival)[^.\n]{0,20}?(?:by|before|on|latest|:)\s*${D}`, 'i'));
  const c = /(?:cargo|commodity|goods|product|shipment of|description)\s*(?:is|are|:|-|–)\s*([^\n.;]{3,80})/i.exec(text);
  if (c) e.commodity = c[1]!.trim();
  // What a late change is usually about: the parties on the documents, and the VGM.
  const party = (re: RegExp) => { const v = re.exec(text)?.[1]?.trim().replace(/[,\s]*\s(?:and|but|please|thanks|thank you)\b.*$/i, '').replace(/[,\s]+$/, ''); return v && v.length >= 3 ? v : undefined; };
  const [cn, np, sh] = [party(/\b[Cc]onsignee\b[^\n.]{0,60}?\b(?:to|as|is|be|:)\s+([A-Z][^\n.;]{2,70})/), party(/\b[Nn]otify(?:\s+[Pp]arty)?\b[^\n.]{0,60}?\b(?:to|as|is|be|:)\s+([A-Z][^\n.;]{2,70})/), party(/\b[Ss]hipper\b[^\n.]{0,60}?\b(?:to|as|is|be|:)\s+([A-Z][^\n.;]{2,70})/)];
  if (cn) e.extra.consignee_name = cn;
  if (np) e.extra.notify_party = np;
  if (sh) e.extra.shipper_name = sh;
  const vgm = /\bVGM\b[^\n.]{0,30}?(\d[\d,.]*)\s*(kgs?|tons?|tonnes?|mt)\b/i.exec(text);
  if (vgm) { const n = parseAmount(vgm[1]!); if (n) e.extra.vgm_kg = /^k/i.test(vgm[2]!) ? n : n * 1000; }

  const said = { origin: route?.said.from ?? places?.from?.said ?? null, destination: route?.said.to ?? places?.to?.said ?? null };
  if (purpose === 'enquiry' && !route) {
    // No "from X to Y": worth a job only with a named place and some sign of the cargo; the rest is asked of the customer.
    const cargo = [e.container_type, e.weight_kg, e.volume_cbm, e.incoterm, e.mode, e.commodity].filter(Boolean).length;
    if (!(e.origin_country || e.destination_country) || !cargo) return null;
  }
  if (purpose === 'fields' && !Object.keys(e.extra).length && !Object.keys(e).some((k) => !['confidence', 'read_by', 'ambiguities', 'assumptions', 'customer_ref', 'extra', 'ids', 'flags'].includes(k))) return null;
  return finish(mail, { ...e, direction: undefined }, ctx, said);
}

const PLACE = String.raw`([A-Za-z][A-Za-z .'-]{1,40}(?:,\s*[A-Za-z .]{2,20})?)`;
/** One place named on its own: "destination Jebel Ali", "port of loading: Busan", "deliver to Doha". */
function findSinglePlaces(text: string, ports: PortIndex, loose = false): { from?: { place: NonNullable<ReturnType<PortIndex['resolve']>>; said: string }; to?: { place: NonNullable<ReturnType<PortIndex['resolve']>>; said: string } } | null {
  const flat = text.replace(/\s+/g, ' ');
  // The place is the longest run of words after the cue that is a known place ("Jebel Ali instead" -> "Jebel Ali").
  const get = (re: RegExp) => {
    const m = re.exec(flat);
    if (!m) return undefined;
    const words = m[1]!.trim().split(/\s+/);
    for (let k = Math.min(words.length, 4); k >= 1; k--) {
      const said = words.slice(0, k).join(' ').replace(/[.,;:]+$/, '');
      const place = ports.resolve(said);
      if (place) return { place, said };
    }
    return undefined;
  };
  const to = get(new RegExp(String.raw`(?:destination|deliver(?:y|ed)?\s+to|ship(?:ping)?\s+to|port\s+of\s+discharge|discharge\s+port|\bPOD\b|consignee\s+in|going\s+to${loose ? "|\\bto" : ""})\s*(?:is|will\s+be|:|to|=)?\s*` + PLACE, 'i'));
  const from = get(new RegExp(String.raw`(?:origin|ship(?:ping)?\s+from|port\s+of\s+loading|(?:loading|load)\s+port|\bPOL\b|pick-?up\s+(?:from|in|at)|loading\s+(?:at|in)|coming\s+from${loose ? "|\\bfrom" : ""})\s*(?:is|will\s+be|:|=)?\s*` + PLACE, 'i'));
  return from || to ? { from, to } : null;
}



/** "from Busan to Doha", "Busan to Hamad", "ex Shanghai - Jebel Ali" -> the two places. */
function findRoute(text: string, ports: PortIndex): { from: NonNullable<ReturnType<PortIndex['resolve']>>; to: NonNullable<ReturnType<PortIndex['resolve']>>; said: { from: string; to: string } } | null {
  const flat = text.replace(/\s+/g, ' ');
  const twoPlaces = /(?:\bfrom|\bex)\s+([A-Za-z][A-Za-z .'-]{1,40}?(?:,\s*[A-Za-z .]{2,25}?)?)\s+(?:to|->|→|–|-)\s+([A-Za-z][A-Za-z .'-]{1,40}?(?:,\s*[A-Za-z .]{2,25}?)?)(?=[\s,.;:!?)]|$)/gi;
  for (const m of flat.matchAll(twoPlaces)) {
    const a = ports.resolve(m[1]!.trim());
    const b = ports.resolve(m[2]!.trim());
    if (a && b) return { from: a, to: b, said: { from: m[1]!.trim(), to: m[2]!.trim() } };
  }
  // No "from … to": two known ports or countries joined by "to", "-" or an arrow, anywhere in the text.
  const names = [...ports.names, ...Object.keys(COUNTRY_CODES).sort((x, y) => y.length - x.length)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  const alt = `(${names.join('|')})`;
  const pair = new RegExp(String.raw`\b${alt}\b\s*(?:,\s*[A-Za-z ]{2,20}\s*)?(?:to|->|→|–|-)\s*\b${alt}\b`, 'i').exec(flat);
  if (pair) {
    const a = ports.resolve(pair[1]!);
    const b = ports.resolve(pair[2]!);
    if (a && b) return { from: a, to: b, said: { from: pair[1]!, to: pair[2]! } };
  }
  return null;
}

/**
 * What a person must look at before rate requests go out, whoever read the mail. None of these is acted on: they are said on the job.
 * A missed "dangerous goods" or a dropped second container size is the kind of error that produces a wrong quote nobody notices.
 */
export function enquiryFlags(text: string, ports: PortIndex): string[] {
  const out: string[] = [];
  const t = text.replace(/\s+/g, ' ');
  const dg = /\b(?:dangerous goods?|hazardous|hazmat|haz\b|imdg|imo class|un ?\d{4}|class [1-9](?:\.\d)?\b|msds|flammable|corrosive|lithium batter(?:y|ies))\b|\bDG\b(?! ?free)/i.exec(t);
  if (dg && !/\bnon[- ]?(?:dg|haz(?:ardous)?|dangerous)\b/i.test(t)) out.push(`Dangerous goods are mentioned (“${dg[0]}”): say so in the rate requests; acceptance, rates and documents differ.`);
  const reefer = /\b(?:reefer|refrigerated|frozen|chilled|temperature[- ]controlled|cold chain|RF\b|[-+]?\d{1,2} ?°? ?C\b)/i.exec(t);
  if (reefer) out.push(`Temperature-controlled cargo is mentioned (“${reefer[0].trim()}”): a reefer container and its set temperature must be in the rate requests.`);
  const oog = /\b(?:out of gauge|oog|over-?siz(?:e|ed)|over-?dimension(?:al|ed)?|flat ?rack|open ?top|break ?bulk|heavy lift|project cargo)\b/i.exec(t);
  if (oog) out.push(`Out-of-gauge or special equipment is mentioned (“${oog[0]}”): standard container rates will not apply.`);
  // More than one container size: a job holds one. The same container is often written twice ("2 x 40'HC" in the subject, "2 x 40' High Cube" in the text): a mention with no type
  // ("40'") fits any type of the same size, and "High Cube" is HC, so only a different size (20 and 40) or two different types of one size (40HC and 40GP) are flagged.
  const SIZE_TYPE = String.raw`(?:\s*(GP|DC|HC|HQ|FT|RF|OT)\b|\s+(high[\s-]*cube|standard|general[\s-]*purpose|dry)\b)?`;
  const sized = [...t.matchAll(new RegExp(String.raw`(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?${SIZE_TYPE}`, 'gi'))].map((m) => ({
    qty: m[1]!, size: m[2]!, type: m[3] ? m[3].toUpperCase().replace('HQ', 'HC') : m[4] ? (/high/i.test(m[4]) ? 'HC' : 'GP') : null,
  }));
  const typesOf = (size: string) => new Set(sized.filter((x) => x.size === size && x.type).map((x) => x.type));
  const conflict = new Set(sized.map((x) => x.size)).size > 1 || [...new Set(sized.map((x) => x.size))].some((sz) => typesOf(sz).size > 1);
  if (conflict) out.push(`More than one container size is asked for (${[...new Set(sized.map((x) => `${x.qty} x ${x.size}${x.type ?? ''}`))].join(', ')}): this job holds the first only. Open a second job or ask for rates for each.`);
  // More than one route: a second shipment in the same mail.
  const names = ports.names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  if (names.length) {
    const alt = `(${names.join('|')})`;
    const pairs = new Set([...t.matchAll(new RegExp(String.raw`\b${alt}\b\s*(?:,\s*[A-Za-z ]{2,20}\s*)?(?:to|->|→|–|-)\s*\b${alt}\b`, 'gi'))].map((m) => `${ports.resolve(m[1]!)?.port ?? m[1]} to ${ports.resolve(m[2]!)?.port ?? m[2]}`));
    if (pairs.size > 1) out.push(`More than one route is asked for (${[...pairs].join('; ')}): this job is for the first only. Open another job for the rest.`);
  }
  return out;
}
