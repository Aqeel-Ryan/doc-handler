import { z } from 'zod';
import type { JobInput } from '../jobs.ts';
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
  /** The customer's own reference for this shipment (PO, our ref), to tell a repeat from a duplicate. */
  customer_ref: string | null;
  /** Not job columns, but what a LATE change is usually about: the consignee, notify party or shipper on the documents, and the VGM weight. */
  extra: Record<string, string | number>;
  /** Container, booking and B/L numbers the mail quotes, kept on the job so later mail can be linked to it. */
  ids: string[];
}

const KEYWORDS = /\b(quote|quotation|quoting|rate|rates|enquiry|inquiry|price|pricing|freight|shipment|shipping|fcl|lcl|container|cbm|teu|feu|booking)\b/i;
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
    const raw = await ctx.reader.readJson({
      name: purpose === 'fields' ? 'enquiry_fields' : 'enquiry', instructions: purpose === 'fields' ? FIELDS_INSTRUCTIONS : INSTRUCTIONS, schema: ENQUIRY_SCHEMA,
      text: `Received ${ctx.today.toISOString().slice(0, 10)}\nFrom: ${mail.fromName ?? ''} <${mail.from ?? ''}>\nSubject: ${mail.subject}\n\n${mail.body.slice(0, 8000)}`,
    }).catch(() => null);
    const parsed = EnquiryZ.safeParse(raw);
    if (parsed.success) {
      if (purpose === 'enquiry' && !parsed.data.is_enquiry) return null;
      const { is_enquiry: _is, confidence, unsure_fields, consignee_name, notify_party, shipper_name, vgm_kg, ...rest } = parsed.data;
      const extra = Object.fromEntries(Object.entries({ consignee_name, notify_party, shipper_name, vgm_kg }).filter(([, v]) => v != null && v !== '' && v !== 0));
      return finish(mail, { ...clean(rest), confidence, read_by: ctx.reader.id, ambiguities: [], assumptions: [], customer_ref: null, extra: extra as Record<string, string | number>, ids: [] }, ctx, {}, unsure_fields ?? []);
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

/**
 * The deterministic reader. For a fresh enquiry it wants a place and some sign of cargo (an enquiry that names no route at all is still
 * kept, with what it does say, so the follow-up can ask for the rest); for the details in a later mail it takes whatever is stated.
 */
function heuristicRead(mail: MailText, ctx: EnquiryContext, purpose: 'enquiry' | 'fields'): ReadEnquiry | null {
  const text = `${mail.subject}\n${mail.body.slice(0, 8000)}`;
  const route = findRoute(text, ctx.ports);
  const places = route ? null : findSinglePlaces(text, ctx.ports, purpose === "fields");
  const e: ReadEnquiry = { confidence: route ? 'likely' : 'unsure', read_by: 'rules', ambiguities: [], assumptions: [], customer_ref: null, extra: {}, ids: [] };
  if (route) Object.assign(e, { origin_country: route.from.country, origin_port: route.from.port ?? undefined, destination_country: route.to.country, destination_port: route.to.port ?? undefined });
  if (places?.from) Object.assign(e, { origin_country: places.from.place.country, origin_port: places.from.place.port ?? undefined });
  if (places?.to) Object.assign(e, { destination_country: places.to.place.country, destination_port: places.to.place.port ?? undefined });

  if (/\bFCL\b|full container/i.test(text)) e.mode = 'FCL';
  else if (/\bLCL\b|less than (a )?container|part ?load|consol/i.test(text)) e.mode = 'LCL';

  const cont = /(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)?\b/i.exec(text) ?? /\b(\d{1,3})\s+(20|40|45)\s*(GP|DC|HC|HQ|FT|RF|OT)\b/i.exec(text);
  const single = /\b(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)\b/i.exec(text);
  if (cont) { e.container_count = +cont[1]!; e.container_type = `${cont[2]}${(cont[3] ?? 'GP').toUpperCase().replace('HQ', 'HC')}`; e.mode ??= 'FCL'; }
  else if (single) { e.container_count = 1; e.container_type = `${single[1]}${single[2]!.toUpperCase().replace('HQ', 'HC')}`; e.mode ??= 'FCL'; }

  const w = /(\d[\d,.]*)\s*(?:metric\s+)?(kgs?|kilograms?|tons?|tonnes?|mts?)\b/i.exec(text);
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
      const one = /^k/i.test(w[2]!) ? n : n * 1000;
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
  const air = /\b(?:air ?freight|by air|air cargo|airway bill|awb)\b/i.exec(t);
  if (air) out.push(`Air freight is asked for (“${air[0]}”): this job is set up for sea freight; check what the customer wants.`);
  // More than one container size: a job holds one.
  const sizes = [...t.matchAll(/(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)?\b/gi)].map((m) => `${m[1]} x ${m[2]}${(m[3] ?? 'GP').toUpperCase().replace('HQ', 'HC')}`);
  if (new Set(sizes.map((x) => x.split(' x ')[1])).size > 1) out.push(`More than one container size is asked for (${[...new Set(sizes)].join(', ')}): this job holds the first only. Open a second job or ask for rates for each.`);
  // More than one route: a second shipment in the same mail.
  const names = ports.names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  if (names.length) {
    const alt = `(${names.join('|')})`;
    const pairs = new Set([...t.matchAll(new RegExp(String.raw`\b${alt}\b\s*(?:,\s*[A-Za-z ]{2,20}\s*)?(?:to|->|→|–|-)\s*\b${alt}\b`, 'gi'))].map((m) => `${ports.resolve(m[1]!)?.port ?? m[1]} to ${ports.resolve(m[2]!)?.port ?? m[2]}`));
    if (pairs.size > 1) out.push(`More than one route is asked for (${[...pairs].join('; ')}): this job is for the first only. Open another job for the rest.`);
  }
  return out;
}
