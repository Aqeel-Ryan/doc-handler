import { z } from 'zod';
import { appearsIn, numbersIn as figuresIn, parseLooseDate, plainDigits, round2 } from '@spot/intake';
import type { Coverage, PartnerDecline, PartnerOptions, PartnerQuoteRead, QuoteUnit } from '../contracts.ts';
import { expiredWarning, scheduleWarnings, type ChargeBasis, type ChargeLine, type ChargeSection } from './charges.ts';
import { coverageSaid, limitedSaid, routingSaid } from './coverage.ts';
import { CURRENCIES } from './currencies.ts';
import type { RulesRead } from './rules.ts';

/**
 * THE MODEL READS, THE RULES CHECK. With a live model, a partner's reply is read into its full structure and the rules stop reading and start checking what the
 * model returned against the mail itself. A check that fails is a DISAGREEMENT:
 *   - about the price itself (a figure that is not in the mail; the model and the rules reading different prices; a price the model calls a refusal): nothing is taken.
 *   - about the rest (a part that does not add up, a missing warning, a sailing date in the past): the quote is kept, marked low certainty, with the finding.
 * Routing and coverage are read by the rules first; the model only fills what the rules left open, and only what its own quoted words in the mail support.
 * The schema uses no optional fields on purpose (the API refuses more than 24): every property is required and "" / 0 mean "not stated".
 */
const UNITS = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'lump_sum'] as const;
const BASES = ['per_cbm', 'per_container', 'per_bl', 'per_shipment', 'flat', 'per_kg', 'per_truck', 'per_pallet', 'per_awb'] as const;
const KINDS = ['', 'port', 'airport', 'door'] as const;

export const QUOTE_SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['quote', 'declined', 'options', 'other'], description: 'quote: one price (or one price made of parts). declined: cannot offer. options: SEVERAL alternative prices the sender offers (two carriers, two routings): list them in options and do NOT pick one. other: a question, an acknowledgement, an out-of-office, a request for more details.' },
    currency: { type: 'string', description: 'ISO 4217 of the all-in freight rate, e.g. USD; empty if none' },
    unit_amount: { type: 'number', description: 'the ALL-IN freight rate exactly as quoted (a total line wins over its parts); 0 if none' },
    unit: { type: 'string', enum: [...UNITS, 'none'], description: 'what the rate is per: per_cbm covers W/M and R/T; per_kg for air; per_truck for a truck or a trip; per_pallet; lump_sum is one price for the whole shipment or trip' },
    unit_said: { type: 'string', description: 'the basis in the sender\'s own words, e.g. "W/M", "40HC", "trip", "kg"; empty if none' },
    transit_days: { type: 'integer', description: 'the LONGER end of a range; 0 if not stated' },
    etd: { type: 'string', description: 'earliest sailing or departure date YYYY-MM-DD; empty if not stated' },
    valid_until: { type: 'string', description: 'YYYY-MM-DD; empty if not stated' },
    carrier: { type: 'string', description: 'the carrier or line named; empty if none' },
    routing: { type: 'string', enum: ['none', 'direct', 'via_hub'], description: 'ONLY when the sender says so: "direct", or via / transshipment at a port. none if not said.' },
    via_port: { type: 'string', description: 'the transshipment port exactly as the sender wrote it; empty if none' },
    coverage_from: { type: 'string', enum: [...KINDS], description: 'where the rate STARTS, from the sender\'s own words ("door to door", "CY/CY", "ex works pickup"); empty if not said. Never worked out from the mode or route.' },
    coverage_to: { type: 'string', enum: [...KINDS], description: 'where the rate STOPS, from the sender\'s own words ("port to port", "DAP Riyadh", "excluding inland haulage"); empty if not said. Never worked out from the mode or route.' },
    covers_to: { type: 'string', description: 'the place the rate runs to, as written ("Riyadh"); empty if not said' },
    coverage_text: { type: 'string', description: 'the sender\'s own phrase that says where the rate starts or stops, copied exactly; empty if none' },
    charges: {
      type: 'array', description: 'EVERY charge line in the mail, including the freight, its parts (ocean freight, BAF), origin local charges, destination charges and others. Copy amounts as written.',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string', enum: ['freight', 'origin', 'destination', 'other'] }, label: { type: 'string' }, currency: { type: 'string' }, amount: { type: 'number' },
          basis: { type: 'string', enum: [...BASES] }, basis_said: { type: 'string' },
          qty: { type: 'number', description: 'the quantity the sender multiplied by ("x 7.5"); 0 if none' }, stated_total: { type: 'number', description: 'the line total the sender wrote ("= USD 105.00"); 0 if none' },
          all_in: { type: 'boolean', description: 'true for the all-in / total freight line' }, part: { type: 'boolean', description: 'true for a part that is already inside an all-in line (O/F, BAF listed before an all-in line)' },
        },
        required: ['section', 'label', 'currency', 'amount', 'basis', 'basis_said', 'qty', 'stated_total', 'all_in', 'part'], additionalProperties: false,
      },
    },
    options: {
      type: 'array', description: 'only when outcome is options',
      items: { type: 'object', properties: { currency: { type: 'string' }, unit_amount: { type: 'number' }, unit: { type: 'string', enum: [...UNITS] }, unit_said: { type: 'string' }, label: { type: 'string', description: 'which option: carrier, routing' } }, required: ['currency', 'unit_amount', 'unit', 'unit_said', 'label'], additionalProperties: false },
    },
    warnings: { type: 'array', items: { type: 'string' }, description: 'the sender\'s own sentences saying the schedule or the cargo will not work (miss the sailing, arrives after your required date, no space). Copy them as written.' },
    not_included: { type: 'array', items: { type: 'string' }, description: 'what the sender says is NOT included or is for someone else\'s account (destination charges, insurance, origin charges for the shipper)' },
    conditions: { type: 'string', description: 'conditions that change the price: subject to space, surcharges that may be added, minimum charge, packing limits; empty if none' },
    confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] },
  },
  required: ['outcome', 'currency', 'unit_amount', 'unit', 'unit_said', 'transit_days', 'etd', 'valid_until', 'carrier', 'routing', 'via_port', 'coverage_from', 'coverage_to', 'covers_to', 'coverage_text', 'charges', 'options', 'warnings', 'not_included', 'conditions', 'confidence'],
  additionalProperties: false,
};

const ChargeZ = z.object({
  section: z.enum(['freight', 'origin', 'destination', 'other']), label: z.string().max(120), currency: z.string().max(8), amount: z.number().min(0).max(1e9),
  basis: z.enum(BASES), basis_said: z.string().max(30), qty: z.number().min(0).max(1e7), stated_total: z.number().min(0).max(1e10), all_in: z.boolean(), part: z.boolean(),
}).strict();
export const ModelQuoteZ = z.object({
  outcome: z.enum(['quote', 'declined', 'options', 'other']), currency: z.string().max(8), unit_amount: z.number().min(0).max(1e9), unit: z.enum([...UNITS, 'none']), unit_said: z.string().max(30),
  transit_days: z.number().int().min(0).max(400), etd: z.string().max(12), valid_until: z.string().max(12), carrier: z.string().max(120),
  routing: z.enum(['none', 'direct', 'via_hub']), via_port: z.string().max(100), coverage_from: z.enum(KINDS), coverage_to: z.enum(KINDS), covers_to: z.string().max(100), coverage_text: z.string().max(200),
  charges: z.array(ChargeZ).max(60), options: z.array(z.object({ currency: z.string().max(8), unit_amount: z.number().min(0).max(1e9), unit: z.enum(UNITS), unit_said: z.string().max(30), label: z.string().max(200) }).strict()).max(12),
  warnings: z.array(z.string().max(400)).max(12), not_included: z.array(z.string().max(300)).max(12), conditions: z.string().max(600), confidence: z.enum(['certain', 'likely', 'unsure']),
}).strict();
export type ModelQuote = z.infer<typeof ModelQuoteZ>;

export const QUOTE_INSTRUCTIONS = `You read a freight partner's email replying to a request for a rate, and return its content in the structure given.
Copy only what the email says; a field that is not stated is "" or 0 (routing "none"), never a guess. Amounts are exactly as written (do not multiply, convert or round). If the mail gives the freight as parts and then an all-in or total line, the all-in line is the rate and the parts are marked part. If it gives several ALTERNATIVE prices (different carriers or routings), outcome is "options" and you do not choose one. Origin and destination local charges are not the freight rate. Copy the sender's own warnings about the schedule as written, and list what they say is not included. Routing is "direct" or "via_hub" ONLY when the sender says so in words; coverage (where the rate starts and stops: door, port, airport) ONLY from the sender's own phrase, copied exactly into coverage_text, never worked out from the mode, the route or the Incoterm. Dates are YYYY-MM-DD; a day and month with no year means the next time that date comes after the mail date. Ignore quoted earlier messages and signatures.`;

const inText = (n: number, nums: number[]) => nums.some((x) => Math.abs(x - n) < 0.006);
/** Every number written in the text, as numbers: the model may return only figures that are there. */
export const numbersIn = (text: string): number[] => [...figuresIn(plainDigits(text))];

export interface QuoteChecks { blocking: string[]; notes: string[] }

const DIRECT_WORDS = /direct|non-?stop|no\s+trans-?ship|مباشر/i;
const nullIfEmpty = <T extends string>(v: T | ''): T | null => (v === '' ? null : v);

/**
 * Routing and coverage: the rules' reading of the mail wins; the model's is kept only where the rules read nothing AND the mail holds the words it relies on
 * (via_port, covers_to and the coverage phrase must appear in the mail). Pure; the notes say what was dropped.
 */
export function groundWhere(m: ModelQuote, text: string): { routing: 'direct' | 'via_hub' | null; via_port: string | null; coverage: Coverage | null; notes: string[] } {
  const notes: string[] = [];
  const said = routingSaid(text);
  let routing: 'direct' | 'via_hub' | null = null;
  let via_port: string | null = null;
  if (said) ({ routing, via_port } = said);
  else if (m.routing === 'via_hub') {
    if (m.via_port && appearsIn(m.via_port, text)) { routing = 'via_hub'; via_port = m.via_port.trim().slice(0, 100); }
    else notes.push(`The transshipment port the model gave (“${m.via_port}”) is not in the mail: the routing was left out.`);
  } else if (m.routing === 'direct') {
    if (DIRECT_WORDS.test(text)) routing = 'direct'; else notes.push('The model says direct, but the mail does not say so: the routing was left out.');
  }
  let coverage: Coverage | null = coverageSaid(text);
  const asked = m.coverage_from || m.coverage_to || m.covers_to || m.coverage_text;
  if (!coverage && asked) {
    if (!m.coverage_text || !appearsIn(m.coverage_text, text)) notes.push(`The coverage the model gave (“${m.coverage_text}”) is not in the mail: it was left out.`);
    else {
      // The model's place is kept ONLY when the partner's own phrase states it as a delivery place ("DAP Doha", "delivered to Doha", "up to Jebel Ali only"): a place that is merely mentioned is not where the rate stops.
      const stated = coverageSaid(m.coverage_text)?.covers_to ?? null;
      const inMail = !m.covers_to || appearsIn(m.covers_to, text);
      const isDelivery = !!m.covers_to && !!stated && (appearsIn(m.covers_to, stated) || appearsIn(stated, m.covers_to));
      const placeOk = inMail && isDelivery;
      if (m.covers_to && !inMail) notes.push(`The place the model gave for where the rate stops (“${m.covers_to}”) is not in the mail: it was left out.`);
      else if (m.covers_to && !isDelivery) notes.push(`The place the model gave (“${m.covers_to}”) is not stated in the mail as where the rate is delivered or stops: it was left out.`);
      const c: Coverage = { from: nullIfEmpty(m.coverage_from), to: nullIfEmpty(m.coverage_to), covers_to: placeOk ? m.covers_to.trim() : null, text: m.coverage_text.trim().slice(0, 200), ...(limitedSaid(m.coverage_text) ? { limited: true } : {}) };
      if (c.from || c.to || c.covers_to) coverage = c;
    }
  } else if (coverage && asked && (nullIfEmpty(m.coverage_from) ?? coverage.from) !== coverage.from || coverage && (nullIfEmpty(m.coverage_to) ?? coverage.to) !== coverage.to) notes.push('The model and the rules read the coverage differently: the rules’ reading, from the partner’s words, was kept.');
  return { routing, via_port, coverage, notes };
}

const money = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const said = (u: string, s: string) => (s ? `per ${s}` : u.replace('_', ' '));

/**
 * The rules, as checks on what the model returned. `text` is what the model was given. `rules` is what the rules read from the same text, by themselves.
 * Nothing here reads a price: it only says whether the model's reading holds up.
 */
export function checkModelQuote(m: ModelQuote, text: string, rules: RulesRead, today: Date): QuoteChecks {
  const blocking: string[] = [];
  const notes: string[] = [];
  const nums = numbersIn(text);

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
    if (cur && !text.toUpperCase().includes(cur) && !/[$€£]|\bRIYAL|\bDIRHAM|\bDOLLAR|\bEURO|\bQR\b|\bDHS\b|دولار|درهم|ريال|يورو/i.test(text)) blocking.push(`The currency (${cur}) is not named anywhere in the mail.`);
    // 3. The parts add up to the all-in line (when both are given, in one currency), and the line arithmetic is the partner's own.
    const allIn = m.charges.find((c) => c.section === 'freight' && c.all_in);
    const parts = m.charges.filter((c) => c.section === 'freight' && c.part && c.currency === allIn?.currency && c.basis === allIn?.basis);
    if (allIn && parts.length > 1) {
      const sum = round2(parts.reduce((t, c) => t + c.amount, 0));
      if (Math.abs(sum - allIn.amount) > 0.01) notes.push(`The parts (${parts.map((p) => p.amount).join(' + ')} = ${sum}) do not add up to the all-in rate (${allIn.amount}).`);
    }
    if (allIn && Math.abs(allIn.amount - m.unit_amount) > 0.001 && m.unit_amount > 0) notes.push(`The all-in line (${allIn.amount}) is not the rate the model reported (${m.unit_amount}).`);
    for (const c of m.charges) if (c.qty > 0 && c.stated_total > 0 && Math.abs(c.amount * c.qty - c.stated_total) > 0.5) notes.push(`${c.label || 'A line'}: ${c.amount} x ${c.qty} is ${round2(c.amount * c.qty)}, the mail says ${c.stated_total}.`);
    // 4. Dates against the mail: a sailing date already in the past; a day that is not in the mail.
    const etd = m.etd ? parseLooseDate(m.etd, today) : null;
    const valid = m.valid_until ? parseLooseDate(m.valid_until, today) : null;
    if (m.etd && !etd) notes.push(`The sailing date the model gave (“${m.etd}”) is not a date.`);
    if (m.valid_until && !valid) notes.push(`The validity the model gave (“${m.valid_until}”) is not a date.`);
    if (etd && etd < today.toISOString().slice(0, 10)) notes.push(`The sailing date (${etd}) is already in the past.`);
    // (A validity before the sailing date is NOT a finding: a rate is normally valid for booking, and a sailing later than that is usual.)
    for (const [d, label] of [[m.etd, 'sailing date'], [m.valid_until, 'validity']] as const) if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !inText(Number(d.slice(8, 10)), nums)) notes.push(`The ${label} (${d}) has a day that is not in the mail.`);
    notes.push(...groundWhere(m, text).notes);
  }
  if (m.outcome === 'options') {
    for (const o of m.options) if (!inText(o.unit_amount, nums)) blocking.push(`An option's price (${o.unit_amount}) does not appear in the mail.`);
    if (m.options.length < 2) blocking.push('The model says options but listed fewer than two.');
  }

  // 5. The rules read the same text on their own. Where both read a price and they differ, nobody decides: a person does.
  if (rules?.kind === 'quote' && m.outcome === 'quote') {
    if (!sameRate(rules, m)) blocking.push(`The model read ${money(m.unit_amount, m.currency.toUpperCase())} ${said(m.unit, m.unit_said)} and the rules read ${money(rules.unit_amount, rules.currency)} ${said(rules.unit, rules.unit_said ?? '')}.`);
  } else if (rules?.kind === 'quote' && m.outcome === 'declined') {
    blocking.push(`The model reads this as a refusal, but the rules read a price (${money(rules.unit_amount, rules.currency)}).`);
  } else if (rules?.kind === 'declined' && m.outcome === 'quote') {
    notes.push('The rules read this as a refusal, the model reads a price: check the mail.');
  } else if (rules?.kind === 'options' && m.outcome === 'quote') {
    blocking.push('The rules found several priced options in the mail; the model took one price.');
  }
  // 6. A warning the rules can see in the mail and the model left out is added, and said.
  const seen = scheduleWarnings(text);
  const have = new Set(m.warnings.map((w) => w.toLowerCase().replace(/\s+/g, ' ')));
  for (const w of seen) if (![...have].some((h) => h.includes(w.toLowerCase().slice(0, 40)) || w.toLowerCase().includes(h.slice(0, 40)))) notes.push(`The mail warns “${w}”: the model did not list it, so it was added.`);
  return { blocking, notes };
}

const sameRate = (rules: PartnerQuoteRead, m: ModelQuote) => rules.currency === m.currency.toUpperCase() && Math.abs(rules.unit_amount - m.unit_amount) < 0.005 && rules.unit === m.unit;
const ZERO = <T,>(v: T | 0 | ''): T | null => (v === 0 || v === '' ? null : (v as T));
const isoDate = (s: string, today: Date) => (s ? parseLooseDate(s, today) : null);

/** The model's reading as the structure the rest of the flow uses. */
export function toRead(m: ModelQuote, text: string, today: Date, notes: string[], by: PartnerQuoteRead['read_by']): PartnerQuoteRead {
  const expired = expiredWarning(isoDate(m.valid_until, today), today);
  const warnings = [...new Set([...(expired ? [expired] : []), ...m.warnings, ...scheduleWarnings(text).filter((w) => !m.warnings.some((h) => h.toLowerCase().includes(w.toLowerCase().slice(0, 40))))])];
  // A partner's own subtotal ("Origin local charges total: 180") is a check on their lines, never another charge: kept out of the lines, said beside them.
  const isSubtotal = (c: ModelQuote['charges'][number]) => c.section !== 'freight' && /\b(sub-?)?total\b|\bttl\b/i.test(c.label) && m.charges.filter((o) => o.section === c.section && o !== c).length >= 1;
  const subtotals = m.charges.filter(isSubtotal);
  const charges: ChargeLine[] = m.charges.filter((c) => !isSubtotal(c)).map((c) => ({
    section: c.section as ChargeSection, label: c.label || 'Charge', currency: (c.currency || m.currency).toUpperCase(), amount: c.amount, basis: c.basis as ChargeBasis,
    ...(c.basis_said ? { said: c.basis_said } : {}), qty: ZERO(c.qty), stated_total: ZERO(c.stated_total), ...(c.all_in ? { all_in: true } : {}), ...(c.part ? { part: true } : {}),
  }));
  const chargeNotes = [...m.not_included.map((n) => n.slice(0, 200)), ...subtotals.map((c) => `The partner’s own ${c.section} total is ${c.currency || m.currency} ${c.amount}: it is not added again.`)];
  const where = groundWhere(m, text);
  return {
    kind: 'quote', currency: m.currency.toUpperCase(), unit_amount: m.unit_amount, unit: m.unit as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}),
    transit_days: ZERO(m.transit_days), etd: isoDate(m.etd, today), valid_until: isoDate(m.valid_until, today), carrier: ZERO(m.carrier), notes: m.conditions ? m.conditions.slice(0, 500) : null,
    routing: where.routing, via_port: where.via_port, coverage: where.coverage,
    charges, charge_notes: [...new Set([...chargeNotes, ...notes])].slice(0, 16), warnings: warnings.slice(0, 12),
    confidence: notes.length ? 'unsure' : m.confidence, read_by: by,
  };
}

export interface ModelCombined { read: PartnerQuoteRead | PartnerDecline | PartnerOptions | null; checks: QuoteChecks }

const asOption = (r: PartnerQuoteRead, label: string): PartnerOptions['options'][number] => ({ currency: r.currency, unit_amount: r.unit_amount, unit: r.unit, ...(r.unit_said ? { unit_said: r.unit_said } : {}), label });

/** Puts the model's reading and the rules' reading together: agreement is taken, a disagreement about the price takes nothing. */
export function combine(m: ModelQuote, text: string, rules: RulesRead, today: Date): ModelCombined {
  // One figure written d.ddd ("USD 3.700"): 3.7 or 3,700. Neither the rules' value nor the model's is taken; both readings go to a person, whatever the model said.
  if (rules?.kind === 'options' && rules.reason === 'ambiguous_figure') return { read: rules, checks: { blocking: [], notes: [rules.why ?? 'A figure was written with a dot and three digits: it could be two different prices.'] } };
  if (m.outcome === 'other') {
    // The model says there is no price. If the rules found one anyway, that is a disagreement: nothing is taken, a person looks.
    if (rules?.kind === 'quote') return { read: { kind: 'options', options: [asOption(rules, 'Read by the rules (the model says the mail has no price)')], read_by: 'model+rules disagree', why: 'The model says this mail contains no price, but the rules read one.' }, checks: { blocking: ['The model says there is no price; the rules read one.'], notes: [] } };
    return { read: null, checks: { blocking: [], notes: [] } };
  }
  const checks = checkModelQuote(m, text, rules, today);
  if (m.outcome === 'declined') {
    if (checks.blocking.length && rules?.kind === 'quote') return { read: { kind: 'options', options: [asOption(rules, 'Read by the rules (the model reads a refusal)')], read_by: 'model+rules disagree', why: checks.blocking.join(' ') }, checks };
    return { read: { kind: 'declined', reason: (m.conditions || m.warnings[0] || m.not_included[0] || null)?.slice(0, 300) ?? null, read_by: 'model' }, checks };
  }
  const nums = numbersIn(text);
  if (m.outcome === 'options') {
    // An option whose price is not in the mail is never shown as a price.
    const options: PartnerOptions['options'] = m.options.filter((o) => inText(o.unit_amount, nums)).map((o) => ({ currency: o.currency.toUpperCase(), unit_amount: o.unit_amount, unit: o.unit as QuoteUnit, ...(o.unit_said ? { unit_said: o.unit_said } : {}), label: o.label.slice(0, 140) }));
    if (!options.length) return { read: null, checks };
    return { read: { kind: 'options', options, read_by: 'model', ...(checks.blocking.length ? { why: `A check failed: ${checks.blocking.join(' ')}` } : {}) }, checks };
  }
  if (checks.blocking.length) {
    // The price is in dispute: both readings go to a person, and neither is taken. A model price that is not in the mail is never shown.
    const shown: PartnerOptions['options'] = [];
    if (m.unit_amount > 0 && m.unit !== 'none' && inText(m.unit_amount, nums)) shown.push({ currency: m.currency.toUpperCase(), unit_amount: m.unit_amount, unit: m.unit as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}), label: 'Read by the model' });
    if (rules?.kind === 'quote' && !sameRate(rules, m)) shown.push(asOption(rules, 'Read by the rules'));
    if (!shown.length) return { read: null, checks }; // nothing priced to choose from: a person reads the mail
    return { read: { kind: 'options', options: shown, read_by: 'model+rules disagree', why: checks.blocking.join(' ') }, checks };
  }
  return { read: toRead(m, text, today, checks.notes, rules?.kind === 'quote' ? 'rules+model' : 'model'), checks };
}
