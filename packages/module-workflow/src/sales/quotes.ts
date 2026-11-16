import { z } from 'zod';
import type { JsonReader } from './ports.ts';
import { parseAmount, parseLooseDate, round2 } from './text.ts';
import { readCharges, revenueTons, saidBasis, withoutListMarkers, type QuoteExtras } from './quote-charges.ts';

/**
 * Reading a partner's reply to a rate request, and comparing the replies.
 * The reading (model or rules) is separate from the comparison, which is plain arithmetic and is tested to the cent.
 */

export type QuoteUnit = 'per_container' | 'per_cbm' | 'lump_sum';

export interface ReadQuote {
  kind: 'quote';
  currency: string; unit_amount: number; unit: QuoteUnit; transit_days: number | null; etd: string | null; valid_until: string | null;
  carrier: string | null; notes: string | null; confidence: 'certain' | 'likely' | 'unsure'; read_by: string;
  /** The rate basis as the partner wrote it ("W/M", "40HC", "trip"). */
  unit_said?: string;
  /** Every charge line, what is not included, and the partner's own schedule warnings (rules: the same whoever read the price). */
  extras?: QuoteExtras;
}
export interface ReadDecline { kind: 'declined'; reason: string | null; read_by: string }
/** Several priced options in one mail (two carriers, two routings). None is taken: a person chooses. */
export interface QuoteOption { currency: string; unit_amount: number; unit: QuoteUnit; unit_said?: string; label: string }
export interface ReadOptions { kind: 'options'; options: QuoteOption[]; read_by: string }

const nullable = <T extends z.ZodTypeAny>(t: T) => t.nullable().optional();
const QuoteZ = z.object({
  outcome: z.enum(['quote', 'declined', 'other']),
  currency: nullable(z.string().length(3)),
  unit_amount: nullable(z.number().positive()),
  unit: nullable(z.enum(['per_container', 'per_cbm', 'lump_sum'])),
  transit_days: nullable(z.number().int().positive().max(200)),
  etd: nullable(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  valid_until: nullable(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  carrier: nullable(z.string().max(120)),
  notes: nullable(z.string().max(500)),
  confidence: z.enum(['certain', 'likely', 'unsure']),
}).strict();

const field = (type: unknown) => ({ anyOf: [type, { type: 'null' }] });
export const QUOTE_SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['quote', 'declined', 'other'], description: 'quote: gives a price. declined: cannot offer (no space, no service). other: anything else (a question, an acknowledgement, an out-of-office)' },
    currency: field({ type: 'string', description: 'ISO 4217, e.g. USD' }),
    unit_amount: field({ type: 'number', description: 'the price as quoted: per container, per cbm, or a lump sum for the whole shipment' }),
    unit: field({ type: 'string', enum: ['per_container', 'per_cbm', 'lump_sum'] }),
    transit_days: field({ type: 'integer' }),
    etd: field({ type: 'string', description: 'earliest sailing date, YYYY-MM-DD' }),
    valid_until: field({ type: 'string', description: 'date the rate is valid until, YYYY-MM-DD' }),
    carrier: field({ type: 'string' }),
    notes: field({ type: 'string', description: 'conditions that change the price: surcharges not included, free time, validity, subject-to clauses' }),
    confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] },
  },
  required: ['outcome', 'currency', 'unit_amount', 'unit', 'transit_days', 'etd', 'valid_until', 'carrier', 'notes', 'confidence'],
  additionalProperties: false,
};

const INSTRUCTIONS = `You read a freight partner's email replying to a request for a rate. Decide if it gives a price, declines, or is something else.
Copy only what the email says; use null for anything not stated. Report the price exactly as quoted (per container, per cbm, or one lump sum) and do not multiply it yourself. Currency is the ISO code.
Dates are YYYY-MM-DD; a day and month with no year means the next time that date comes. If the reply gives several prices (several options), report the cheapest all-in one and mention the others in notes.`;

const DECLINE = /\b(unable to (?:offer|quote|assist|support)|cannot (?:offer|quote|assist|support)|can'?t (?:offer|quote)|not able to (?:offer|quote)|no (?:space|capacity|service|equipment)|fully booked|regret to|do not (?:cover|serve|handle) this)\b/i;
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'QAR', 'SAR', 'KWD', 'BHD', 'OMR', 'INR', 'CNY', 'SGD', 'JPY', 'KRW'];

/** Reads a reply: the model first (when set up), then rules. Null when the mail is neither a quote nor a refusal. */
export interface QuoteHint { container_type: string | null; mode: string | null; purpose?: 'freight' | 'haulage' }

/**
 * `attachments` is the text of what the partner attached (a rate sheet as PDF, CSV or a photo). `hint` says what we asked
 * for, so a sheet that lists several container sizes is read for the one on this job.
 */
export async function readQuote(
  mail: { subject: string; body: string; attachments?: string }, ctx: { reader: JsonReader | null; today: Date; hint?: QuoteHint },
): Promise<ReadQuote | ReadDecline | ReadOptions | null> {
  // Several priced options are never reduced to one, whoever reads the mail: the rules look for them first.
  const byRules = heuristicQuote(mail, ctx.today, ctx.hint);
  if (byRules?.kind === 'options') return byRules;
  if (ctx.reader) {
    const ask = ctx.hint ? `\nWe asked for: ${[ctx.hint.mode, ctx.hint.container_type].filter(Boolean).join(' ') || 'the shipment'}. If a rate sheet lists several sizes or modes, report the price for that one.\n` : '';
    const raw = await ctx.reader.readJson({ name: 'partner_quote', instructions: INSTRUCTIONS, schema: QUOTE_SCHEMA, text: `Subject: ${mail.subject}\n${ask}\n${stripQuoted(mail.body).slice(0, 6000)}${mail.attachments ? `\n\n--- Attached rate sheet ---\n${mail.attachments.slice(0, 12000)}` : ''}` }).catch(() => null);
    const p = QuoteZ.safeParse(raw);
    if (p.success) {
      const q = p.data;
      if (q.outcome === 'other') return null;
      if (q.outcome === 'declined') return { kind: 'declined', reason: q.notes ?? null, read_by: ctx.reader.id };
      if (q.currency && q.unit_amount && q.unit) {
        return { ...(byRules?.kind === 'quote' && byRules.unit === q.unit && byRules.unit_said ? { unit_said: byRules.unit_said } : {}), extras: readCharges(`${stripQuoted(mail.body)}${mail.attachments ? `\n\n${mail.attachments.slice(0, 20000)}` : ''}`), kind: 'quote', currency: q.currency.toUpperCase(), unit_amount: q.unit_amount, unit: q.unit, transit_days: q.transit_days ?? null, etd: q.etd ?? null, valid_until: q.valid_until ?? null, carrier: q.carrier ?? null, notes: q.notes ?? null, confidence: q.confidence, read_by: ctx.reader.id };
      }
    }
  }
  return heuristicQuote(mail, ctx.today, ctx.hint);
}

export function heuristicQuote(mail: { subject: string; body: string; attachments?: string }, today: Date, hint?: QuoteHint): ReadQuote | ReadDecline | ReadOptions | null {
  const text = withoutListMarkers(`${mail.subject}\n${stripQuoted(mail.body).slice(0, 8000)}${mail.attachments ? `\n${mail.attachments.slice(0, 20000)}` : ''}`).replace(/[ \t]+/g, ' ')
    // How people write currencies: "QR 900", "Dhs 500", "US dollars". A bare "riyals" is left alone (Qatari or Saudi: not guessed).
    .replace(/\bQ\.?R\.?S?\.?(?= ?\d)|\bqatari riyals?\b/gi, 'QAR').replace(/\bS\.?R\.?(?= ?\d)|\bsaudi riyals?\b/gi, 'SAR').replace(/\b(?:Dhs?\.?(?= ?\d)|(?:uae )?dirhams?\b)/gi, 'AED').replace(/\bUS ?dollars?\b/gi, 'USD');
  const cur = `(${CURRENCIES.join('|')}|US\\$|\\$|€|£)`;
  const num = String.raw`(\d[\d,.']*\d|\d)`;
  const sym: Record<string, string> = { '$': 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP' };
  const iso = (c: string) => sym[c] ?? c.toUpperCase();
  const unitOf = (u: string): QuoteUnit => (/cbm|cubic|m3|m³|cu\.?m|w\s*\/\s*m|r\s*\/\s*t|rev(?:enue)?\.?\s*ton|frt\s*ton/i.test(u) ? 'per_cbm' : 'per_container'); // W/M (weight or measure) and R/T (revenue ton): the LCL unit, charged like a cbm. A truck, a trip or a load carries one container.
  const perUnit = String.raw`(?:\s*(?:/|per|a|each|\bx)\s*(20\s*['’]?\s*(?:gp|dc|ft|hc)?|40\s*['’]?\s*(?:gp|dc|ft|hc|hq)?|45\s*['’]?\s*(?:hc|hq)?|container|cntr|ctr|box|teu|feu|truck|trip|load|trailer|vehicle|move|cbm|cubic\s+met(?:er|re)|m3|m³|cu\.?m|w\s*\/\s*m|r\s*\/\s*t|rev(?:enue)?\.?\s*ton|frt\s*ton)|\s+(w\s*\/\s*m|r\s*\/\s*t)\b)`;
  let found: { currency: string; amount: number; unit: QuoteUnit; said?: string } | null = null;
  let options: QuoteOption[] | null = null;
  let priceNote: string | null = null;
  let priceUncertain = false;
  const extras = readCharges(`${stripQuoted(mail.body)}${mail.attachments ? `\n\n${mail.attachments.slice(0, 20000)}` : ''}`);
  // What the charge reader placed under origin, destination or other local charges is not the freight, whatever its line looks like.
  const notFreight = new Set(extras.charges.filter((c) => c.section !== 'freight').map((c) => `${c.currency}|${c.amount}`));
  // "USD 1,850 per 40HC", "$1850/cbm", "1,850 USD per container". EVERY price on a line is looked at with the words just before it, so
  // "O/F USD 1850/40HC + THC USD 180" is the freight and not the THC; a minimum, an expired earlier rate and a local charge are not the price.
  const reA = new RegExp(`${cur}[ \\t]*${num}${perUnit}`, 'gi');
  const reB = new RegExp(`${num}[ \\t]*${cur}${perUnit}`, 'gi');
  const LOCAL = /\b(local|origin chg|dest(?:ination)?\s*(?:chg|charges?)|thc|d\/o|cfs|handling|customs clearance|documentation|doc fee|doc|dthc|othc|waiting|detention|demurrage|storage)\b/i;
  const TOTALISH = /=>|→|\ball-?in(?:clusive)?\b|\btotal\b|\bttl\b|\bnett?\b|\bsum\b|\bgrand\b/i;
  const PART = /\b(o\/f|ocean freight|freight|baf|caf|lss|pss|ebs|surcharge|bunker)\b/i;
  const STALE = /\b(previous(?:ly)?|old|expired|earlier|former|was|last (?:time|quote|rate|month|week))\b/i;
  const ON_TOP = /\b(?:subj(?:ect)?\.? to|plus|additional|extra|on top)\b[^\d\n]{0,25}$|\+\s*(?:\w+\s){0,2}$/i;
  interface Cand { currency: string; amount: number; unit: QuoteUnit; said?: string; line: string; seg: string; stale: boolean; odd: boolean }
  const cands: Cand[] = [];
  const onTop: string[] = [];
  for (const line of text.split('\n')) {
    const ms = [...[...line.matchAll(reA)].map((m) => ({ i: m.index!, len: m[0].length, c: m[1]!, n: m[2]!, u: m[3] ?? m[4]! })), ...[...line.matchAll(reB)].map((m) => ({ i: m.index!, len: m[0].length, c: m[2]!, n: m[1]!, u: m[3] ?? m[4]! }))].sort((a, b) => a.i - b.i);
    let prevEnd = 0;
    for (const m of ms) {
      if (m.i < prevEnd) continue;
      const seg = line.slice(prevEnd, m.i);
      prevEnd = m.i + m.len;
      const amount = parseAmount(m.n);
      if (!amount) continue;
      const currency = iso(m.c);
      const label = (seg.replace(/[\s:;,(=>→\-–@+]+$/g, '').split(/[:;(,+]|\.\s/).pop() ?? '').trim();
      if (LOCAL.test(label || seg) || notFreight.has(`${currency}|${round2(amount)}`)) continue;
      if (/\bmin(?:imum)?\.?(?: charge| freight)?\s*:?\s*$/i.test(seg)) continue;
      if (ON_TOP.test(seg) && /\b(pss|gri|ebs|lss|baf|caf|surcharge|bunker|war risk|congestion)\b/i.test(seg)) { onTop.push(`${label || 'Surcharge'} ${currency} ${amount} on top of the rate`); continue; }
      cands.push({ currency, amount, unit: unitOf(m.u), said: saidBasis(m.u), line, seg, stale: STALE.test(seg) && !/\b(new|revised|now|same as|still)\b/i.test(seg), odd: /^\d{1,3}\.\d{3}$/.test(m.n) });
    }
  }
  const live = cands.some((c) => !c.stale) ? cands.filter((c) => !c.stale) : cands;
  if (live.length) {
    const totalish = live.find((c) => TOTALISH.test(c.seg)) ?? live.find((c) => TOTALISH.test(c.line));
    const distinct = new Set(live.map((c) => `${c.currency}${c.amount}${c.unit}`));
    let pick: Cand | null = null;
    if (totalish) pick = totalish;
    else if (distinct.size === 1) pick = live[0]!;
    else if (live.every((c) => c.currency === live[0]!.currency && c.unit === live[0]!.unit && PART.test(c.seg || c.line))) {
      found = { currency: live[0]!.currency, unit: live[0]!.unit, said: live[0]!.said, amount: round2(live.reduce((t, c) => t + c.amount, 0)) };
      priceNote = `Added up the parts the mail lists (${live.map((c) => c.amount).join(' + ')}): check the total.`; priceUncertain = true;
    } else {
      // Several different prices that are neither parts of one rate nor a total: options. Nothing is taken; a person chooses.
      const seen = new Set<string>();
      options = live.filter((c) => { const k = `${c.currency}${c.amount}${c.unit}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8)
        .map((c) => ({ currency: c.currency, unit_amount: c.amount, unit: c.unit, ...(c.said ? { unit_said: c.said } : {}), label: c.line.trim().slice(0, 140) }));
    }
    if (pick) {
      found = pick;
      // "3.700": three thousand seven hundred (as written in much of Europe) or 3.7? Not guessed silently.
      if (pick.odd) { priceNote = `“${pick.amount}” was written with a dot and three digits: it could be ${pick.amount} or ${round2(pick.amount * 1000)}. Check it.`; priceUncertain = true; }
    }
  }
  if (onTop.length) priceNote = [priceNote, `${onTop.join('; ')}.`].filter(Boolean).join(' ');
  if (options) return { kind: 'options', options, read_by: 'rules' };
  if (!found) {
    // A lump sum: "total USD 3,700", "all-in 3700 USD", "rate: USD 3,700", "QAR 850 all inclusive"
    const l = new RegExp(String.raw`(?:total|all-?in|lump\s*sum|rate|offer|quote|price)[^\d\n$€£]{0,20}${cur}[ \t]*${num}`, 'i').exec(text)
      ?? new RegExp(String.raw`(?:total|all-?in|lump\s*sum|rate|offer|quote|price)[^\d\n$€£]{0,20}${num}[ \t]*${cur}\b`, 'i').exec(text)
      ?? new RegExp(String.raw`${cur}[ \t]*${num}[^\d\n]{0,15}(?:all[- ]?in(?:clusive)?|total|lump\s*sum|nett?)\b`, 'i').exec(text)
      ?? new RegExp(String.raw`${num}[ \t]*${cur}\b[^\d\n]{0,15}(?:all[- ]?in(?:clusive)?|total|lump\s*sum|nett?)\b`, 'i').exec(text);
    if (l) {
      const [curTok, amtTok] = CURRENCIES.concat(['US$', '$', '€', '£']).some((c) => c.toLowerCase() === l[1]!.toLowerCase()) ? [l[1]!, l[2]!] : [l[2]!, l[1]!];
      const n = parseAmount(amtTok);
      if (n && n >= 50 && !notFreight.has(`${iso(curTok)}|${round2(n)}`)) found = { currency: iso(curTok), amount: n, unit: 'lump_sum' }; // a freight total is never under 50
    }
  }
  if (!found && hint?.purpose === 'haulage') {
    // A haulier often just names a figure ("can do 2 Dec at QAR 1000"). One figure in the whole mail, not an hourly or daily charge: taken as the price for the job, marked to check.
    const all = [...text.matchAll(new RegExp(`${cur} ?${num}(?! ?(?:/|per) ?(?:hr|hour|day|night|km))|${num} ?(${CURRENCIES.join('|')})\\b(?! ?(?:/|per) ?(?:hr|hour|day|night|km))`, 'gi'))].map((m) => ({ c: iso(m[1] ?? m[4]!), n: parseAmount(m[2] ?? m[3]!) })).filter((x) => x.n && x.n >= 50);
    if (new Set(all.map((x) => `${x.c}${x.n}`)).size === 1) { found = { currency: all[0]!.c, amount: all[0]!.n!, unit: 'lump_sum' }; priceNote = 'The only figure in the mail was taken as the price for the whole job: check it.'; priceUncertain = true; }
  }
  // A rate sheet: a table with one row per container size (or an LCL rate per cbm), the currency in a heading.
  let confidence: ReadQuote['confidence'] = 'likely';
  if (found && priceUncertain) confidence = 'unsure';
  if (!found) {
    const t = tableRate(text, hint);
    if (t) { found = t; confidence = 'unsure'; }
  }
  if (!found) return DECLINE.test(text) ? { kind: 'declined', reason: DECLINE.exec(text)?.[0] ?? null, read_by: 'rules' } : null;

  // "30-32 days": the LONGER end is kept, because the transit time is used to check the customer's deadline.
  const transit = /(?:transit(?:\s*time)?|t\/t|tt)[^\d\n]{0,15}(\d{1,3})\s*(?:(?:-|–|to)\s*(\d{1,3})\s*)?days?/i.exec(text) ?? /(\d{1,3})\s*(?:(?:-|–|to)\s*(\d{1,3})\s*)?days?\s*transit/i.exec(text);
  const D = String.raw`((?:end|eom)(?: of)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|\d{1,2}[\s/.-]+[A-Za-z]{3,9}\.?[\s/.,-]+(?:\d{4}|\d{2}(?![:\d]))|\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)`;
  const dt = (re: RegExp) => { const m = re.exec(text); return m ? parseLooseDate(m[1]!, today) : null; };
  const carrier = /\bcarrier\s*[:-]\s*([A-Za-z0-9 &./-]{2,40})/i.exec(text) ?? /(?:line|vessel|service)\s*[:-]\s*([A-Za-z0-9 &./-]{2,40})/i.exec(text); // "Carrier:" says it outright; the others are a fallback
  return {
    kind: 'quote', currency: found.currency, unit_amount: found.amount, unit: found.unit, ...(found.said ? { unit_said: found.said } : {}),
    transit_days: transit ? Math.max(+transit[1]!, +(transit[2] ?? 0)) : null,
    extras,
    etd: dt(new RegExp(String.raw`(?:etd|sailing|sails|departure|departs|vessel departs)[^.\n\d]{0,25}${D}`, 'i')),
    valid_until: dt(new RegExp(String.raw`(?:valid(?:ity)?|good)\s*[:-]?\s*(?:until|till|through|to|thru)?\s*${D}`, 'i')),
    carrier: carrier ? carrier[1]!.trim().replace(/\s+/g, ' ') : null, notes: conditionsOf(text, priceNote ?? (confidence === 'unsure' ? 'Read from a rate sheet: check the price against the attachment.' : null)), confidence, read_by: 'rules',
  };
}

/** The conditions a rate comes with (what is not included, subject-to clauses, packing limits), kept as the partner wrote them, for a person to read. */
function conditionsOf(text: string, lead: string | null): string | null {
  const COND = /\b(subj(?:ect)? to|not incl|excl|origin local|local chg|dest(?:ination)? chg|palleti[sz]ed|max(?:imum)? \d|must be|min(?:imum)? \d|non[- ]?dg|dg\b|space|surcharge)/i;
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && l.length < 200 && COND.test(l) && !/^cargo\b/i.test(l) && !/=>|→/.test(l) && !/\b(?:USD|EUR|GBP|KRW|QAR|AED|SAR)\b ?\d|\$ ?\d/.test(l) && !/\b(?:charges?|chgs?)\b[^.]{0,60}$/i.test(l.replace(/not incl.*$/i, '')));
  const out = [lead, ...lines].filter(Boolean).join(' · ');
  return out ? out.slice(0, 500) : null;
}

// Where the quoted history starts. Each is a whole line (Gmail wraps "On … wrote:" over two lines, handled below).
const QUOTE_START = [
  /^\s*on\s.{4,120}\swrote:?\s*$/i,                                   // Gmail, Apple Mail
  /^\s*on\s.{4,120},?\s*$/i,                                           // first half of a wrapped "On … <name>\nwrote:" (checked with the next line)
  /^\s*-{2,}\s*(?:original message|forwarded message|reply message)\s*-{0,}\s*$/i,
  /^\s*_{8,}\s*$/,                                                     // Outlook's separator
  /^\s*(?:في\s.{3,160}(?:كتب|كتبت|أرسل).{0,80}|-{2,}\s*الرسالة الأصلية\s*-{0,})\s*:?\s*$/,  // Arabic clients
  /^\s*(?:le\s.{4,120}a écrit|am\s.{4,120}schrieb.{0,80})\s*:?\s*$/i,  // French, German
  /^\s*>/,                                                              // quoted lines
];
// The end of what the customer wrote: a signature delimiter, a phone footer, a confidentiality notice.
const SIGNATURE_START = [
  /^\s*--\s*$/, /^\s*sent from my (?:iphone|ipad|android|samsung|mobile|blackberry|galaxy)/i, /^\s*get outlook for (?:ios|android)/i,
  /^\s*(?:this (?:e-?mail|message)(?: and any (?:attachments|files))?|the information (?:contained )?in this).{0,100}(?:confidential|privileged|intended (?:only )?for)/i,
  /^\s*(?:confidentiality notice|disclaimer)\s*:/i, /^\s*please consider the environment/i,
];
const HEADER_BLOCK = /^\s*(?:from|de|von|من)\s*:\s.+$/i;
const HEADER_FOLLOWUP = /^\s*(?:sent|date|to|cc|subject|envoy|objet|an|betreff|إلى|التاريخ|الموضوع)\s*:/i;

/**
 * What the sender wrote NEW in this mail: the quoted history below it, an Outlook header block ("From: … Sent: … To: … Subject: …"),
 * the signature and the legal footer are dropped, so values from earlier mails are never read as if they were stated now.
 * A line that merely begins "From:" is kept (a customer may list "From: Busan / To: Doha"): a header block needs two more header lines after it.
 */
export function stripQuoted(body: string): string {
  const all = body.split(/\r?\n/);
  // A header block ("From: … To: … Date: … Subject: …") at the very top is the mail's own heading (a forwarded copy, or a client that puts it in the body), not quoted history: skip it.
  let first = 0;
  while (first < all.length && !all[first]!.trim()) first++;
  if (HEADER_BLOCK.test(all[first] ?? '') && all.slice(first + 1, first + 5).filter((x) => HEADER_FOLLOWUP.test(x)).length >= 2) {
    first++;
    while (first < all.length && all[first]!.trim() && /^\s*[\w\u0600-\u06FF ]{2,20}\s*:/.test(all[first]!)) first++;
  }
  const lines = all.slice(first);
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const next = lines[i + 1] ?? '';
    const wrapped = /^\s*on\s.{4,120},?\s*$/i.test(l) && /^\s*.{0,80}wrote:?\s*$/i.test(next);
    const header = HEADER_BLOCK.test(l) && HEADER_FOLLOWUP.test(next) && lines.slice(i + 1, i + 5).filter((x) => HEADER_FOLLOWUP.test(x)).length >= 2;
    const start = QUOTE_START.some((re, k) => k !== 1 && re.test(l)) || wrapped || header;
    if (start || SIGNATURE_START.some((re) => re.test(l))) { end = i; break; }
  }
  return lines.slice(0, end).join('\n').trim();
}

/** "RE:", "AW:", "SV:", "رد:" : the subject of a reply repeats the first mail's subject, with its old route and values. */
export const isReplySubject = (subject: string) => /^\s*(?:re|aw|sv|rv|رد)\s*(?:\[\d+\])?\s*:/i.test(subject);
export const isForwardSubject = (subject: string) => /^\s*(?:fwd?|wg|tr|إعادة توجيه)\s*:/i.test(subject);

/** What the partner's price comes to for this job. */
export function totalFor(unit: QuoteUnit, unitAmount: number, job: { container_count: number | null; volume_cbm: number | null; weight_kg?: number | null; mode: string | null }): number {
  if (unit === 'lump_sum') return round2(unitAmount);
  if (unit === 'per_cbm') return round2(unitAmount * revenueTons(job)); // LCL: weight or measure (the greater of cbm and tonnes), to a 1 cbm minimum
  return round2(unitAmount * (job.container_count ?? 1));
}

export interface QuoteForCompare {
  id: string; partner_id: string; partner_name?: string; currency: string; total_amount: number; transit_days: number | null; etd: string | null; valid_until: string | null; confidence?: string;
  /** The partner's own warnings about the schedule. Such a quote is never the automatic suggestion: a person reads it first. */
  warnings?: string[];
  /** The compared price by the Incoterm rule, already in the comparison currency (null: could not be worked out), and why it is incomplete. */
  compared?: number | null;
  incomplete?: string[];
}
export interface JobForCompare { ready_date: string | null; required_by: string | null }
/** Latest rate per currency pair: rates.get('USD>QAR') = 3.64 */
export type FxRates = Map<string, number>;

export function convert(amount: number, from: string, to: string, rates: FxRates): number | null {
  if (from === to) return amount;
  const direct = rates.get(`${from}>${to}`);
  if (direct) return amount * direct;
  const inverse = rates.get(`${to}>${from}`);
  if (inverse) return amount / inverse;
  // Through USD, the usual common currency.
  const a = from === 'USD' ? 1 : rates.get(`${from}>USD`) ?? (rates.get(`USD>${from}`) ? 1 / rates.get(`USD>${from}`)! : null);
  const b = to === 'USD' ? 1 : rates.get(`USD>${to}`) ?? (rates.get(`${to}>USD`) ? 1 / rates.get(`${to}>USD`)! : null);
  return a != null && b != null ? amount * a * b : null;
}

export interface RankedQuote {
  quote: QuoteForCompare; converted: number | null; eligible: boolean; reasons: string[]; notes: string[];
}

const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Orders quotes cheapest first (in the company's quote currency) among those that fit the job:
 *   - not expired on `today`;
 *   - sailing on or after the date the cargo is ready;
 *   - arriving by the date the customer needs it (when both the sailing date and transit time are known).
 * A quote with no sailing date is not excluded (partners often give a weekly service), but is noted "dates not confirmed".
 * Ties go to the shorter transit time. A quote that cannot be converted to the quote currency is not ranked on price.
 */
export function rankQuotes(quotes: QuoteForCompare[], job: JobForCompare, today: string, currency: string, rates: FxRates): { ranked: RankedQuote[]; best: RankedQuote | null } {
  const ranked: RankedQuote[] = quotes.map((q) => {
    const reasons: string[] = [];
    const notes: string[] = [];
    const converted = q.compared !== undefined ? q.compared : convert(q.total_amount, q.currency, currency, rates);
    // A quote that leaves out something the comparison needs is not cheaper, it is incomplete: never eligible, never suggested.
    for (const why of q.incomplete ?? []) reasons.push(why);
    if (q.valid_until && q.valid_until < today) reasons.push(`Expired on ${q.valid_until}`);
    if (job.ready_date && q.etd && q.etd < job.ready_date) reasons.push(`Sails ${q.etd}, before the cargo is ready on ${job.ready_date}`);
    if (job.required_by && q.etd && q.transit_days && addDays(q.etd, q.transit_days) > job.required_by) reasons.push(`Arrives about ${addDays(q.etd, q.transit_days)}, after the ${job.required_by} deadline`);
    if (converted == null && !q.incomplete?.length) reasons.push(`No exchange rate from ${q.currency} to ${currency}`);
    if (!q.etd && (job.ready_date || job.required_by)) notes.push('Sailing date not confirmed');
    if (q.confidence === 'unsure') notes.push('Price read with low certainty: check the email');
    if (q.warnings?.length) notes.push('The partner warns about the schedule: read their email before choosing this');
    return { quote: q, converted: converted == null ? null : round2(converted), eligible: reasons.length === 0, reasons, notes };
  });
  ranked.sort((a, b) => Number(b.eligible) - Number(a.eligible) || (a.converted ?? Infinity) - (b.converted ?? Infinity) || (a.quote.transit_days ?? Infinity) - (b.quote.transit_days ?? Infinity));
  // The suggestion is the cheapest quote that fits AND that its own sender does not warn about. If every fitting quote carries a warning, nothing is suggested.
  return { ranked, best: ranked.find((r) => r.eligible && !r.quote.warnings?.length) ?? null };
}

const norm = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '').replace('HQ', 'HC');

/**
 * Reads a rate table: lines such as "40HC   2,200", "40' HC: USD 2200", "LCL per cbm 85". Picks the row for the container type
 * we asked about; a lump of rows with no hint is not guessed at. The currency is the first one named anywhere on the sheet.
 */
function tableRate(text: string, hint?: QuoteHint): { currency: string; amount: number; unit: QuoteUnit } | null {
  const cur = new RegExp(`\\b(${CURRENCIES.join('|')})\\b|(US\\$|\\$|€|£)`, 'i').exec(text);
  if (!cur) return null;
  const currency = ({ '$': 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP' } as Record<string, string>)[cur[2] ?? ''] ?? cur[1]!.toUpperCase();
  const num = /(\d{1,3}(?:[,.]\d{3})+(?:[.,]\d{1,2})?|\d{2,6}(?:[.,]\d{1,2})?)/;
  if (hint?.mode === 'LCL' || (!hint?.container_type && hint?.mode !== 'FCL')) {
    for (const line of text.split('\n')) {
      if (!/\b(lcl|cbm|cubic|w\/m|m3)\b/i.test(line)) continue;
      const m = num.exec(line.replace(/\b\d+\s*(days?|kg|kgs)\b/gi, ''));
      const n = m ? parseAmount(m[1]!) : null;
      if (n && n >= 5 && n < 2000) return { currency, amount: n, unit: 'per_cbm' };
    }
  }
  if (hint?.container_type) {
    const want = norm(hint.container_type);
    for (const line of text.split('\n')) {
      const row = /\b(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|STD|DRY)?\b/i.exec(line);
      if (!row) continue;
      const type = norm(`${row[1]}${row[2] ?? ''}`);
      const sameSize = type.startsWith(want.slice(0, 2));
      if (!(type === want || (sameSize && (!row[2] || /^(GP|DC|STD|DRY|FT)$/i.test(row[2]) && /GP|DC/.test(want))))) continue;
      const rest = line.slice((row.index ?? 0) + row[0].length);
      const m = num.exec(rest);
      const n = m ? parseAmount(m[1]!) : null;
      if (n && n >= 100) return { currency, amount: n, unit: 'per_container' };
    }
  }
  return null;
}
