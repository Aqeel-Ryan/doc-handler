import { appearsIn, arabicDaysStated, parseLooseDate, round2 } from '@spot/intake';
import { canonicalCurrency, chargeableWeight, DEFAULT_VOLUMETRIC_DIVISOR } from '@spot/kernel';
// The pure air arithmetic of packages/rates (a relative import: @spot/rates depends on @spot/sourcing, so the package cannot be imported from here without a cycle).
import { airFreight, type WeightBreak } from '../../../rates/src/arith.ts';
import type { Coverage, PartnerOptions, PartnerQuoteRead, PartnerReplyRead, QuoteReaderContext, QuoteUnit, ReplyMail } from '../contracts.ts';
import { expiredWarning, scheduleWarnings, type ChargeBasis, type ChargeLine, type ChargeSection } from './charges.ts';
import { coverageSaid, limitedSaid, limitingLine, routingSaid } from './coverage.ts';
import { currenciesIn, currencyStated, dateOk, DIRECT_WORDS, dottedToken, evidenceIn, figureOk, lineWith, PLACE_WORDS, squashText, unitsIn, unitStated, VIA_WORDS } from './ground.ts';
import type { ModelQuote } from './model.ts';
import type { RulesRead } from './rules.ts';
import { headerAbove } from './rows.ts';
import { forwardedRead } from './text.ts';
import { stripQuoted } from '@spot/mail';

/**
 * THE CODE CHECKS WHAT THE MODEL READ. Every value the model returned comes with the sentence it was read from. Here each value is held against the mail:
 *  (a) the sentence must be in the mail (normalised); (b) every figure must be in its sentence or the mail; (c) the unit and the currency must be STATED (in the sentence, or the mail);
 *  (d) parts must add up to the stated total; (e) a value that fails is DROPPED (set to null, with a note naming the field and why), never corrected;
 *  (f) a figure written d.ddd ("3.700") is offered both ways and nothing is taken. The rules' reading is only a cross-check on the PRICE: where they differ nothing is taken and both are shown.
 * Routing is "direct" only when the partner's own words say so, "via_hub" only with a named hub in the sentence. Pure.
 */
export interface GroundedResult { read: PartnerReplyRead; notes: string[] }

const money = (n: number, c: string) => `${c ? `${c} ` : ''}${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const said = (u: string, s: string) => (s ? `per ${s}` : u.replace('_', ' '));
const nz = <T,>(v: T | 0 | ''): T | null => (v === 0 || v === '' ? null : (v as T));
const kg = (n: number) => (Number.isInteger(n) ? String(n) : String(round2(n)));
const fixedRate = (n: number) => n.toFixed(Math.max(2, (String(n).split('.')[1] ?? '').length));

const sameRate = (rules: PartnerQuoteRead, cur: string, amount: number, unit: string) => rules.currency === cur && Math.abs(rules.unit_amount - amount) < 0.005 && rules.unit === unit;
const asOption = (r: PartnerQuoteRead, label: string): PartnerOptions['options'][number] => ({ currency: r.currency, unit_amount: r.unit_amount, unit: r.unit, ...(r.unit_said ? { unit_said: r.unit_said } : {}), label, ...(r.evidence?.price ? { evidence: r.evidence.price } : {}) });

/** The column header or caption that stands over the sentence a price was read from. */
export type HeaderOf = (evidence: string, amount: number) => string | null;

/** What a person is told when figures were read and no currency is stated for them. */
export const NEEDS_CURRENCY_WHY = 'No currency is stated beside these figures. Choose the price and set the currency: Spot never chooses it.';

/** The text names currencies, and none of them is this one. */
const otherCurrency = (text: string, cur: string): boolean => { const c = currenciesIn(text); return c.size > 0 && !c.has(cur); };

export function groundModelRead(m: ModelQuote, text: string, ctx: QuoteReaderContext, rules: RulesRead, headerOf: HeaderOf = (e) => headerAbove(text, e)): GroundedResult {
  const today = ctx.today;
  const T = squashText(text);
  const notes: string[] = [];
  const g = (s: string): string | null => evidenceIn(s, T);
  const note = (n: string) => { notes.push(n); };
  // (c) A currency or unit stated in a table's header or caption counts for the cells under it: only where the cell's own sentence names none.
  const headerCur = (cur: string, e: string, amount: number): string | null => { if (currenciesIn(e).size) return null; const h = headerOf(e, amount); const in_ = h ? currenciesIn(h) : null; return in_?.size === 1 && in_.has(cur) ? h : null; };
  // Round 3.4: a table's TOTAL row ("TOTAL 2,700" under "per truck (AED):") names no unit of its own: "total" there is the sum of the rows, not a lump sum, so the caption's unit counts.
  const headerUnit = (unit: QuoteUnit, e: string, amount: number): string | null => { if (unitsIn(e).size && !totalRowOnly(e)) return null; const h = headerOf(e, amount); return h && unitsIn(h).has(unit) ? h : null; };

  // (f) The rules saw ONE price written d.ddd: neither the rules' value nor the model's is taken; both readings go to a person, whatever the model said.
  if (rules?.kind === 'options' && rules.reason === 'ambiguous_figure') return { read: rules, notes: [rules.why ?? 'A figure was written with a dot and three digits: it could be two different prices.'] };

  const disagree = (why: string, shown: PartnerOptions['options']): GroundedResult => ({ read: { kind: 'options', options: shown, read_by: 'model+rules disagree', reason: 'disagree', why }, notes: [...notes, why] });

  if (m.outcome === 'other') {
    // The model says there is no price. If the rules found one anyway, that is a disagreement: nothing is taken, a person looks.
    if (rules?.kind === 'quote') return disagree('The model says this mail contains no price, but the rules read one.', [asOption(rules, 'Read by the rules (the model says the mail has no price)')]);
    return { read: null, notes };
  }

  if (m.outcome === 'declined') {
    if (rules?.kind === 'quote') return disagree(`The model reads this as a refusal, but the rules read a price (${money(rules.unit_amount, rules.currency)}).`, [asOption(rules, 'Read by the rules (the model reads a refusal)')]);
    const reason = [m.conditions, m.warnings[0] ?? '', m.not_included[0] ?? ''].map((s) => (s ? evidenceIn(s, T) : null)).find(Boolean) ?? null;
    return { read: { kind: 'declined', reason: reason?.slice(0, 300) ?? null, read_by: 'model' }, notes };
  }

  if (m.outcome === 'options') {
    const options: PartnerOptions['options'] = [];
    for (const o of m.options) {
      const e = g(o.evidence);
      const cur = canonicalCurrency(o.currency);   // one rule in every reader (decision 64): '$' is USD and 'dirham' AED, marked assumed at readPartnerReply; anything ambiguous stays as written
      if (!e) { note(`An option (${o.label || o.unit_amount}) has no sentence that is in the mail: it was dropped.`); continue; }
      if (!(o.unit_amount > 0) || !figureOk(o.unit_amount, e, text)) { note(`An option's price (${o.unit_amount}) does not appear in the mail: it was dropped.`); continue; }
      // a sentence that names a DIFFERENT currency contradicts the option; one that names none, with none stated elsewhere for it, is offered with the currency blank
      const stated = !!cur && !!(currencyStated(cur, e, text) || headerCur(cur, e, o.unit_amount));
      if (!stated && (currenciesIn(e).size || (cur && otherCurrency(headerOf(e, o.unit_amount) ?? '', cur)))) { note(`An option (${money(o.unit_amount, cur)}) is not in the currency its sentence names: it was dropped.`); continue; }
      if (!unitStated(o.unit, e, text) && !headerUnit(o.unit, e, o.unit_amount)) { note(`An option (${money(o.unit_amount, cur)}) states no unit in the mail: it was dropped.`); continue; }
      options.push({ currency: stated ? cur : '', unit_amount: o.unit_amount, unit: o.unit, ...(o.unit_said ? { unit_said: o.unit_said } : {}), label: o.label.slice(0, 140), evidence: e });
    }
    if (!options.length) return { read: null, notes };
    const failed = notes.length ? `A check failed: ${notes.join(' ')}` : '';
    if (options.some((o) => !o.currency)) return { read: { kind: 'options', options, read_by: 'model', reason: 'needs_currency', why: [NEEDS_CURRENCY_WHY, failed].filter(Boolean).join(' ') }, notes };
    return { read: { kind: 'options', options, read_by: 'model', ...(failed ? { why: failed } : {}) }, notes };
  }

  // ───────────── a quote ─────────────
  const ev: Record<string, string> = {};
  const cur = canonicalCurrency(m.currency);   // decision 64, as above

  // The model's reading of the price, as options for a person (used when the model and the rules disagree).
  const modelOption = (label: string, e: string | null): PartnerOptions['options'][number] => ({ currency: cur, unit_amount: m.unit_amount, unit: m.unit as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}), label, ...(e ? { evidence: e } : {}) });
  /** The price could not be taken (not grounded): nothing is taken; the rules' own reading, if any, is offered to a person. */
  const priceDropped = (why: string): GroundedResult => {
    if (rules?.kind === 'quote') return disagree(why, [asOption(rules, 'Read by the rules (the model’s price was not taken)')]);
    note(why);
    return { read: null, notes };
  };
  const needsPerson = (why: string, sentence: string | null): GroundedResult => { note(why); return { read: { kind: 'options', options: [], read_by: 'model', reason: 'needs_person', why, ...(sentence ? { evidence: { price: sentence } } : {}) }, notes }; };

  // Weight breaks: a table of rates by weight, picked by arithmetic from the chargeable weight.
  if (m.breaks.length) return breakRead(m, T, text, ctx, rules, g, notes, headerOf);

  if (!(m.unit_amount > 0)) return priceDropped('The model calls it a quote but gave no rate: nothing was taken.');
  const pe = g(m.price_evidence);
  if (!pe) return priceDropped(`The sentence the model gave for the price (“${m.price_evidence.slice(0, 120)}”) is not in the mail: the price was dropped.`);
  // (f) the dotted figure, either way round
  const dotted = dottedToken(m.unit_amount, pe);
  if (dotted && cur && m.unit !== 'none' && (currencyStated(cur, pe, text) || headerCur(cur, pe, m.unit_amount) || currenciesIn(pe).size)) {
    const [whole, frac] = dotted.split('.') as [string, string];
    const thousands = Number(whole) * 1000 + Number(frac);
    const base = { currency: cur, unit: m.unit as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}), evidence: pe };
    const why = `“${dotted}” is written with a dot and exactly three digits: it could be ${round2(Number(dotted))} or ${thousands.toLocaleString('en-US')}. Nothing was taken; pick the one the partner means.`;
    return { read: { kind: 'options', read_by: 'model', reason: 'ambiguous_figure', why, options: [{ ...base, unit_amount: round2(Number(dotted)), label: `${dotted} (${round2(Number(dotted))})` }, { ...base, unit_amount: thousands, label: `${whole},${frac} (${thousands.toLocaleString('en-US')})` }] }, notes: [...notes, why] };
  }
  if (!figureOk(m.unit_amount, pe, text)) return priceDropped(`The rate the model returned (${m.unit_amount}) does not appear in the mail: the price was dropped.`);
  // (c) the currency and the unit must be stated
  const curHead = cur ? headerCur(cur, pe, m.unit_amount) : null;
  const unitHead = m.unit === 'none' ? null : headerUnit(m.unit, pe, m.unit_amount);
  const curWhere = cur && /^[A-Z]{3}$/.test(cur) ? currencyStated(cur, pe, text) || (curHead ? 'header' : false) : false;
  const unitWhere = m.unit === 'none' ? false : unitStated(m.unit, pe, text) || (unitHead ? 'header' : false);
  // (g) the unit is stated and NO currency is: the figure is offered with the currency blank (both readings of a dotted figure), never a default
  // not where the sentence, or the header over it, names another currency than the model's: that is a contradiction, not a missing currency
  const contradicted = currenciesIn(pe).size > 0 || (!!cur && otherCurrency(headerOf(pe, m.unit_amount) ?? '', cur));
  if (!curWhere && unitWhere && !contradicted) {
    const base = { currency: '', unit: m.unit as QuoteUnit, ...(m.unit_said ? { unit_said: m.unit_said } : {}), evidence: pe };
    const readings = dotted ? [round2(Number(dotted)), Math.round(Number(dotted) * 1000)] : [m.unit_amount];
    note(`The mail gives ${m.unit_amount.toLocaleString('en-US')} (“${pe.slice(0, 160)}”) but does not state its currency: a person sets it.`);
    return { read: { kind: 'options', read_by: 'model', reason: 'needs_currency', why: NEEDS_CURRENCY_WHY, evidence: { price: pe }, options: readings.map((n) => ({ ...base, unit_amount: n, label: n.toLocaleString('en-US') })) }, notes };
  }
  if (!curWhere || !unitWhere) {
    const lacks = [!curWhere ? 'currency' : '', !unitWhere ? 'unit' : ''].filter(Boolean).join(' and ');
    return needsPerson(`The mail gives ${m.unit_amount.toLocaleString('en-US')} (“${pe.slice(0, 160)}”) but does not state its ${lacks}: nothing was taken, a person reads the mail.`, pe);
  }
  ev.price = pe;
  ev.currency = curWhere === 'evidence' ? pe : curWhere === 'header' ? curHead! : (lineNaming(text, (l) => currenciesIn(l).has(cur)) ?? pe);
  ev.unit = unitWhere === 'evidence' ? pe : unitWhere === 'header' ? unitHead! : (lineNaming(text, (l) => unitsIn(l).has(m.unit as QuoteUnit)) ?? pe);
  // The rules' own reading: only a cross-check on the price. A different price takes nothing and shows both.
  if (rules?.kind === 'quote' && !sameRate(rules, cur, m.unit_amount, m.unit)) {
    return disagree(`The model read ${money(m.unit_amount, cur)} ${said(m.unit, m.unit_said)} and the rules read ${money(rules.unit_amount, rules.currency)} ${said(rules.unit, rules.unit_said ?? '')}: nothing was taken.`, [modelOption('Read by the model', pe), asOption(rules, 'Read by the rules')]);
  }
  if (rules?.kind === 'options' && rules.options.length) {
    return disagree('The rules found several priced options in the mail; the model took one price: nothing was taken.', [modelOption('Read by the model', pe), ...rules.options.map((o) => ({ ...o, label: `Read by the rules: ${o.label}` }))]);
  }
  if (rules?.kind === 'declined') note('The rules read this as a refusal, the model reads a price: check the mail.');

  // ── the rest of the reading, each value through the same check ──
  const unitSaid = m.unit_said && T.includes(squashText(m.unit_said)) ? m.unit_said : null;
  if (m.unit_said && !unitSaid) note(`The basis the model gave (“${m.unit_said}”) is not in the mail: it was left out.`);

  let transit: number | null = null;
  if (m.transit_days > 0) {
    const e = g(m.transit_evidence);
    if (!e) note(`The transit time the model gave (${m.transit_days} days) has no sentence that is in the mail: it was left out.`);
    else if (!figureOk(m.transit_days, e, text) && !arabicDaysStated(e).has(m.transit_days)) note(`The transit time the model gave (${m.transit_days} days) is not in the mail: it was left out.`);
    else { transit = m.transit_days; ev.transit = e; }
  }
  const dateField = (value: string, sentence: string, label: string, key: string): string | null => {
    if (!value) return null;
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseLooseDate(value, today) : null;
    if (!iso) { note(`The ${label} the model gave (“${value}”) is not a date: it was left out.`); return null; }
    const e = g(sentence);
    if (!e) { note(`The ${label} the model gave (${iso}) has no sentence that is in the mail: it was left out.`); return null; }
    if (!dateOk(iso, e, text, today)) { note(`The ${label} the model gave (${iso}) is not a date the sentence writes: it was left out.`); return null; }
    ev[key] = e;
    return iso;
  };
  const etd = dateField(m.etd, m.etd_evidence, 'sailing date', 'etd');
  const validUntil = dateField(m.valid_until, m.valid_evidence, 'validity', 'validity');
  if (etd && etd < today.toISOString().slice(0, 10)) note(`The sailing date (${etd}) is already in the past.`);

  let carrier: string | null = null;
  if (m.carrier) {
    const e = g(m.carrier_evidence);
    if (e && appearsIn(m.carrier, e)) { carrier = m.carrier.trim(); ev.carrier = e; } else note(`The carrier the model gave (“${m.carrier}”) is not written in a sentence of the mail: it was left out.`);
  }

  // ROUTING: only the partner's words. direct = direct words in the sentence; via_hub = a named hub in the sentence.
  let routing: 'direct' | 'via_hub' | null = null;
  let viaPort: string | null = null;
  if (m.routing !== 'none') {
    const e = g(m.routing_evidence);
    const table = e ? routingSaid(e) : null;
    if (!e) note(`The routing the model gave (${m.routing}) has no sentence that is in the mail: it was left out.`);
    else if (m.routing === 'direct') {
      if (!DIRECT_WORDS.test(e)) note('The model says direct, but its sentence does not use direct words (direct, non-stop, no transhipment, مباشر): the routing was left out.');
      else if (table?.routing === 'via_hub') note('The sentence says both direct and via a hub: the routing was left out.');
      else { routing = 'direct'; ev.routing = e; }
    } else if (!m.via_port || !appearsIn(m.via_port, e) || !VIA_WORDS.test(e)) note(`The model says via a hub, but its sentence does not name the hub (via X, transhipment at X, عبر X): the routing was left out.`);
    else { routing = 'via_hub'; viaPort = m.via_port.trim().slice(0, 100); ev.routing = e; ev.via = e; }
  }

  // COVERAGE: only the partner's phrase, in the mail; the rules' phrasing table checks what the phrase states.
  // THE SECOND HARD RULE (round 3.4, beside "no wrong money figure"): coverage is never read as reaching the destination when the reply says it stops short. The partner's limiting
  // words are looked for in the WHOLE mail, not only in the model's phrase: when they are there the reading is `limited`, a door end is not taken, and a reply whose coverage the model
  // left blank still carries the stop short. Unsure is "not stated" (null), never "reaches".
  let coverage: Coverage | null = null;
  const limitedInMail = limitedSaid(text);
  const asked = m.coverage_from || m.coverage_to || m.covers_to || m.coverage_text;
  if (asked) {
    const e = m.coverage_text ? g(m.coverage_text) : null;
    if (!e) note(`The coverage the model gave (“${m.coverage_text}”) is not written in the mail: it was left out.`);
    else {
      const table = coverageSaid(e);
      const kind = (field: 'from' | 'to', v: string): 'port' | 'airport' | 'door' | null => {
        if (!v) return null;
        const t = table?.[field] ?? null;
        const k = v as 'port' | 'airport' | 'door';
        // backed by the rules' phrasing table, or (where the table says nothing about it) by words of that kind of place in the partner's own phrase
        if (t === v || (t == null && PLACE_WORDS[k].test(e))) return k;
        note(`The ${field === 'from' ? 'start' : 'end'} of the rate the model gave (${v}) is not what its sentence says${t ? ` (${t})` : ''}: it was left out.`);
        return null;
      };
      const from = kind('from', m.coverage_from);
      let to = kind('to', m.coverage_to);
      const limited = limitedSaid(e) || limitedInMail;
      if (limited && to === 'door') { note('The model says the rate runs to the door, but the mail says it stops short: the end of the rate was left out.'); to = null; }
      // A place counts only when the partner's own phrase states it as where the rate is delivered or stops ("DAP Doha", "up to Jebel Ali only"); one merely mentioned is not.
      const stated = table?.covers_to ?? null;
      const placeOk = !!m.covers_to && !!stated && (appearsIn(m.covers_to, stated) || appearsIn(stated, m.covers_to)) && appearsIn(m.covers_to, e);
      if (m.covers_to && !placeOk) note(`The place the model gave for where the rate stops (“${m.covers_to}”) is not stated in the sentence as where it is delivered or stops: it was left out.`);
      if (from || to || placeOk || limited) {
        coverage = { from, to, covers_to: placeOk ? m.covers_to.trim() : null, text: e.slice(0, 200), ...(limited ? { limited: true } : {}) };
        ev.coverage = e;
      }
    }
  }
  // The model gave no coverage (or none of it held), and the mail holds the partner's limiting words: the stop short is kept, from the rules' phrasing table on the whole mail,
  // never a door end (that would be reaching).
  if (!coverage && limitedInMail) {
    const said = coverageSaid(text);
    const reaches = said?.to === 'door';
    const why = limitingLine(text);
    coverage = { from: said?.from ?? null, to: reaches ? null : said?.to ?? null, covers_to: reaches ? null : said?.covers_to ?? null, text: (why ?? said?.text ?? '').slice(0, 200) || null, limited: true };
    if (why) ev.coverage = why;
  }

  // Warnings, what is not included, conditions: the partner's own sentences, copied; a sentence that is not in the mail is dropped.
  const keep = (list: string[], what: string): string[] => list.flatMap((s) => { const e = evidenceIn(s, T); if (e) return [e.slice(0, 300)]; note(`A ${what} the model gave (“${s.slice(0, 80)}”) is not written in the mail: it was left out.`); return []; });
  const warnings = keep(m.warnings, 'warning');
  const notIncluded = keep(m.not_included, 'note about what is not included');
  const conditionsKept = m.conditions ? keep([m.conditions], 'condition') : [];
  // Round 3.4: a sentence the model copied as a condition or a "not included" line that is a schedule or price caveat of the partner's ("ETD subject to vessel space", "schedule not
  // guaranteed", "subject to PSS USD 300") is ALSO a warning, whatever list the model put it in. The code checks the model's own sentences with the rules' caveat words (charges.ts
  // scheduleWarnings); it adds no sentence the model did not copy (the rules cross-check the price only).
  const sq = (x: string) => squashText(x).replace(/[\s.,;:]+$/, '');
  for (const w of [...conditionsKept, ...notIncluded].flatMap((s) => scheduleWarnings(s))) {
    if (!warnings.some((k) => sq(k).includes(sq(w)) || sq(w).includes(sq(k)))) warnings.push(w.slice(0, 300));
  }
  const expired = expiredWarning(validUntil, today);
  if (expired) warnings.unshift(expired);
  if (warnings.length) ev.warnings = warnings.filter((w) => w !== expired).join('\n').slice(0, 600);
  if (!ev.warnings) delete ev.warnings;

  // Charge lines: each with its sentence; a line whose sentence or figure is not in the mail is dropped.
  const charges: ChargeLine[] = [];
  const subtotal = (c: ModelQuote['charges'][number]) => c.section !== 'freight' && /\b(sub-?)?total\b|\bttl\b/i.test(c.label) && m.charges.filter((o) => o.section === c.section && o !== c).length >= 1;
  const chargeNotes = [...notIncluded];
  for (const c of m.charges) {
    const label = c.label || 'charge';
    const e = g(c.evidence);
    if (!e) { note(`The ${label} line has no sentence that is in the mail: it was dropped.`); continue; }
    if (!figureOk(c.amount, e, text)) { note(`The ${label} line (${money(c.amount, c.currency || cur)}) is not in the mail: it was dropped.`); continue; }
    const lineCur = (c.currency || cur).toUpperCase();
    if (!currencyStated(lineCur, e, text)) { note(`The ${label} line names no currency in the mail: it was dropped.`); continue; }
    if (subtotal(c)) { chargeNotes.push(`The partner’s own ${c.section} total is ${lineCur} ${c.amount}: it is not added again.`); continue; }
    let qty = nz(c.qty), stated = nz(c.stated_total);
    if (qty != null && !figureOk(qty, e, text)) { note(`The quantity the model gave for ${label} (${qty}) is not in the mail: it was left out.`); qty = null; }
    if (stated != null && !figureOk(stated, e, text)) { note(`The total the model gave for ${label} (${stated}) is not in the mail: it was left out.`); stated = null; }
    if (qty != null && stated != null && Math.abs(c.amount * qty - stated) > 0.5) note(`${label}: ${c.amount} x ${qty} is ${round2(c.amount * qty)}, the mail says ${stated}.`);
    charges.push({ section: c.section as ChargeSection, label, currency: lineCur, amount: c.amount, basis: c.basis as ChargeBasis, ...(c.basis_said ? { said: c.basis_said } : {}), evidence: e, qty, stated_total: stated, ...(c.all_in ? { all_in: true } : {}), ...(c.part ? { part: true } : {}) });
  }
  // (d) ARITHMETIC: the parts must sum to the partner's stated total. If they do not, the stated total stands as the partner's total, with a warning, and both are shown.
  const allIn = charges.find((c) => c.section === 'freight' && c.all_in);
  const parts = charges.filter((c) => c.section === 'freight' && c.part && c.currency === (allIn?.currency ?? cur));
  // Round 3.4: every line the model marks as a part of the all-in (an origin THC inside the total too), for the case where the freight parts alone do not add up but all the parts do
  const allParts = charges.filter((c) => c.part && !c.all_in && c.currency === (allIn?.currency ?? cur));
  const statedTotal = allIn?.amount ?? m.unit_amount;
  const sumOf = (xs: ChargeLine[]) => round2(xs.reduce((t, c) => t + c.amount, 0));
  const allAddUp = allParts.length > 1 && Math.abs(sumOf(allParts) - statedTotal) <= 0.01;
  if (parts.length > 1) {
    const sum = sumOf(parts);
    if (Math.abs(sum - statedTotal) > 0.01 && !allAddUp) {
      const w = `The parts do not add up to the total: ${parts.map((p) => p.amount).join(' + ')} = ${sum}, the partner states ${statedTotal}. The stated total was taken; check it.`;
      warnings.push(w); note(w);
    }
  } else if (allIn && allParts.length > 1 && !allAddUp) {
    // the lines listed under the total (freight, border, escort...) do not add up to it: said beside the price, the stated total stands
    chargeNotes.push(`The lines listed add up to ${sumOf(allParts)} (${allParts.map((p) => p.amount).join(' + ')}); the partner states a total of ${statedTotal}. The stated total was taken.`);
  }
  if (allIn && Math.abs(allIn.amount - m.unit_amount) > 0.001) note(`The all-in line (${allIn.amount}) is not the rate the model reported (${m.unit_amount}).`);
  if (allIn?.evidence) ev.total = allIn.evidence;

  const read: PartnerQuoteRead = {
    kind: 'quote', currency: cur, unit_amount: m.unit_amount, unit: m.unit as QuoteUnit, ...(unitSaid ? { unit_said: unitSaid } : {}),
    transit_days: transit, etd, valid_until: validUntil, carrier, notes: conditionsKept[0] ?? null,
    routing, via_port: viaPort, coverage, charges, charge_notes: [...new Set(chargeNotes)].slice(0, 16), warnings: [...new Set(warnings)].slice(0, 12),
    confidence: notes.length ? 'unsure' : m.confidence, read_by: rules?.kind === 'quote' ? 'rules+model' : 'model', evidence: ev,
  };
  return { read, notes };
}

/** A table's total row and nothing else: "TOTAL 2,700", "Grand total USD 950" (the only unit it names is the word "total" itself). */
const totalRowOnly = (e: string): boolean => /^\W*(?:grand\s+)?(?:total|ttl)\b/i.test(e.trim()) && [...unitsIn(e)].every((u) => u === 'lump_sum');

/** The first line of the text for which the test holds. */
const lineNaming = (text: string, has: (line: string) => boolean): string | null => text.split('\n').map((l) => l.trim()).find((l) => l && has(l)) ?? null;


/**
 * AIR WEIGHT BREAKS. The model lists the breaks (each with its sentence); the code checks every figure is in the mail, then picks the break BY ARITHMETIC from the chargeable weight of the RFQ
 * (the greater of the actual weight and the volume over the company's divisor) with the air arithmetic of @spot/rates, and writes the working as readable lines. With no weight and no volume
 * nothing is taken: the breaks are listed and a person picks.
 */
function breakRead(m: ModelQuote, T: string, text: string, ctx: QuoteReaderContext, rules: RulesRead, g: (s: string) => string | null, notes: string[], headerOf: HeaderOf): GroundedResult {
  const cur = m.currency.trim().toUpperCase();
  const ev: Record<string, string> = {};
  const note = (n: string) => { notes.push(n); };
  const breaks: Array<WeightBreak & { evidence: string }> = [];
  for (const b of m.breaks) {
    const e = g(b.evidence);
    if (!e) { note(`A weight break (${b.from_kg} kg, ${b.rate_per_kg}) has no sentence that is in the mail: it was dropped.`); continue; }
    if (!(b.rate_per_kg > 0) || !figureOk(b.rate_per_kg, e, text)) { note(`The rate of the weight break from ${b.from_kg} kg (${b.rate_per_kg}) is not in the mail: it was dropped.`); continue; }
    if (b.from_kg !== 0 && !figureOk(b.from_kg, e, text)) { note(`The weight where a break starts (${b.from_kg} kg) is not in the mail: the break was dropped.`); continue; }
    if (breaks.some((x) => x.fromKg === b.from_kg)) { note(`Two weight breaks start at ${b.from_kg} kg: the second was dropped.`); continue; }
    breaks.push({ fromKg: b.from_kg, ratePerKg: b.rate_per_kg, evidence: e });
  }
  breaks.sort((a, b) => a.fromKg - b.fromKg);
  const all = breaks.map((b) => b.evidence).join('\n');
  const needsPerson = (why: string): GroundedResult => { note(why); return { read: { kind: 'options', options: [], read_by: 'model', reason: 'needs_person', why }, notes }; };
  if (breaks.length < 2) return needsPerson('The weight breaks the model listed could not all be found in the mail: nothing was taken, a person reads the mail.');
  const heads = breaks.map((b) => headerOf(b.evidence, b.ratePerKg) ?? '').join('\n');
  const headCur = !currenciesIn(all).size && currenciesIn(heads).size === 1 && currenciesIn(heads).has(cur);
  const curStated = /^[A-Z]{3}$/.test(cur) && !!(currencyStated(cur, all, text) || headCur);
  const perKg = unitStated('per_kg', all, text) || (!unitsIn(all).size && unitsIn(heads).has('per_kg'));
  if (!curStated && perKg && !currenciesIn(all).size && !(cur && otherCurrency(heads, cur))) {
    const at = (i: number) => (breaks[i]!.fromKg > 0 ? `+${kg(breaks[i]!.fromKg)} kg` : breaks[i + 1] ? `-${kg(breaks[i + 1]!.fromKg)} kg` : 'from 0 kg');
    note(`The weight breaks are listed but the mail does not state their currency: a person picks one and sets it.`);
    return { read: { kind: 'options', read_by: 'model', reason: 'needs_currency', why: NEEDS_CURRENCY_WHY, options: breaks.map((b, i) => ({ currency: '', unit_amount: b.ratePerKg, unit: 'per_kg' as const, unit_said: at(i), label: `${at(i)}: ${fixedRate(b.ratePerKg)}/kg`, evidence: b.evidence })) }, notes };
  }
  if (!curStated) return needsPerson(`The weight breaks are listed (${breaks.map((b) => `${b.fromKg} kg ${b.ratePerKg}`).join(', ')}) but the mail does not state their currency: nothing was taken, a person reads the mail.`);
  if (!unitStated('per_kg', all, text) && !(!unitsIn(all).size && unitsIn(heads).has('per_kg'))) return needsPerson(`The weight breaks are listed (${breaks.map((b) => `${b.fromKg} kg ${b.ratePerKg}`).join(', ')}) but the mail does not state that they are per kg: nothing was taken, a person reads the mail.`);
  // a minimum charge the partner states: kept and applied only as stated
  let minimum: number | null = null;
  const chargeNotes: string[] = [];
  if (m.min_charge > 0) {
    const e = g(m.min_evidence);
    if (e && figureOk(m.min_charge, e, text)) { minimum = m.min_charge; chargeNotes.push(`Minimum charge ${cur} ${fixedRate(m.min_charge)} (as the partner states it).`); ev.minimum = e; }
    else note(`The minimum charge the model gave (${m.min_charge}) has no sentence that is in the mail: it was left out.`);
  }
  const label = (i: number) => (breaks[i]!.fromKg > 0 ? `+${kg(breaks[i]!.fromKg)} kg` : breaks[i + 1] ? `-${kg(breaks[i + 1]!.fromKg)} kg` : 'from 0 kg');
  const table = breaks.map((b, i) => `${label(i)} ${cur} ${fixedRate(b.ratePerKg)}/kg`).join(', ');
  // the chargeable weight of the RFQ
  const eq = ctx.lane.equipment;
  const pos = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const divisor = pos(ctx.volumetricDivisor) ?? DEFAULT_VOLUMETRIC_DIVISOR;   // one source: kernel chargeable.ts
  const cw = chargeableWeight({ actualKg: pos(ctx.cargo?.weightKg) ?? pos(eq.kg), volumeCbm: pos(ctx.cargo?.volumeCbm) ?? pos(eq.cbm), divisor });
  const stated = pos(eq.chargeable_kg);
  const useStated = stated != null && (!cw || stated > cw.chargeableKg);
  const chargeableKg = useStated ? stated : cw?.chargeableKg ?? null;
  if (chargeableKg == null) {
    const why = `The mail lists weight breaks (${table}) but the request holds no weight or volume, so the chargeable weight is not known: nothing was taken. A person picks the break that applies.`;
    note(why);
    return { read: { kind: 'options', read_by: 'model', reason: 'needs_chargeable_weight', why, options: breaks.map((b, i) => ({ currency: cur, unit_amount: b.ratePerKg, unit: 'per_kg' as const, unit_said: label(i), label: `${label(i)}: ${cur} ${fixedRate(b.ratePerKg)}/kg`, evidence: b.evidence })) }, notes };
  }
  let af;
  try { af = airFreight({ breaks: breaks.map(({ fromKg, ratePerKg }) => ({ fromKg, ratePerKg })), chargeableKg, minimum }); } catch (e) { return needsPerson(`The weight breaks could not be worked out (${e instanceof Error ? e.message : 'invalid'}): nothing was taken.`); }
  const idx = breaks.findIndex((b) => b.fromKg === af.breakFromKg);
  const total = af.charge;
  const bits: string[] = [];
  if (useStated) bits.push('stated on the request');
  else if (cw) {
    if (cw.volumetricKg != null) bits.push(`volume ${kg(pos(ctx.cargo?.volumeCbm) ?? pos(eq.cbm) ?? 0)} cbm x ${round2(1_000_000 / divisor)} = ${kg(cw.volumetricKg)} kg`);
    if (cw.actualKg > 0) bits.push(`actual ${kg(cw.actualKg)} kg`);
  }
  const working = [
    `Chargeable weight ${chargeableKg.toFixed(1)} kg (${bits.join(', ')}); break ${label(idx)} applies: ${cur} ${fixedRate(af.ratePerKg)}/kg; total ${cur} ${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    `Breaks in the mail: ${table}.`,
    ...(af.minimumApplied ? [`The partner’s minimum charge (${cur} ${fixedRate(minimum!)}) applies instead of ${cur} ${(chargeableKg * af.ratePerKg).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`] : []),
  ];
  ev.price = breaks[idx]!.evidence;
  ev.currency = ev.price; ev.unit = ev.price;
  ev.working = working.join('\n');
  // everything else the model read, through the same checks as a single price
  const rest = groundModelRead({ ...m, breaks: [], unit_amount: af.ratePerKg, unit: 'per_kg', price_evidence: breaks[idx]!.evidence, currency: cur }, text, { ...ctx }, null, headerOf);
  if (rest.read?.kind !== 'quote') return rest;
  const q = rest.read;
  return {
    read: { ...q, charge_notes: [...q.charge_notes, ...chargeNotes, ...working].slice(0, 20), evidence: { ...q.evidence, ...ev }, worked_total: total, confidence: notes.length ? 'unsure' : q.confidence, read_by: 'model' },
    notes: [...notes, ...rest.notes.filter((n) => !notes.includes(n))],
  };
}

export { lineWith };

export const FORWARDED_PRICE_WHY = 'The price is written only in a forwarded message, not in the partner’s own words: a person confirms it before it is taken.';
/**
 * Round 3.4 (W3 review, change J): a forwarded offer is read (partnerWords) and sent to the model when the partner's own words hold no figure, but a single price whose evidence lies only
 * in the forwarded (quoted) part is never taken as the partner's price: it becomes ONE option for a person. A price whose sentence is also in the subject, the partner's own words or
 * an attachment stays a quote. Every other reading (declined, options, nothing) is left as it is.
 */
export function forwardedPriceForPerson(read: PartnerReplyRead, mail: ReplyMail): GroundedResult {
  if (read?.kind !== 'quote' || !forwardedRead(mail.body)) return { read, notes: [] };
  const own = squashText(`${mail.subject}\n${stripQuoted(mail.body)}${mail.attachments ? `\n${mail.attachments}` : ''}`);
  if (read.evidence?.price && evidenceIn(read.evidence.price, own)) return { read, notes: [] };
  return { read: { kind: 'options', options: [asOption(read, 'Read from the forwarded message')], read_by: read.read_by, why: FORWARDED_PRICE_WHY, ...(read.evidence?.price ? { evidence: { price: read.evidence.price } } : {}) }, notes: [FORWARDED_PRICE_WHY] };
}
