import { z } from 'zod';
import type { JsonReader } from './ports.ts';
import { CURRENCIES, heuristicQuote, stripQuoted, type QuoteOption, type QuoteUnit, type ReadOptions, type ReadQuote, type ReadDecline } from './quotes.ts';
import { scheduleWarnings, type ChargeBasis, type ChargeSection, type QuoteCharge } from './quote-charges.ts';
import { parseAmount, parseLooseDate, round2 } from './text.ts';

/**
 * THE MODEL READS, THE RULES CHECK. With a live model, a partner's quote is read into its full structure (the all-in rate and its basis, every charge line
 * with section and totals, options, the partner's own schedule warnings, what is not included), and the rules stop reading and start checking what the
 * model returned against the mail itself. A check that fails is a DISAGREEMENT:
 *   - about the price itself (a figure that is not in the mail; the model and the rules reading different prices; a price the model calls a refusal):
 *     nothing is taken. Both readings are shown to a person, who chooses.
 *   - about the rest (a part that does not add up, a missing warning, a sailing date in the past): the quote is kept, marked low certainty, with the finding.
 * The schema uses no nullable fields on purpose: the API refuses more than 16 optional fields, and "" / 0 mean "not stated".
 */
export const QUOTE_SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['quote', 'declined', 'options', 'other'], description: 'quote: one price (or one price made of parts). declined: cannot offer. options: SEVERAL alternative prices the sender offers (two carriers, two routings): list them in options and do NOT pick one. other: a question, an acknowledgement, an out-of-office, a request for more details.' },
    currency: { type: 'string', description: 'ISO 4217 of the all-in freight rate, e.g. USD; empty if none' },
    unit_amount: { type: 'number', description: 'the ALL-IN freight rate exactly as quoted (a total line wins over its parts); 0 if none' },
    unit: { type: 'string', enum: ['per_container', 'per_cbm', 'lump_sum', 'none'], description: 'per_cbm covers W/M and R/T; lump_sum is one price for the whole shipment or trip' },
    unit_said: { type: 'string', description: 'the basis in the sender\'s own words, e.g. "W/M", "40HC", "trip"; empty if none' },
    transit_days: { type: 'integer', description: 'the LONGER end of a range; 0 if not stated' },
    etd: { type: 'string', description: 'earliest sailing date YYYY-MM-DD; empty if not stated' },
    valid_until: { type: 'string', description: 'YYYY-MM-DD; empty if not stated' },
    carrier: { type: 'string', description: 'the carrier or line named; empty if none' },
    charges: {
      type: 'array', description: 'EVERY charge line in the mail, including the freight, its parts (ocean freight, BAF), origin local charges, destination charges and others. Copy amounts as written.',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string', enum: ['freight', 'origin', 'destination', 'other'] }, label: { type: 'string' }, currency: { type: 'string' }, amount: { type: 'number' },
          basis: { type: 'string', enum: ['per_cbm', 'per_container', 'per_bl', 'per_shipment', 'flat'] }, basis_said: { type: 'string' },
          qty: { type: 'number', description: 'the quantity the sender multiplied by ("x 7.5"); 0 if none' }, stated_total: { type: 'number', description: 'the line total the sender wrote ("= USD 105.00"); 0 if none' },
          all_in: { type: 'boolean', description: 'true for the all-in / total freight line' }, part: { type: 'boolean', description: 'true for a part that is already inside an all-in line (O/F, BAF listed before an all-in line)' },
        },
        required: ['section', 'label', 'currency', 'amount', 'basis', 'basis_said', 'qty', 'stated_total', 'all_in', 'part'], additionalProperties: false,
      },
    },
    options: {
      type: 'array', description: 'only when outcome is options',
      items: { type: 'object', properties: { currency: { type: 'string' }, unit_amount: { type: 'number' }, unit: { type: 'string', enum: ['per_container', 'per_cbm', 'lump_sum'] }, unit_said: { type: 'string' }, label: { type: 'string', description: 'which option: carrier, routing' } }, required: ['currency', 'unit_amount', 'unit', 'unit_said', 'label'], additionalProperties: false },
    },
    warnings: { type: 'array', items: { type: 'string' }, description: 'the sender\'s own sentences saying the schedule or the cargo will not work (miss the sailing, arrives after your required date, no space). Copy them as written.' },
    not_included: { type: 'array', items: { type: 'string' }, description: 'what the sender says is NOT included or is for someone else\'s account (destination charges, insurance, origin charges for the shipper)' },
    conditions: { type: 'string', description: 'conditions that change the price: subject to space, surcharges that may be added, minimum charge, packing limits; empty if none' },
    confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] },
  },
  required: ['outcome', 'currency', 'unit_amount', 'unit', 'unit_said', 'transit_days', 'etd', 'valid_until', 'carrier', 'charges', 'options', 'warnings', 'not_included', 'conditions', 'confidence'],
  additionalProperties: false,
};

const ChargeZ = z.object({
  section: z.enum(['freight', 'origin', 'destination', 'other']), label: z.string().max(120), currency: z.string().max(8), amount: z.number().min(0).max(1e9),
  basis: z.enum(['per_cbm', 'per_container', 'per_bl', 'per_shipment', 'flat']), basis_said: z.string().max(30), qty: z.number().min(0).max(1e7), stated_total: z.number().min(0).max(1e10), all_in: z.boolean(), part: z.boolean(),
}).strict();
const ModelQuoteZ = z.object({
  outcome: z.enum(['quote', 'declined', 'options', 'other']), currency: z.string().max(8), unit_amount: z.number().min(0).max(1e9), unit: z.enum(['per_container', 'per_cbm', 'lump_sum', 'none']), unit_said: z.string().max(30),
  transit_days: z.number().int().min(0).max(400), etd: z.string().max(12), valid_until: z.string().max(12), carrier: z.string().max(120),
  charges: z.array(ChargeZ).max(60), options: z.array(z.object({ currency: z.string().max(8), unit_amount: z.number().min(0).max(1e9), unit: z.enum(['per_container', 'per_cbm', 'lump_sum']), unit_said: z.string().max(30), label: z.string().max(200) }).strict()).max(12),
  warnings: z.array(z.string().max(400)).max(12), not_included: z.array(z.string().max(300)).max(12), conditions: z.string().max(600), confidence: z.enum(['certain', 'likely', 'unsure']),
}).strict();
export type ModelQuote = z.infer<typeof ModelQuoteZ>;

export const QUOTE_INSTRUCTIONS = `You read a freight partner's email replying to a request for a rate, and return its content in the structure given.
Copy only what the email says; a field that is not stated is "" or 0, never a guess. Amounts are exactly as written (do not multiply, convert or round). If the mail gives the freight as parts and then an all-in or total line, the all-in line is the rate and the parts are marked part. If it gives several ALTERNATIVE prices (different carriers or routings), outcome is "options" and you do not choose one. Origin and destination local charges are not the freight rate. Copy the sender's own warnings about the schedule as written, and list what they say is not included. Dates are YYYY-MM-DD; a day and month with no year means the next time that date comes after the mail date. Ignore quoted earlier messages and signatures.`;

/** Every number written in the text, as numbers: the model may return only figures that are there. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d[\d.,']*\d|\d/g)) {
    const n = parseAmount(m[0]);
    if (n != null) out.push(n);
    for (const part of m[0].split(/[.,']/)) if (/^\d+$/.test(part) && part.length) out.push(Number(part)); // "30-32", "25,000" read apart too
  }
  return out;
}
const inText = (n: number, nums: number[]) => nums.some((x) => Math.abs(x - n) < 0.006);

export interface QuoteChecks { blocking: string[]; notes: string[] }

/**
 * The rules, as checks on what the model returned. `text` is what the model was given. `rules` is what the rules read from the same text, by themselves.
 * Nothing here reads a price: it only says whether the model's reading holds up.
 */
export function checkModelQuote(m: ModelQuote, text: string, rules: ReadQuote | ReadDecline | ReadOptions | null, today: Date): QuoteChecks {
  const blocking: string[] = [];
  const notes: string[] = [];
  const nums = numbersIn(text);
  const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

  if (m.outcome === 'quote') {
    if (!(m.unit_amount > 0) || m.unit === 'none' || !m.currency) blocking.push('The model calls it a quote but gave no rate, basis or currency.');
    // 1. Every figure the model returns must be in the mail. A figure that is not there is invented, and a price that is invented is never taken.
    if (m.unit_amount > 0 && !inText(m.unit_amount, nums)) blocking.push(`The rate the model returned (${m.unit_amount}) does not appear in the mail.`);
    for (const c of m.charges) {
      if (c.amount > 0 && !inText(c.amount, nums)) notes.push(`The ${c.label || 'charge'} line (${money(c.amount, c.currency)}) is not in the mail as the model wrote it: check it.`);
      if (c.stated_total > 0 && !inText(c.stated_total, nums)) notes.push(`The total the model gave for ${c.label || 'a charge'} (${c.stated_total}) is not in the mail.`);
      if (c.qty > 0 && !inText(c.qty, nums)) notes.push(`The quantity the model gave for ${c.label || 'a charge'} (${c.qty}) is not in the mail.`);
    }
    if (m.transit_days > 0 && !inText(m.transit_days, nums)) notes.push(`The transit time the model gave (${m.transit_days} days) is not in the mail.`);
    // 2. Currency.
    const cur = m.currency.toUpperCase();
    if (cur && !/^[A-Z]{3}$/.test(cur)) blocking.push(`“${m.currency}” is not a currency code.`);
    else if (cur && !CURRENCIES.includes(cur)) notes.push(`The currency ${cur} is unusual here: check it.`);
    if (cur && !text.toUpperCase().includes(cur) && !/[$€£]|\bRIYAL|\bDIRHAM|\bDOLLAR|\bEURO|\bQR\b|\bDHS\b/i.test(text)) blocking.push(`The currency (${cur}) is not named anywhere in the mail.`);
    // 3. The parts add up to the all-in line (when both are given, in one currency), and the line arithmetic is the partner's own.
    const allIn = m.charges.find((c) => c.section === 'freight' && c.all_in);
    const parts = m.charges.filter((c) => c.section === 'freight' && c.part && c.currency === allIn?.currency && c.basis === allIn?.basis);
    if (allIn && parts.length > 1) {
      const sum = round2(parts.reduce((t, c) => t + c.amount, 0));
      if (Math.abs(sum - allIn.amount) > 0.01) notes.push(`The parts (${parts.map((p) => p.amount).join(' + ')} = ${sum}) do not add up to the all-in rate (${allIn.amount}).`);
    }
    if (allIn && Math.abs(allIn.amount - m.unit_amount) > 0.001 && m.unit_amount > 0) notes.push(`The all-in line (${allIn.amount}) is not the rate the model reported (${m.unit_amount}).`);
    for (const c of m.charges) if (c.qty > 0 && c.stated_total > 0 && Math.abs(c.amount * c.qty - c.stated_total) > 0.5) notes.push(`${c.label || 'A line'}: ${c.amount} x ${c.qty} is ${round2(c.amount * c.qty)}, the mail says ${c.stated_total}.`);
    // 4. Dates against the mail and the deadline: a sailing date already in the past, or a validity that ends before it.
    const etd = m.etd ? parseLooseDate(m.etd, today) : null;
    const valid = m.valid_until ? parseLooseDate(m.valid_until, today) : null;
    if (m.etd && !etd) notes.push(`The sailing date the model gave (“${m.etd}”) is not a date.`);
    if (m.valid_until && !valid) notes.push(`The validity the model gave (“${m.valid_until}”) is not a date.`);
    if (etd && etd < today.toISOString().slice(0, 10)) notes.push(`The sailing date (${etd}) is already in the past.`);
    // (A validity before the sailing date is NOT a finding: a rate is normally valid for booking, and a sailing later than that is usual.)
    for (const [d, label] of [[m.etd, 'sailing date'], [m.valid_until, 'validity']] as const) if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !inText(Number(d.slice(8, 10)), nums)) notes.push(`The ${label} (${d}) has a day that is not in the mail.`);
  }
  if (m.outcome === 'options') {
    for (const o of m.options) if (!inText(o.unit_amount, nums)) blocking.push(`An option's price (${o.unit_amount}) does not appear in the mail.`);
    if (m.options.length < 2) blocking.push('The model says options but listed fewer than two.');
  }

  // 5. The rules read the same text on their own. Where both read a price and they differ, nobody decides: a person does.
  if (rules?.kind === 'quote' && m.outcome === 'quote') {
    const same = rules.currency === m.currency.toUpperCase() && Math.abs(rules.unit_amount - m.unit_amount) < 0.005 && rules.unit === m.unit;
    if (!same) blocking.push(`The model read ${money(m.unit_amount, m.currency.toUpperCase())} ${m.unit_said ? `per ${m.unit_said}` : m.unit.replace('_', ' ')} and the rules read ${money(rules.unit_amount, rules.currency)} ${rules.unit_said ? `per ${rules.unit_said}` : rules.unit.replace('_', ' ')}.`);
  } else if (rules?.kind === 'quote' && m.outcome === 'declined') {
    blocking.push(`The model reads this as a refusal, but the rules read a price (${money(rules.unit_amount, rules.currency)}).`);
  } else if (rules?.kind === 'declined' && m.outcome === 'quote') {
    notes.push('The rules read this as a refusal, the model reads a price: check the mail.');
  } else if (rules?.kind === 'options' && m.outcome === 'quote') {
    blocking.push('The rules found several priced options in the mail; the model took one price.');
  }
  // 6. A warning the rules can see in the mail and the model left out is added, and said.
  const seen = scheduleWarnings(stripQuoted(text));
  const have = new Set(m.warnings.map((w) => w.toLowerCase().replace(/\s+/g, ' ')));
  for (const w of seen) if (![...have].some((h) => h.includes(w.toLowerCase().slice(0, 40)) || w.toLowerCase().includes(h.slice(0, 40)))) notes.push(`The mail warns “${w}”: the model did not list it, so it was added.`);
  return { blocking, notes };
}

const ZERO = <T,>(v: T | 0 | ''): T | null => (v === 0 || v === '' ? null : (v as T));
const isoDate = (s: string, today: Date) => (s ? parseLooseDate(s, today) : null);

/** The model's reading as the structure the rest of the flow uses. */
function toRead(m: ModelQuote, text: string, today: Date, notes: string[], by: string): ReadQuote {
  const warnings = [...new Set([...m.warnings, ...scheduleWarnings(stripQuoted(text)).filter((w) => !m.warnings.some((h) => h.toLowerCase().includes(w.toLowerCase().slice(0, 40))))])];
  // A partner's own subtotal ("Origin local charges total: 180") is a check on their lines, never another charge: kept out of the lines, said beside them.
  const isSubtotal = (c: ModelQuote['charges'][number]) => c.section !== 'freight' && /\b(sub-?)?total\b|\bttl\b/i.test(c.label) && m.charges.filter((o) => o.section === c.section && o !== c).length >= 1;
  const subtotals = m.charges.filter(isSubtotal);
  const charges: QuoteCharge[] = m.charges.filter((c) => !isSubtotal(c)).map((c) => ({
    section: c.section as ChargeSection, label: c.label || 'Charge', currency: (c.currency || m.currency).toUpperCase(), amount: c.amount, basis: c.basis === 'flat' ? 'flat' : (c.basis as ChargeBasis),
    ...(c.basis_said ? { basis_said: c.basis_said } : {}), qty: ZERO(c.qty), stated_total: ZERO(c.stated_total), ...(c.all_in ? { all_in: true } : {}), ...(c.part ? { part: true } : {}),
  }));
  const chargeNotes = [...m.not_included.map((n) => n.slice(0, 200)), ...notes, ...subtotals.map((c) => `The partner’s own ${c.section} total is ${c.currency || m.currency} ${c.amount}: it is not added again.`)];
  return {
    kind: 'quote', currency: m.currency.toUpperCase(), unit_amount: m.unit_amount, unit: m.unit as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}),
    transit_days: ZERO(m.transit_days), etd: isoDate(m.etd, today), valid_until: isoDate(m.valid_until, today), carrier: ZERO(m.carrier), notes: m.conditions ? m.conditions.slice(0, 500) : null,
    confidence: notes.length ? 'unsure' : m.confidence, read_by: by,
    extras: { charges, warnings: warnings.slice(0, 12), charge_notes: [...new Set(chargeNotes)].slice(0, 16) },
  };
}

export interface ModelRead { read: ReadQuote | ReadDecline | ReadOptions | null; usedModel: boolean; checks: QuoteChecks | null }

/**
 * Reads a partner reply with the model and checks it with the rules. Null `read` with usedModel false means the model could not be used (not set up,
 * the call failed, or its answer did not fit the structure): the caller falls back to the rules, as before.
 */
export async function readQuoteWithModel(mail: { subject: string; body: string; attachments?: string }, ctx: { reader: JsonReader; today: Date; hint?: { container_type: string | null; mode: string | null; purpose?: 'freight' | 'haulage'; volume_cbm?: number | null; weight_kg?: number | null; incoterm?: string | null } }): Promise<ModelRead> {
  const body = stripQuoted(mail.body).slice(0, 12000);
  const text = `Subject: ${mail.subject}\n\n${body}${mail.attachments ? `\n\n--- Attachment text ---\n${mail.attachments.slice(0, 20000)}` : ''}`;
  const h = ctx.hint;
  const ask = h ? `\nMail date: ${ctx.today.toISOString().slice(0, 10)}. We asked for: ${[h.purpose === 'haulage' ? 'a haulage price (one truck or trip)' : null, h.mode, h.container_type, h.volume_cbm ? `${h.volume_cbm} cbm` : null, h.weight_kg ? `${h.weight_kg} kg` : null].filter(Boolean).join(' ') || 'the shipment'}. If a rate sheet lists several sizes or modes, report the price for that one.\n` : '';
  const raw = await ctx.reader.readJson({ name: 'partner_quote', instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: `${ask}\n${text}`, maxTokens: 4000 } as never).catch(() => null);
  const parsed = ModelQuoteZ.safeParse(raw);
  if (!parsed.success) return { read: null, usedModel: false, checks: null };
  const m = parsed.data;
  const by = ctx.reader.id;
  const rules = heuristicQuote(mail, ctx.today, h ? { container_type: h.container_type, mode: h.mode, purpose: h.purpose } : undefined);
  if (m.outcome === 'other') {
    // The model says there is no price. If the rules found one anyway, that is a disagreement: nothing is taken, a person looks.
    if (rules?.kind === 'quote') return { read: { kind: 'options', options: [{ currency: rules.currency, unit_amount: rules.unit_amount, unit: rules.unit, ...(rules.unit_said ? { unit_said: rules.unit_said } : {}), label: 'Read by the rules (the model says the mail has no price)' }], read_by: `${by}+rules disagree`, why: 'The model says this mail contains no price, but the rules read one.' }, usedModel: true, checks: { blocking: ['The model says there is no price; the rules read one.'], notes: [] } };
    return { read: null, usedModel: true, checks: { blocking: [], notes: [] } };
  }
  if (m.outcome === 'declined') {
    const c = checkModelQuote(m, text, rules, ctx.today);
    if (c.blocking.length && rules?.kind === 'quote') return { read: { kind: 'options', options: [{ currency: rules.currency, unit_amount: rules.unit_amount, unit: rules.unit, ...(rules.unit_said ? { unit_said: rules.unit_said } : {}), label: 'Read by the rules (the model reads a refusal)' }], read_by: `${by}+rules disagree`, why: c.blocking.join(' ') }, usedModel: true, checks: c };
    return { read: { kind: 'declined', reason: (m.conditions || m.warnings[0] || m.not_included[0] || null)?.slice(0, 300) ?? null, read_by: by }, usedModel: true, checks: c };
  }
  const checks = checkModelQuote(m, text, rules, ctx.today);
  if (m.outcome === 'options') {
    const options: QuoteOption[] = m.options.map((o) => ({ currency: o.currency.toUpperCase(), unit_amount: o.unit_amount, unit: o.unit as QuoteUnit, ...(o.unit_said ? { unit_said: o.unit_said } : {}), label: o.label.slice(0, 140) }));
    return { read: { kind: 'options', options, read_by: by, ...(checks.blocking.length ? { why: `A check failed: ${checks.blocking.join(' ')}` } : {}) }, usedModel: true, checks };
  }
  if (checks.blocking.length) {
    // The price is in dispute: both readings go to a person, and neither is taken.
    const opts: QuoteOption[] = [{ currency: m.currency.toUpperCase(), unit_amount: m.unit_amount, unit: (m.unit === 'none' ? 'lump_sum' : m.unit) as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}), label: 'Read by the model' }];
    if (rules?.kind === 'quote' && !(rules.currency === m.currency.toUpperCase() && Math.abs(rules.unit_amount - m.unit_amount) < 0.005 && rules.unit === m.unit)) opts.push({ currency: rules.currency, unit_amount: rules.unit_amount, unit: rules.unit, ...(rules.unit_said ? { unit_said: rules.unit_said } : {}), label: 'Read by the rules' });
    const shown = m.unit_amount > 0 ? opts : opts.slice(1);
    if (!shown.length) return { read: null, usedModel: true, checks }; // nothing priced to choose from: a person reads the mail
    return { read: { kind: 'options', options: shown, read_by: `${by}+rules disagree`, why: checks.blocking.join(' ') }, usedModel: true, checks };
  }
  return { read: toRead(m, text, ctx.today, checks.notes, by), usedModel: true, checks };
}

/**
 * How a partner's reply is read. With a quote reader (a live model): the model reads and the rules check; where the model cannot be used the rules read, as
 * before. Without one: the rules. Returns where the reading came from, for the timeline.
 */
export async function readPartnerQuote(mail: { subject: string; body: string; attachments?: string }, ctx: { reader: JsonReader | null; today: Date; hint?: { container_type: string | null; mode: string | null; purpose?: 'freight' | 'haulage'; volume_cbm?: number | null; weight_kg?: number | null; incoterm?: string | null } }): Promise<{ read: ReadQuote | ReadDecline | ReadOptions | null; by: 'model' | 'rules'; checks: QuoteChecks | null }> {
  if (ctx.reader) {
    const m = await readQuoteWithModel(mail, { reader: ctx.reader, today: ctx.today, hint: ctx.hint });
    if (m.usedModel) return { read: m.read, by: 'model', checks: m.checks };
  }
  return { read: heuristicQuote(mail, ctx.today, ctx.hint ? { container_type: ctx.hint.container_type, mode: ctx.hint.mode, purpose: ctx.hint.purpose } : undefined), by: 'rules', checks: null };
}
