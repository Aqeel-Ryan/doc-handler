import { z } from 'zod';
import type { JobInput } from '../jobs.ts';
import type { JsonReader, MailText, PortIndex } from './ports.ts';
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
  },
  required: ['is_enquiry', 'customer_name', 'direction', 'mode', 'origin_country', 'origin_port', 'destination_country', 'destination_port', 'commodity', 'container_type', 'container_count', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'required_by', 'confidence'],
  additionalProperties: false,
};

const INSTRUCTIONS = `You read an email received by a freight forwarder and decide whether the sender is asking for a quote for moving cargo.
Copy only what the email actually says. Never guess a value: use null when it is not stated. Weights in kilograms (convert tonnes), volumes in cubic metres.
Countries are ISO 3166 alpha-2 codes. Dates are YYYY-MM-DD; a day and month with no year means the next time that date comes.
Set is_enquiry to false for newsletters, invoices, receipts, automatic replies, replies to a quote already sent, and anything that is not a request to move cargo.`;

export interface EnquiryContext { reader: JsonReader | null; ports: PortIndex; tenantCountry: string; today: Date }

export async function readEnquiry(mail: MailText, ctx: EnquiryContext): Promise<ReadEnquiry | null> {
  if (!looksLikeEnquiry(mail)) return null;
  const first = await readEnquiryFrom(mail, ctx);
  if (first || !mail.attachmentsText) return first;
  // The route may be in an attached enquiry form rather than the email.
  const extra = await mail.attachmentsText().catch(() => '');
  return extra ? readEnquiryFrom({ ...mail, body: `${mail.body}\n\n${extra}`.slice(0, 20000) }, ctx) : null;
}

async function readEnquiryFrom(mail: MailText, ctx: EnquiryContext): Promise<ReadEnquiry | null> {
  if (ctx.reader) {
    const raw = await ctx.reader.readJson({
      name: 'enquiry', instructions: INSTRUCTIONS, schema: ENQUIRY_SCHEMA,
      text: `Received ${ctx.today.toISOString().slice(0, 10)}\nFrom: ${mail.fromName ?? ''} <${mail.from ?? ''}>\nSubject: ${mail.subject}\n\n${mail.body.slice(0, 8000)}`,
    }).catch(() => null);
    const parsed = EnquiryZ.safeParse(raw);
    if (parsed.success) {
      if (!parsed.data.is_enquiry) return null;
      const { is_enquiry: _is, confidence, ...rest } = parsed.data;
      return finish(mail, { ...clean(rest), confidence, read_by: ctx.reader.id }, ctx);
    }
  }
  return heuristicEnquiry(mail, ctx);
}

const clean = (o: Record<string, unknown>): JobInput => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')) as JobInput;

/** Fill what the sender's address and our own country imply, and normalise. */
function finish(mail: MailText, e: ReadEnquiry, ctx: EnquiryContext): ReadEnquiry {
  const out = { ...e };
  if (out.origin_country) out.origin_country = out.origin_country.toUpperCase();
  if (out.destination_country) out.destination_country = out.destination_country.toUpperCase();
  if (out.container_type) out.container_type = out.container_type.toUpperCase().replace(/\s+/g, '');
  if (!out.direction && out.origin_country && out.destination_country) {
    out.direction = out.destination_country === ctx.tenantCountry ? 'import' : out.origin_country === ctx.tenantCountry ? 'export' : 'transit';
  }
  if (mail.from && EMAIL_RE.test(mail.from)) out.customer_email = mail.from.toLowerCase();
  if (!out.customer_name) out.customer_name = mail.fromName?.trim() || (mail.from ? domainName(mail.from) : undefined);
  return out;
}

const domainName = (addr: string): string | undefined => {
  const d = addr.split('@')[1]?.split('.')[0];
  return d ? d.replace(/[-_]/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()) : undefined;
};

/** The deterministic reader. Requires a found route: an enquiry with no origin or destination is not worth a job. */
export function heuristicEnquiry(mail: MailText, ctx: EnquiryContext): ReadEnquiry | null {
  const text = `${mail.subject}\n${mail.body.slice(0, 8000)}`;
  const route = findRoute(text, ctx.ports);
  if (!route) return null;
  const e: ReadEnquiry = { confidence: 'likely', read_by: 'rules', origin_country: route.from.country, origin_port: route.from.port ?? undefined, destination_country: route.to.country, destination_port: route.to.port ?? undefined };

  if (/\bFCL\b|full container/i.test(text)) e.mode = 'FCL';
  else if (/\bLCL\b|less than (a )?container|part ?load|consol/i.test(text)) e.mode = 'LCL';

  const cont = /(\d{1,3})\s*[x×*]\s*(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)?\b/i.exec(text) ?? /\b(\d{1,3})\s+(20|40|45)\s*(GP|DC|HC|HQ|FT|RF|OT)\b/i.exec(text);
  const single = /\b(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|RF|OT)\b/i.exec(text);
  if (cont) { e.container_count = +cont[1]!; e.container_type = `${cont[2]}${(cont[3] ?? 'GP').toUpperCase().replace('HQ', 'HC')}`; e.mode ??= 'FCL'; }
  else if (single) { e.container_count = 1; e.container_type = `${single[1]}${single[2]!.toUpperCase().replace('HQ', 'HC')}`; e.mode ??= 'FCL'; }

  const w = /(\d[\d,.]*)\s*(kgs?|kilograms?|tons?|tonnes?|mts?)\b/i.exec(text);
  if (w) {
    const n = parseAmount(w[1]!);
    if (n) e.weight_kg = /^k/i.test(w[2]!) ? n : n * 1000;
  }
  const v = /(\d[\d,.]*)\s*(cbm|m3|m³|cubic met(?:er|re)s?)/i.exec(text);
  if (v) e.volume_cbm = parseAmount(v[1]!) ?? undefined;
  const inc = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/.exec(text.toUpperCase());
  if (inc) e.incoterm = inc[1];
  const date = (re: RegExp) => { const m = re.exec(text); return m ? parseLooseDate(m[1]!, ctx.today) ?? undefined : undefined; };
  const D = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)`;
  e.ready_date = date(new RegExp(String.raw`(?:cargo\s+)?(?:ready|readiness|available|pick-?up)[^.\n]{0,30}?(?:on|by|from|date|:)?\s*${D}`, 'i'));
  e.required_by = date(new RegExp(String.raw`(?:required|needed|deliver(?:y)?|arrive|arrival)[^.\n]{0,20}?(?:by|before|on|latest|:)\s*${D}`, 'i'));
  const c = /(?:cargo|commodity|goods|product|shipment of|description)\s*(?:is|are|:|-|–)\s*([^\n.;]{3,80})/i.exec(text);
  if (c) e.commodity = c[1]!.trim();

  return finish(mail, { ...e, direction: undefined }, ctx);
}

/** "from Busan to Doha", "Busan to Hamad", "ex Shanghai - Jebel Ali" -> the two places. */
function findRoute(text: string, ports: PortIndex): { from: NonNullable<ReturnType<PortIndex['resolve']>>; to: NonNullable<ReturnType<PortIndex['resolve']>> } | null {
  const flat = text.replace(/\s+/g, ' ');
  const twoPlaces = /(?:\bfrom|\bex)\s+([A-Za-z][A-Za-z .'-]{1,40}?(?:,\s*[A-Za-z .]{2,25}?)?)\s+(?:to|->|→|–|-)\s+([A-Za-z][A-Za-z .'-]{1,40}?(?:,\s*[A-Za-z .]{2,25}?)?)(?=[\s,.;:!?)]|$)/gi;
  for (const m of flat.matchAll(twoPlaces)) {
    const a = ports.resolve(m[1]!.trim());
    const b = ports.resolve(m[2]!.trim());
    if (a && b) return { from: a, to: b };
  }
  // No "from … to": two known ports or countries joined by "to", "-" or an arrow, anywhere in the text.
  const names = [...ports.names, ...Object.keys(COUNTRY_CODES).sort((x, y) => y.length - x.length)].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  const alt = `(${names.join('|')})`;
  const pair = new RegExp(String.raw`\b${alt}\b\s*(?:,\s*[A-Za-z ]{2,20}\s*)?(?:to|->|→|–|-)\s*\b${alt}\b`, 'i').exec(flat);
  if (pair) {
    const a = ports.resolve(pair[1]!);
    const b = ports.resolve(pair[2]!);
    if (a && b) return { from: a, to: b };
  }
  return null;
}
