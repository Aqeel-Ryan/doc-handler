import { round2 } from '../margin/price.ts';
import { destinationOutcome, type DestReach, type DestWords } from './destination-case.ts';

/**
 * What the customer's side pays, by Incoterm (2020) and by whether OUR customer is the buyer or the seller: docs/plans/SPOT-PLAN.md section 9.
 * Parts of the chain: O origin (collection, loading, origin handling, export clearance), F main carriage, D terminal handling at arrival, L carriage from the arrival terminal to
 * the named place, U unloading, I import clearance and duties (NEVER estimated), N insurance (NEVER estimated).
 * A quote is priced in three components: origin (O), freight (F), destination (D + L + U).
 */
export type Component = 'origin' | 'freight' | 'destination';
export type Part = 'O' | 'F' | 'D' | 'L' | 'U' | 'I' | 'N';
export type CustomerRole = 'buyer' | 'seller';

/** Upper case = the customer pays it (the option is incomplete until priced); lower case = conditional (shown, never makes an option incomplete). I and N are never required. */
const BUYER: Record<string, string> = {
  EXW: 'OFDLUI', FCA: 'oFDLUI', FAS: 'OFDLUI', FOB: 'FDLUI', CFR: 'dLUI', CIF: 'dLUI', CPT: 'dulI', CIP: 'dulI', DAP: 'UI', DPU: 'I', DDP: 'U',
};
const SELLER: Record<string, string> = {
  EXW: '', FCA: 'O', FAS: 'O', FOB: 'O', CFR: 'OF', CIF: 'OFN', CPT: 'OFd', CIP: 'OFdN', DAP: 'OFDL', DPU: 'OFDLU', DDP: 'OFDLI',
};
export const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'] as const;
const SEA_ONLY = ['FAS', 'FOB', 'CFR', 'CIF'];
const PART_COMPONENT: Record<Part, Component | null> = { O: 'origin', F: 'freight', D: 'destination', L: 'destination', U: 'destination', I: null, N: null };

export interface Needed {
  incoterm: string | null;
  role: CustomerRole;
  /** The components that MUST be priced for an option to be complete. */
  needs: Component[];
  /** The parts the customer pays (upper case in the table), in the order O F D L U. */
  pay: Part[];
  /** The conditional parts (lower case): shown from what the partner says, never required. */
  conditional: Part[];
  /** I and N when the customer pays them: stated either way (a line or "not included"), never estimated, never required. */
  stated: Part[];
  /** Of the destination parts that must be priced (D, L, U): the destination tariff may fill a gap only when D is the only one. */
  tariffMayFill: boolean;
  /** Seller under EXW: nothing of transport is theirs. The RFQ asks what to price. */
  askWhatToPrice: boolean;
  /** What was assumed, said on screen (no Incoterm, no role, unknown Incoterm); null when nothing was. */
  assumption: string | null;
  /** A flag, not a block: a sea-only term on an air or road RFQ. */
  warning: string | null;
  rule: string;
}

const PARTS_ORDER: Part[] = ['O', 'F', 'D', 'L', 'U', 'I', 'N'];

/**
 * The components an option must have priced. Unknown or missing Incoterm: freight only, said. Missing role: buyer (import), said. DAT is read as DPU. Never throws.
 * `beyondTerminal` (CPT/CIP, customer the seller): the RFQ's destination is beyond the arrival terminal, so L is the seller's (ours). `mode` only flags a sea-only term on air/road.
 */
export function neededComponents(incoterm: string | null | undefined, customerRole: CustomerRole | null | undefined, opts: { beyondTerminal?: boolean; mode?: string | null } = {}): Needed {
  let t = (incoterm ?? '').toUpperCase().trim();
  if (t === 'DAT') t = 'DPU';
  const known = (INCOTERMS as readonly string[]).includes(t);
  const roleKnown = customerRole === 'buyer' || customerRole === 'seller';
  const role: CustomerRole = roleKnown ? customerRole : 'buyer';
  if (!known) {
    return {
      incoterm: t || null, role, needs: ['freight'], pay: ['F'], conditional: [], stated: [], tariffMayFill: false, askWhatToPrice: false,
      assumption: t ? `Spot has no rule for the Incoterm "${t}", so the prices are compared on the freight only.` : 'The RFQ has no Incoterm, so the prices are compared on the freight only.',
      warning: null, rule: t ? `${t}: compared on the freight only (no rule for this Incoterm)` : 'No Incoterm: compared on the freight only',
    };
  }
  let spec = (role === 'buyer' ? BUYER : SELLER)[t]!;
  if (role === 'seller' && (t === 'CPT' || t === 'CIP') && opts.beyondTerminal) spec = spec.replace('d', 'dL');
  const pay: Part[] = [], conditional: Part[] = [], stated: Part[] = [];
  for (const ch of spec) {
    const part = ch.toUpperCase() as Part;
    if (ch === ch.toLowerCase()) conditional.push(part);
    else if (part === 'I' || part === 'N') stated.push(part);
    else pay.push(part);
  }
  const byOrder = (a: Part, b: Part) => PARTS_ORDER.indexOf(a) - PARTS_ORDER.indexOf(b);
  pay.sort(byOrder); conditional.sort(byOrder); stated.sort(byOrder);
  const needs = [...new Set(pay.map((p) => PART_COMPONENT[p]!))] as Component[];
  const dest = pay.filter((p) => p === 'D' || p === 'L' || p === 'U');
  const askWhatToPrice = role === 'seller' && t === 'EXW';
  const assumption = roleKnown ? null : 'The RFQ does not say whether our customer is the buyer or the seller, so the buyer is assumed (an import).';
  const warning = SEA_ONLY.includes(t) && opts.mode && ['AIR', 'FTL', 'LTL'].includes(opts.mode) ? `${t} is a sea term, and this RFQ is not by sea: consider FCA, CPT or CIP.` : null;
  return {
    incoterm: t, role, needs, pay, conditional, stated, tariffMayFill: dest.length > 0 && dest.every((p) => p === 'D'), askWhatToPrice, assumption, warning,
    rule: `${t}, customer is the ${role}: ${[...pay, ...stated].join(' ') || 'nothing of transport'}${conditional.length ? ` (and, if the partner says so: ${conditional.join(' ')})` : ''}`,
  };
}

// ───────────────────────── the compared price of one quote ─────────────────────────

export type PartState = 'priced' | 'filled' | 'missing' | 'not_needed';
export interface PartResult {
  state: PartState;
  /** In the company's quote currency. Null when nothing was priced, or no exchange rate. */
  amount: number | null;
  currency: string;
  /** 'quote' (a charge line or the freight total of the partner's quote), 'tariff' (the destination tariff), 'covered' (a person said the typed price covers it: state 'priced', no amount of its own, never added twice)
   * or 'reaches' (destination only: the partner's rate reaches the destination by its coverage reading, so our tariff does not fill it; state 'priced', no amount of its own; owner, round 4.0)
   * or 'included' (destination only, round 5.0: the partner's own words say the destination charges are included in its price; state 'priced', no amount of its own; DESTINATION-CHARGES.md rows I1, I2).
   * 'reaches' is no longer set (round 5.0: a door rate alone does not say the charges are covered); it stays in the type for rows stored before. */
  from: 'quote' | 'tariff' | 'covered' | 'reaches' | 'included' | null;
  /** Said beside the number: "no exchange rate", "the partner says destination charges are not included". */
  note: string | null;
  /** Two lanes, freight only: how much of `amount` is charged at the point where the lanes join. */
  join?: number;
}
export interface ComparedReason { code: 'part_missing' | 'no_rate' | 'freight_unpriced' | 'dest_words_differ' | 'stop_charges_excluded' | 'dest_charges_ask'; component: Component | 'all'; text: string; params: Record<string, string> }
/**
 * What our own destination tariff offers for this shipment (looked up and priced by the caller; this file stays pure). `found`: at least one line applies to the RFQ's destination, mode and size.
 * `totals`: the priced lines per currency; `unpriced`: lines the RFQ cannot price (their words), in which case the tariff is not used.
 */
export interface TariffOffer { found: boolean; totals: Array<{ currency: string; total: number }>; unpriced: string[]; /** The same lines with what is missing in Arabic (the reason's `lines_ar`). */ unpricedAr?: string[]; /** Lines on which the W/M minimum of 1 cbm took over (round 3.0): said on an option the tariff fills. */ minimum?: Array<{ label: string; wm: number }> }
export interface Compared { components: Record<Component, PartResult>; price: number | null; reasons: ComparedReason[] }

export interface PricedInput {
  /** The partner's rate worked out for this shipment, in its own currency; null when the unit cannot be worked out. */
  freight: { amount: number | null; currency: string };
  /** The charge totals by section (origin / destination), per currency (the partner's currency), from priceCharges + sectionTotals. */
  sections: Array<{ section: 'origin' | 'destination'; currency: string; total: number }>;
  /** The partner's own words that a section is not included ("Destination charges are NOT included ..."). */
  chargeNotes: string[];
  /**
   * A hand-entered price says what it covers. Freight ticked (the default): the typed price is the freight. A box ticked with no charge line of its own means "included in the price you typed":
   * that component counts as priced (from 'covered'), with no amount of its own, so it is never added twice. Freight unticked: the typed price belongs to the first other ticked box.
   * null / absent (a quote read from a mail): nothing is claimed beyond the lines.
   */
  covers?: Partial<Record<Component, boolean>> | null;
  /** Hand quotes only: charge lines in the 'freight' and 'other' sections, added to the freight component. */
  freightExtras?: Array<{ currency: string; total: number }>;
  /**
   * Owner, round 4.0: the partner's price already covers the destination: its coverage reading REACHES the lane's destination (a door end, or the destination named as where it is delivered;
   * never a limited rate, one that stops short, or a rate that ends at a port or airport) and no person answered No about it. Our tariff then never fills the destination.
   */
  reaches?: boolean;
  /**
   * The coverage reading reaches the destination but a person answered No to the coverage question: our tariff is not added either (the price stays the one the person saw when answering), and the
   * destination is a gap nobody priced (stated as not included).
   */
  reachDenied?: boolean;
  /**
   * Round 5.0 (DESTINATION-CHARGES.md): where the rate ends (destination-case.ts DestReach) and what the partner's own words say about the destination charges. When `reach` is given it is used as it is
   * ('stops_short' covers a person's No and "one lane is enough"); absent, `reaches` / `reachDenied` above say it ('reaches' / 'stops_short'), else 'not_stated'.
   */
  reach?: DestReach;
  destWords?: DestWords;
  /** A person's answer about the destination charges the partner says nothing of (destination-case.ts DestCase.answer). */
  destAnswer?: 'included' | 'not_included' | null;
}

/** The end of the reason for a destination gap nobody priced and our tariff cannot fill. */
export const NO_TARIFF_LINE = 'No tariff line matches this port, mode and size.';
const label: Record<Component, string> = { origin: 'origin', freight: 'freight', destination: 'destination' };
const said = (notes: string[], c: 'origin' | 'destination') => notes.find((n) => n.toLowerCase().startsWith(c === 'origin' ? 'origin local charges' : 'destination charges') && /not included/i.test(n)) ?? null;

/**
 * The compared price of one quote, in the company currency. `convert` turns an amount into that currency (null: no exchange rate). A component the Incoterm makes ours that nobody priced
 * is MISSING and the option is incomplete with a reason: it is never cheaper because a part is left out. Our own destination tariff (`tariff`) fills a destination gap nobody priced, and says so; with no matching line the gap stays a gap.
 * The price is the sum of the needed components that are priced (a partial sum when incomplete: shown as such, never ranked).
 */
export function comparedPrice(need: Needed, q: PricedInput, convert: (amount: number, from: string) => number | null, currency: string, tariff: TariffOffer | null = null): Compared {
  const reasons: ComparedReason[] = [];
  const mk = (): PartResult => ({ state: 'missing', amount: null, currency, from: null, note: null });
  const components: Record<Component, PartResult> = { origin: mk(), freight: mk(), destination: mk() };

  // the typed price: the freight, or (freight unticked) the first other box that is ticked
  const covers = q.covers ?? null;
  const target: Component = covers && covers.freight === false ? (covers.origin ? 'origin' : covers.destination ? 'destination' : 'freight') : 'freight';
  let typed: number | null = null;       // the typed price, in the company currency
  let typedOk = false;
  const f = components.freight;
  if (q.freight.amount == null) { f.note = 'The partner’s unit price cannot be worked out for this shipment.'; reasons.push({ code: 'freight_unpriced', component: 'freight', text: `The freight cannot be priced: the partner’s unit price cannot be worked out for this shipment. Check the quote.`, params: {} }); }
  else {
    const v = convert(q.freight.amount, q.freight.currency);
    if (v == null) { f.note = `No exchange rate from ${q.freight.currency} to ${currency}.`; reasons.push({ code: 'no_rate', component: 'freight', text: `No exchange rate from ${q.freight.currency} to ${currency}, so the freight cannot be priced in ${currency}. Add the rate on the Exchange rates page.`, params: { from: q.freight.currency, to: currency } }); }
    else { typed = round2(v); typedOk = true; }
  }
  if (target === 'freight' && typed != null) {
    let sum = typed, bad: string | null = null;
    for (const x of q.freightExtras ?? []) { const v = convert(x.total, x.currency); if (v == null) { bad = x.currency; break; } sum += v; }
    if (bad) { f.note = `No exchange rate from ${bad} to ${currency}.`; typedOk = false; reasons.push({ code: 'no_rate', component: 'freight', text: `No exchange rate from ${bad} to ${currency}, so the freight cannot be priced in ${currency}. Add the rate on the Exchange rates page.`, params: { from: bad, to: currency, component: 'freight' } }); }
    else { f.state = 'priced'; f.amount = round2(sum); f.from = 'quote'; }
  }

  for (const c of ['origin', 'destination'] as const) {
    const r = components[c];
    const lines = q.sections.filter((s) => s.section === c);
    const withTyped = target === c && typed != null;
    if (!lines.length && !withTyped) { r.note = said(q.chargeNotes, c); continue; }
    let sum = withTyped ? typed! : 0, bad: string | null = null;
    for (const l of lines) { const v = convert(l.total, l.currency); if (v == null) { bad = l.currency; break; } sum += v; }
    if (bad) { r.note = `No exchange rate from ${bad} to ${currency}.`; reasons.push({ code: 'no_rate', component: c, text: `No exchange rate from ${bad} to ${currency}, so the ${label[c]} charges cannot be priced in ${currency}. Add the rate on the Exchange rates page.`, params: { from: bad, to: currency, component: c } }); }
    else { r.state = 'priced'; r.amount = round2(sum); r.from = 'quote'; }
  }

  // a box the person ticked with no line of its own: included in the typed price (counted as priced, no amount, never added twice)
  if (covers && typedOk) {
    for (const c of ['origin', 'freight', 'destination'] as const) {
      const r = components[c];
      if (covers[c] && r.state === 'missing') { r.state = 'priced'; r.amount = null; r.from = 'covered'; r.note = 'Covered by the typed price.'; }
    }
  }

  let price = 0, any = false;
  // round 5.0 (second W3 review): rows P2, I2, C2. On a rate that stops short, what the partner priced or said is about the charges at the STOP; the destination's OWN charges are our tariff where it has a
  // line (added to the partner's), otherwise stated ("Destination charges not included"). Nothing is left unsaid for the customer to read as included.
  const destReach: DestReach = q.reach ?? (q.reachDenied === true ? 'stops_short' : q.reaches === true ? 'reaches' : 'not_stated');
  const ownCharges = (r: PartResult, row: string): void => {
    if (tariff?.found && !tariff.unpriced.length) {
      let sum = 0, noRate: string | null = null;
      for (const t of tariff.totals) { const v = convert(t.total, t.currency); if (v == null) { noRate = t.currency; break; } sum += v; }
      if (noRate) { reasons.push({ code: 'no_rate', component: 'destination', text: `No exchange rate from ${noRate} to ${currency}, so our destination tariff cannot be priced in ${currency}. Add the rate on the Exchange rates page.`, params: { from: noRate, to: currency, component: 'destination', source: 'tariff', row } }); return; }
      const t = round2(sum);
      if (r.state === 'missing') { r.state = 'filled'; r.from = 'tariff'; }   // C2: nothing of the partner's is priced, the destination's own charges are our tariff
      r.amount = round2((r.amount ?? 0) + t); price += t; any = true;
      r.note = `${r.note ? `${r.note} ` : ''}Plus our tariff for the destination’s own charges, ${currency} ${t.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`;
      return;
    }
    reasons.push({ code: 'part_missing', component: 'destination', text: `Nobody priced the destination’s own charges (the partner’s rate stops short), and under ${need.incoterm ?? 'this Incoterm'} they are ours to pay. ${NO_TARIFF_LINE}`, params: { component: 'destination', incoterm: need.incoterm ?? '', note: '', own: '1', row } });
  };
  for (const c of ['origin', 'freight', 'destination'] as const) {
    const r = components[c];
    if (!need.needs.includes(c)) { r.state = 'not_needed'; continue; }   // not ours to pay: shown (with its amount when the partner gave one), not added
    if (r.state === 'priced' || r.state === 'filled') {
      price += r.amount ?? 0; any = true;
      if (c === 'destination' && destReach === 'stops_short' && (r.from === 'quote' || r.from === 'covered')) ownCharges(r, 'P2');
    }
    else if (!reasons.some((x) => x.component === c)) {
      let destRow: string | null = null;
      if (c === 'destination') {
        // round 5.0: ONE table decides (destination-case.ts, docs/records/DESTINATION-CHARGES.md): priced by the partner's words or its reach, by our tariff, stated as not included, or asked
        const reach = destReach;
        const tstate = !tariff?.found ? 'none' as const : tariff.unpriced.length ? 'unpriced' as const : 'priced' as const;
        const d = destinationOutcome({ ours: true, priced: null, words: q.destWords ?? null, reach, tariff: tstate, answer: q.destAnswer ?? null });
        destRow = d.row;
        if (d.by === 'partner') {
          r.state = 'priced'; r.amount = null; r.from = d.from;
          r.note = q.destWords === 'included' ? 'The partner says the destination charges are included in its price, so our tariff is not added.' : 'A person said the destination charges are included in the partner’s price, so our tariff is not added.';
          any = true;
          if (d.own) { r.note = q.destWords === 'included' ? 'The partner says the destination charges where its rate stops are included in its price.' : 'A person said the destination charges are included in the partner’s price, where its rate stops.'; ownCharges(r, d.row); }
          continue;
        }
        if (d.by === 'ask' && d.ask === 'charges') {
          // the partner says nothing of the destination charges: the person is asked on choosing (never assumed either way). What "Not included" would add: our tariff, in the company currency
          let add: number | null = null;
          if (tstate === 'priced') { let sum = 0, ok = true; for (const t of tariff!.totals) { const v = convert(t.total, t.currency); if (v == null) { ok = false; break; } sum += v; } add = ok ? round2(sum) : null; }
          reasons.push({ code: 'dest_charges_ask', component: c, text: 'The partner’s price does not say whether the destination charges are included: say which when you choose it.', params: { component: c, row: d.row, ...(add != null ? { tariff: add.toFixed(2), currency } : {}) } });
          continue;
        }
        if (d.by === 'ask') {
          reasons.push({ code: 'dest_words_differ', component: c, text: 'The partner’s words on the destination charges differ: one says they are included, another that they are not. Read the partner’s mail: they are not priced until you correct the quote.', params: { component: c, row: d.row } });
          if (d.own) ownCharges(r, d.row);
          continue;
        }
        // the partner SAYS the destination charges where its rate stops are not included (rows S3, S4): stated by place (build.ts names it), beside whatever prices the destination's own charges
        if (d.stopChargesExcluded) reasons.push({ code: 'stop_charges_excluded', component: c, text: 'The partner says the destination charges where its rate stops are not included.', params: { component: c, row: d.row } });
        // OUR OWN destination tariff fills the destination charges nobody priced (a partner's own destination charges, when stated, were taken above and always win: nothing is added twice).
        // Also on a rate that stops short (main session, round 5.0): the tariff prices the destination's own charges, and only what nobody priced is stated.
        if (d.by === 'tariff' && tariff) {
          let sum = 0, noRate: string | null = null;
          for (const t of tariff.totals) { const v = convert(t.total, t.currency); if (v == null) { noRate = t.currency; break; } sum += v; }
          if (noRate) {
            r.note = `No exchange rate from ${noRate} to ${currency}.`;
            reasons.push({ code: 'no_rate', component: c, text: `No exchange rate from ${noRate} to ${currency}, so our destination tariff cannot be priced in ${currency}. Add the rate on the Exchange rates page.`, params: { from: noRate, to: currency, component: c, source: 'tariff' } });
            continue;
          }
          r.state = 'filled'; r.amount = round2(sum); r.from = 'tariff';
          r.note = `Destination charges: our tariff, ${currency} ${round2(sum).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          price += r.amount; any = true;
          continue;
        }
        if (tariff?.found && tariff.unpriced.length) {
          reasons.push({ code: 'part_missing', component: c, text: `Nobody priced the destination charges, and under ${need.incoterm ?? 'this Incoterm'} it is ours to pay. Our tariff has a line that cannot be worked out for this shipment: ${tariff.unpriced.join('; ')}.`, params: { component: c, incoterm: need.incoterm ?? '', note: '', tariff: 'unpriced', lines: tariff.unpriced.join('; '), ...(tariff.unpricedAr?.length ? { lines_ar: tariff.unpricedAr.join('؛ ') } : {}), row: d.row } });
          continue;
        }
      }
      const gap = c === 'destination' ? ` ${NO_TARIFF_LINE}` : '';
      const partner = r.note ? ` ${r.note}` : '';
      reasons.push({ code: 'part_missing', component: c, text: `Nobody priced the ${label[c]}, and under ${need.incoterm ?? 'this Incoterm'} it is ours to pay.${partner}${gap}`.replace(/\s+/g, ' ').trim(), params: { component: c, incoterm: need.incoterm ?? '', note: r.note ?? '', ...(destRow ? { row: destRow } : {}) } });
    }
  }
  return { components, price: any ? round2(price) : null, reasons };
}
