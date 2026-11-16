import { parseAmount, round2 } from './text.ts';

/**
 * Everything a partner's quote says about money and risk, beyond the one freight rate that is compared:
 *   - every charge line, in its section (the freight; origin local charges; destination charges), with its basis (per W/M, per B/L, per shipment),
 *     the partner's own line total when they give one, and who it is for ("for shipper's account");
 *   - what is NOT included, said outright (a quote that leaves out destination charges is not cheaper, it is incomplete);
 *   - the partner's own warnings about the schedule ("arrives after your required date", "will not make it"): the most important lines in a mail,
 *     and the ones a rate table hides.
 * Nothing here decides the price that is compared (quotes.ts does); it is what a person needs beside it to compare like with like.
 */
export type ChargeSection = 'freight' | 'origin' | 'destination' | 'other';
export type ChargeBasis = 'per_cbm' | 'per_container' | 'per_bl' | 'per_shipment' | 'flat';
export interface QuoteCharge {
  section: ChargeSection; label: string; currency: string; amount: number; basis: ChargeBasis;
  /** The basis in the partner's own words ("W/M", "40HC", "B/L", "trip"), shown as written. */
  basis_said?: string;
  /** The quantity the partner multiplied by ("x 7.5"), and the total THEY wrote ("= USD 105.00"). */
  qty: number | null; stated_total: number | null;
  /** What it comes to for this job (their total when given, else worked out). Filled by priceCharges. */
  total?: number | null;
  /** The all-in freight line, or one of the parts it is made of (O/F, BAF): parts are shown, not added on top. */
  all_in?: boolean; part?: boolean;
}
export interface QuoteExtras { charges: QuoteCharge[]; warnings: string[]; charge_notes: string[] }

const CUR_CODES = ['USD', 'EUR', 'GBP', 'AED', 'QAR', 'SAR', 'KWD', 'BHD', 'OMR', 'INR', 'CNY', 'SGD', 'JPY', 'KRW'];
const SYM: Record<string, string> = { '$': 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP' };
const iso = (c: string) => SYM[c] ?? c.toUpperCase();
const NUM = String.raw`\d[\d,.]*\d|\d`;
const ITEM = new RegExp(`(${CUR_CODES.join('|')}|US\\$|\\$|€|£) ?(${NUM})|(${NUM}) ?(${CUR_CODES.join('|')})(?![A-Za-z])`, 'gi');
const BASIS = /^\s*(?:\/|per|p\.)\s*(w\s*\/\s*m|r\s*\/\s*t|rev(?:enue)?\.?\s*ton|frt\s*ton|cbm|m3|m³|cubic\s+met(?:er|re)|b\s*\/\s*l|bl\b|bill(?: of lading)?|doc(?:ument)?\b|set\b|shipment|shpt|consignment|entry|container|cntr|ctr|box|teu|feu|(?:20|40|45)\s*['’]?\s*(?:gp|dc|ft|hc|hq)?)/i;
const QTY = new RegExp(String.raw`^\s*[x×*]\s*(${NUM})`, 'i');

const ORIGIN_H = /\b(?:origin|pol|export|loading port|local)\b[^\n]{0,30}\b(?:charges?|chgs?|costs?)\b/i;
const DEST_H = /\b(?:dest(?:ination)?|pod|import|discharge port)\b[^\n]{0,30}\b(?:charges?|chgs?|costs?)\b/i;
const STOP = /^(?:carrier|sailing|earliest|etd|eta|transit|t\/t|validity|valid|please note|note|notes|remarks?|pol\/pod|svc|service|cargo|commodity|best regards|regards|thanks)\b/i;
const FREIGHT_WORDS = /\b(?:o\/f|ocean freight|sea freight|freight|frt|baf|caf|lss|pss|ebs|gri|bunker|all-?in|rate|offer)\b|=>|→/i;
const LOCAL_WORDS = /\b(?:thc|cfs|b\/l fee|bl fee|doc(?:umentation)? fee|doc\b|customs clearance|handling|seal|vgm|ams|ens|isps|d\/o|delivery order|wharfage|gate)\b/i;
const NOT_INCLUDED = /\b(?:not incl(?:uded|\.)?|excl(?:uded|uding|\.)?|exclusive of|extra|additional|on top|for (?:consignee|receiver|buyer)(?:'?s)? (?:a\/c|account))\b/i;

function basisOf(token: string | undefined): ChargeBasis {
  const t = (token ?? '').toLowerCase().replace(/\s+/g, '');
  if (!t) return 'flat';
  if (/^(w\/m|r\/t|rev|frt|cbm|m3|m³|cubic)/.test(t)) return 'per_cbm';
  if (/^(b\/l|bl|bill|doc|set)/.test(t)) return 'per_bl';
  if (/^(shipment|shpt|consignment|entry)/.test(t)) return 'per_shipment';
  return 'per_container';
}

/** A unit token as the partner wrote it, tidied for display: "w / m" -> "W/M", "40hc" -> "40HC", "cntr" -> "container". */
export function saidBasis(token: string | undefined | null): string | undefined {
  const t = (token ?? '').trim();
  if (!t) return undefined;
  const c = t.toLowerCase().replace(/\s+/g, '');
  if (/^w\/m$/.test(c)) return 'W/M';
  if (/^r\/t$/.test(c)) return 'R/T';
  if (/^(rev|frt)/.test(c)) return 'revenue ton';
  if (/^(cbm|m3|m³|cubic|cu\.?m)/.test(c)) return 'cbm';
  if (/^(20|40|45)/.test(c)) return c.replace(/['’]/g, '').toUpperCase().replace('HQ', 'HC').replace(/^(\d\d)$/, "$1'");
  if (/^(b\/l|bl|bill)/.test(c)) return 'B/L';
  if (/^(cntr|ctr|container|box)/.test(c)) return 'container';
  if (/^(shpt|shipment|consignment)/.test(c)) return 'shipment';
  return t.toLowerCase();
}

const payerOf = (line: string) => (/\bshipper|seller|supplier|exporter/i.test(line) ? 'the shipper' : /\bconsignee|receiver|buyer|importer/i.test(line) ? 'the consignee' : null);

/**
 * List markers as mail clients leave them when a formatted list becomes plain text: "1." or "*" alone on a line, or in front of the text. They are
 * removed, so a sentence is read as the partner wrote it and two list items are never glued into one.
 */
export function withoutListMarkers(text: string): string {
  return text.split('\n').filter((l) => !/^\s*(?:\d{1,2}[.)]|[*•·▪◦‣\-–—o])\s*$/.test(l)).map((l) => l.replace(/^\s*(?:\d{1,2}[.)]|[*•·▪◦‣])\s+/, '')).join('\n');
}

/** The charge lines of a quote. Pure text: no job, no totals worked out yet. */
export function readCharges(input: string): QuoteExtras {
  const text = withoutListMarkers(input);
  const charges: QuoteCharge[] = [];
  const notes: string[] = [];
  const subtotals: Array<{ section: ChargeSection; currency: string; amount: number }> = [];
  let section: ChargeSection | 'none' = 'none';
  for (const raw of text.split('\n')) {
    const l = raw.replace(/[ \t]+/g, ' ').trim();
    if (!l) { section = 'none'; continue; }
    const amounts = [...l.matchAll(ITEM)];
    const dest = DEST_H.test(l);
    const origin = !dest && ORIGIN_H.test(l);
    if (dest) {
      section = 'destination';
      const who = payerOf(l);
      if (NOT_INCLUDED.test(l) || !amounts.length) notes.push(`Destination charges are NOT included${who ? ` (for ${who}’s account)` : ''}.`);
    } else if (origin) {
      section = 'origin';
      const who = payerOf(l);
      if (who) notes.push(`Origin local charges are for ${who}’s account.`);
    } else if (STOP.test(l)) { section = 'none'; continue; }
    else if ((section === 'destination' || section === 'origin') && !amounts.length && /\b(?:account|a\/c)\b/i.test(l) && payerOf(l)) {
      // "…are NOT included / and are for consignee's account": the sentence wrapped onto the next line.
      const i = notes.findIndex((n) => n.startsWith(section === 'destination' ? 'Destination charges' : 'Origin local charges') && !n.includes('account'));
      if (i >= 0) notes[i] = notes[i]!.replace(/\.$/, ` (for ${payerOf(l)}’s account).`);
    }
    if (!amounts.length) continue;
    // The freight line that follows a block of local charges, with no blank line between, is the freight again.
    if ((section === 'origin' || section === 'destination') && !dest && !origin && (/\b(?:o\/f|ocean freight|sea freight|all-?in|freight rate)\b/i.test(l) || (FREIGHT_WORDS.test(l) && /(?:\/|per) ?(?:cbm|w ?\/ ?m|r ?\/ ?t|(?:20|40|45)|container|cntr|teu)/i.test(l))) && !LOCAL_WORDS.test(l)) section = 'none';
    const here: ChargeSection | null = section === 'origin' || section === 'destination' ? section : LOCAL_WORDS.test(l) && !/\ball-?in\b/i.test(l) ? 'other' : FREIGHT_WORDS.test(l) ? 'freight' : /^total\b/i.test(l) ? 'other' : null;
    if (!here) continue;
    if (/^(?:sub-?)?total\b/i.test(l) || /^ttl\b/i.test(l)) {
      const m = amounts[amounts.length - 1]!;
      const n = parseAmount(m[2] ?? m[3]!);
      if (n) subtotals.push({ section: here, currency: iso(m[1] ?? m[4]!), amount: round2(n) });
      continue;
    }
    let prevEnd = 0;
    let last: QuoteCharge | null = null;
    for (const m of amounts) {
      const before = l.slice(prevEnd, m.index);
      const n = parseAmount(m[2] ?? m[3]!);
      let end = m.index! + m[0].length;
      if (!n) { prevEnd = end; continue; }
      // "... = USD 105.00", "... total USD 412.50": the partner's own total for the line before it.
      if (last && /(?:=|\btotal|\bttl)\s*:?\s*$/i.test(before)) { last.stated_total = round2(n); prevEnd = end; continue; }
      const b = BASIS.exec(l.slice(end));
      if (b) end += b[0].length;
      const q = QTY.exec(l.slice(end));
      if (q) end += q[0].length;
      // The words just before the amount name it: trailing separators go first, so "O/F: USD 1850" is "O/F" and not empty.
      const label = (before.replace(/[\s:;,(=>→\-–@+]+$/g, '').split(/[:;(,+]|\.\s/).pop() ?? '').replace(/^[\s=>→\-–]+/g, '').replace(/\s+/g, ' ').trim();
      // One line can carry the freight AND local charges ("O/F USD 1850/40HC + THC USD 180 + DOC USD 50"): each amount is placed by its own label.
      const sec: ChargeSection = here === 'other' && !LOCAL_WORDS.test(label) && (FREIGHT_WORDS.test(label) || (!label && FREIGHT_WORDS.test(l))) ? 'freight' : here === 'freight' && LOCAL_WORDS.test(label) && !/\ball-?in\b/i.test(label) ? 'other' : here;
      const allIn = sec === 'freight' && (/\ball-?in\b|=>|→|\bnett?\b/i.test(before) || /\ball-?in\b/i.test(l));
      last = { section: sec, label: (label || (allIn ? 'All-in' : sec === 'freight' ? 'Freight' : 'Charge')).slice(0, 80), currency: iso(m[1] ?? m[4]!), amount: round2(n), basis: basisOf(b?.[1]), ...(saidBasis(b?.[1]) ? { basis_said: saidBasis(b?.[1]) } : {}), qty: q ? parseAmount(q[1]!) : null, stated_total: null, ...(allIn ? { all_in: true } : {}) };
      charges.push(last);
      prevEnd = end;
    }
  }
  // When the freight is given as parts and then an all-in line, the parts are shown but not added on top.
  const freight = charges.filter((c) => c.section === 'freight');
  if (freight.some((c) => c.all_in)) for (const c of freight) if (!c.all_in) c.part = true;
  // The partner's own subtotal ("Total = USD 180.00") is checked against their lines, never treated as another charge.
  for (const s of subtotals) {
    const lines = charges.filter((c) => c.section === s.section && !c.part && c.currency === s.currency);
    const sum = lines.reduce((t, c) => t + (c.stated_total ?? (c.qty ? c.amount * c.qty : c.basis === 'per_cbm' || c.basis === 'per_container' ? NaN : c.amount)), 0);
    if (lines.length && !Number.isNaN(sum) && Math.abs(sum - s.amount) > 0.5) notes.push(`The partner’s ${s.section === 'other' ? '' : `${s.section} `}total (${s.currency} ${s.amount}) does not match their lines (${s.currency} ${round2(sum)}): check with them.`);
  }
  return { charges, warnings: scheduleWarnings(text), charge_notes: [...new Set(notes)] };
}

const SCHEDULE = /\b(?:miss(?:es|ed)?\b|will not make|won'?t make|not make it|cannot make|can ?not meet|arrives? after|would arrive|after your required|later than (?:your|the) required|too late|rolled|roll-?over|no space|fully booked|shut ?out|blank sailing|omit(?:s|ted)?|delay(?:ed|s)?|congestion|next (?:vessel|sailing) only)\b/i;

/** The partner's own sentences about the schedule not working. Wrapped lines are joined first, so a sentence broken over two lines is read whole. */
export function scheduleWarnings(input: string): string[] {
  const text = withoutListMarkers(input);
  const out: string[] = [];
  for (const para of text.split(/\n\s*\n/)) {
    const joined = para.split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
    for (const s of joined.split(/(?<=[.!?])\s+(?=[A-Z0-9])/)) {
      const t = s.trim();
      if (t.length > 8 && t.length <= 320 && SCHEDULE.test(t) && !out.includes(t)) out.push(t);
    }
  }
  return out.slice(0, 8);
}

/** Weight or measure: LCL is charged on the greater of the volume in cbm and the weight in tonnes, never under 1. */
export const revenueTons = (job: { volume_cbm: number | null; weight_kg?: number | null }) => Math.max(job.volume_cbm ?? 0, (job.weight_kg ?? 0) / 1000, 1);

/**
 * What each charge comes to for THIS job. The partner's own line total is kept when they give one, and checked: if their quantity is not ours
 * (they priced 7.5 cbm, the job says 9), that is said, because the total will move.
 */
export function priceCharges(x: QuoteExtras, job: { volume_cbm: number | null; weight_kg?: number | null; container_count: number | null }): QuoteExtras {
  const notes = [...x.charge_notes];
  const rt = revenueTons(job);
  const charges = x.charges.map((c) => {
    const ours = c.basis === 'per_cbm' ? rt : c.basis === 'per_container' ? (job.container_count ?? 1) : 1;
    const worked = round2(c.amount * (c.qty ?? ours));
    if (c.stated_total != null && c.qty != null && Math.abs(c.amount * c.qty - c.stated_total) > 0.5) notes.push(`${c.label}: the partner’s arithmetic does not add up (${c.amount} x ${c.qty} is ${round2(c.amount * c.qty)}, they wrote ${c.stated_total}).`);
    if (c.qty != null && (c.basis === 'per_cbm' || c.basis === 'per_container') && Math.abs(c.qty - ours) > 0.01 && !c.part) notes.push(`${c.label}: the partner priced ${c.qty} ${c.basis === 'per_cbm' ? 'cbm (W/M)' : 'container(s)'}, the job has ${round2(ours)}: the total will change.`);
    return { ...c, total: c.stated_total ?? worked };
  });
  return { charges, warnings: x.warnings, charge_notes: [...new Set(notes)] };
}

/** The totals a person compares: the freight, the origin charges, the destination charges, per currency. */
export function sectionTotals(charges: QuoteCharge[]): Array<{ section: ChargeSection; currency: string; total: number }> {
  const m = new Map<string, number>();
  for (const c of charges) {
    if (c.part || c.total == null) continue;
    if (c.section === 'freight' && charges.some((o) => o.section === 'freight' && o.all_in) && !c.all_in) continue;
    const k = `${c.section}|${c.currency}`;
    m.set(k, round2((m.get(k) ?? 0) + c.total));
  }
  return [...m].map(([k, total]) => ({ section: k.split('|')[0] as ChargeSection, currency: k.split('|')[1]!, total }));
}

// ── the price that is compared follows the Incoterm ──

export type Component = 'origin' | 'freight' | 'destination';
/** What the buyer's forwarder pays, by Incoterm: EXW everything; FOB/FCA the freight and the destination; CFR/CIF the destination only. */
export function neededComponents(incoterm: string | null | undefined): { needs: Component[]; rule: string } {
  const t = (incoterm ?? '').toUpperCase().trim();
  if (t === 'EXW') return { needs: ['origin', 'freight', 'destination'], rule: 'EXW: origin + freight + destination' };
  if (['FOB', 'FCA', 'FAS'].includes(t)) return { needs: ['freight', 'destination'], rule: `${t}: freight + destination` };
  if (['CFR', 'CIF', 'CPT', 'CIP'].includes(t)) return { needs: ['destination'], rule: `${t}: destination only (the seller pays the freight)` };
  return { needs: ['freight'], rule: t ? `${t}: compared on the freight only (no rule for this Incoterm)` : 'No Incoterm on the job: compared on the freight only' };
}

export interface Compared {
  rule: string; needs: Component[];
  parts: Array<{ component: Component; amount: number | null; source?: 'partner' | 'our tariff' }>;
  /** The sum of the parts that are there, in the comparison currency. Null when none could be worked out. */
  total: number | null;
  /** Why this quote cannot be compared like the others. An incomplete quote is never "cheaper". */
  incomplete: string[];
}

/**
 * The compared price of one quote. `toCompare` converts an amount to the comparison currency (null: no exchange rate). A component the Incoterm
 * needs and the quote does not price makes the quote INCOMPLETE. A price a person entered by hand is taken as the whole compared price.
 */
export function comparedPrice(incoterm: string | null | undefined, freight: { amount: number; currency: string }, x: { charges: QuoteCharge[]; charge_notes: string[] }, toCompare: (amount: number, currency: string) => number | null, enteredByHand = false, ours: { lines: Array<{ currency: string; total: number }>; portKnown: boolean; port: string | null } | null = null): Compared {
  const { needs, rule } = neededComponents(incoterm);
  if (enteredByHand) {
    const v = toCompare(freight.amount, freight.currency);
    return { rule: `${rule}. Entered by hand: taken as the whole price`, needs, parts: [{ component: 'freight', amount: v }], total: v, incomplete: v == null ? [`No exchange rate from ${freight.currency}`] : [] };
  }
  const incomplete: string[] = [];
  const totals = sectionTotals(x.charges);
  const parts = needs.map((component) => {
    if (component === 'freight') { const v = toCompare(freight.amount, freight.currency); if (v == null) incomplete.push(`No exchange rate from ${freight.currency}`); return { component, amount: v }; }
    let lines = totals.filter((t) => t.section === component);
    let source: 'partner' | 'our tariff' = 'partner';
    // The partner did not price the destination: OUR OWN destination charges for this port stand in for it, said as such. Nothing is guessed: no tariff, no total.
    if (!lines.length && component === 'destination' && ours?.lines.length) {
      const byCur = new Map<string, number>();
      for (const l of ours.lines) byCur.set(l.currency, round2((byCur.get(l.currency) ?? 0) + l.total));
      lines = [...byCur].map(([currency, total]) => ({ section: 'destination' as const, currency, total }));
      source = 'our tariff';
    }
    if (!lines.length) {
      const said = x.charge_notes.find((n) => n.toLowerCase().startsWith(component === 'origin' ? 'origin local charges' : 'destination charges') && /not included/i.test(n));
      incomplete.push(`Incomplete: no ${component} charges quoted${said ? ' (the partner says they are not included)' : ''}${component === 'destination' ? ` and none in our destination tariff${ours?.port ? ` for ${ours.port}` : ''}${ours && !ours.portKnown ? ' (the port is not in the tariff)' : ours?.portKnown ? ' (the port is there, but no line fits this mode and container size)' : ''}` : ''}`);
      return { component, amount: null };
    }
    let sum = 0;
    for (const l of lines) { const v = toCompare(l.total, l.currency); if (v == null) { incomplete.push(`No exchange rate from ${l.currency} (${component} charges)`); return { component, amount: null }; } sum += v; }
    return { component, amount: round2(sum), ...(component === 'destination' ? { source } : {}) };
  });
  const have = parts.filter((p) => p.amount != null);
  return { rule, needs, parts, total: have.length ? round2(have.reduce((t, p) => t + p.amount!, 0)) : null, incomplete };
}
