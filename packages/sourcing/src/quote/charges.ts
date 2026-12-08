import { parseAmount, round2 } from '@spot/intake';
import { isWm } from '@spot/kernel';
import type { QuoteCharge } from '../contracts.ts';
import { BARE_DOLLAR, CURRENCIES, codeOk, toIso } from './currencies.ts';
import { CONTAINER_UNIT } from './units.ts';
import { revenueTons } from './total.ts';

/**
 * Everything a partner's quote says about money and risk, beyond the one freight rate: every charge line in its section with its basis and the partner's own
 * line total, what is NOT included, and the partner's own warnings about the schedule. Nothing here decides the price that is compared.
 */
export type ChargeSection = 'freight' | 'origin' | 'destination' | 'other';
export type ChargeBasis = 'per_cbm' | 'per_container' | 'per_bl' | 'per_shipment' | 'flat' | 'per_kg' | 'per_truck' | 'per_pallet' | 'per_awb';
/** The contract's QuoteCharge plus what the charge reader also keeps (the contract type carries these at run time; see the report). `said` is the basis in the partner's own words. */
export interface ChargeLine extends QuoteCharge {
  basis: ChargeBasis;
  /** The quantity the partner multiplied by ("x 7.5"), and the total THEY wrote ("= USD 105.00"). */
  qty?: number | null; stated_total?: number | null;
  /** What it comes to for this job (their total when given, else worked out). Filled by priceCharges. */
  total?: number | null;
  /** The all-in freight line, or one of the parts it is made of (O/F, BAF): parts are shown, not added on top. */
  all_in?: boolean; part?: boolean;
}
export interface QuoteExtras { charges: ChargeLine[]; warnings: string[]; charge_notes: string[] }

const NUM = String.raw`\d[\d,.]*\d|\d`;
const ITEM = new RegExp(`(?<![A-Za-z])(${CURRENCIES.join('|')}|US\\$|${BARE_DOLLAR}|€|£) ?\\$? ?(${NUM})|(${NUM}) ?(${CURRENCIES.join('|')})(?![A-Za-z])`, 'gi');
const BASIS = new RegExp(String.raw`^\s*(?:\/|p\s*\/|per|p\.)\s*(w\s*\/\s*m|r\s*\/\s*t|rev(?:enue)?\.?\s*ton|frt\s*ton|cbm|m3|m³|cubic\s+met(?:er|re)|b\s*\/\s*l|bl\b|bill(?: of lading)?|doc(?:ument)?\b|set\b|shipment|shpt|consignment|entry|awb\b|air\s*waybill|kgs?\b|kilo(?:gram)?s?\b|pallets?\b|plt\b|truck(?:load)?\b|trip\b|trailer\b|${CONTAINER_UNIT})`, 'i');
const QTY = new RegExp(String.raw`^\s*[x×*]\s*(${NUM})`, 'i');

const ORIGIN_H = /\b(?:origin|pol|export|loading port|local)\b[^\n]{0,30}\b(?:charges?|chgs?|costs?)\b/i;
const DEST_H = /\b(?:dest(?:ination)?|pod|import|discharge port)\b[^\n]{0,30}\b(?:charges?|chgs?|costs?)\b/i;
const STOP = /^(?:carrier|sailing|earliest|etd|eta|transit|t\/t|validity|valid|please note|note|notes|remarks?|pol\/pod|svc|service|cargo|commodity|best regards|regards|thanks)\b/i;
const FREIGHT_WORDS = /\b(?:o\/f|ocean freight|sea freight|air freight|freight|frt|baf|caf|lss|pss|ebs|gri|bunker|all-?in|rate|offer)\b|=>|→/i;
const LOCAL_WORDS = /\b(?:thc|cfs|b\/l fee|bl fee|doc(?:umentation)? fee|doc\b|customs clearance|handling|seal|vgm|ams|ens|isps|d\/o|delivery order|wharfage|gate)\b/i;
const NOT_INCLUDED = /\b(?:not incl(?:uded|\.)?|excl(?:uded|uding|\.)?|exclusive of|extra|additional|on top|for (?:consignee|receiver|buyer)(?:'?s)? (?:a\/c|account))\b/i;

function basisOf(token: string | undefined): ChargeBasis {
  const t = (token ?? '').toLowerCase().replace(/\s+/g, '');
  if (!t) return 'flat';
  if (/^(w\/m|r\/t|rev|frt|cbm|m3|m³|cubic)/.test(t)) return 'per_cbm';
  if (/^(b\/l|bl|bill|doc|set)/.test(t)) return 'per_bl';
  if (/^(shipment|shpt|consignment|entry)/.test(t)) return 'per_shipment';
  if (/^(awb|airwaybill)/.test(t)) return 'per_awb';
  if (/^(kg|kilo)/.test(t)) return 'per_kg';
  if (/^(pallet|plt)/.test(t)) return 'per_pallet';
  if (/^(truck|trip|trailer)/.test(t)) return 'per_truck';
  return 'per_container';
}

/** A unit token as the partner wrote it, tidied for display: "w / m" -> "W/M", "40hc" -> "40HC", "cntr" -> "container". */
export function saidBasis(token: string | undefined | null): string | undefined {
  const t = (token ?? '').trim();
  if (!t) return undefined;
  const c = t.toLowerCase().replace(/\s+/g, '').replace(/^1[x×]/, '').replace(/^unit\((?=\d)/, '').replace(/\)$/, '').replace(/^(\d\d)(?:ft|foot|feet)(?=[a-z])/, '$1').replace(/highcube$/, 'hc');
  if (/^w\/m$/.test(c)) return 'W/M';
  if (/^r\/t$/.test(c)) return 'R/T';
  if (/^(rev|frt)/.test(c)) return 'revenue ton';
  if (/^(cbm|m3|m³|cubic|cu\.?m)/.test(c)) return 'cbm';
  if (/^(20|40|45)/.test(c)) return c.replace(/['’]/g, '').toUpperCase().replace('HQ', 'HC').replace(/^(\d\d)$/, "$1'");
  if (/^(b\/l|bl|bill)/.test(c)) return 'B/L';
  if (/^(awb|airwaybill)/.test(c)) return 'AWB';
  if (/^(kg|kilo)/.test(c)) return 'kg';
  if (/^(pallet|plt)/.test(c)) return 'pallet';
  if (/^(cntr|ctr|cont\b|container|fcl|fullcontainer|equip|box)/.test(c)) return 'container';
  if (/^(feu|teu)$/.test(c)) return c.toUpperCase();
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
  const charges: ChargeLine[] = [];
  const notes: string[] = [];
  const subtotals: Array<{ section: ChargeSection; currency: string; amount: number }> = [];
  let section: ChargeSection | 'none' = 'none';
  for (const raw of text.split('\n')) {
    const l = raw.replace(/[ \t]+/g, ' ').trim();
    if (!l) { section = 'none'; continue; }
    const amounts = [...l.matchAll(ITEM)].filter((m) => codeOk(m[1] ?? m[4]!));
    const dest = DEST_H.test(l);
    const origin = !dest && ORIGIN_H.test(l);
    if (dest) {
      section = 'destination';
      const who = payerOf(l);
      // round 5.0: a heading with no amount that SAYS the charges are included ("Destination charges included") is not a "not included" note (docs/records/DESTINATION-CHARGES.md)
      const saysIncluded = !amounts.length && !NOT_INCLUDED.test(l) && /\b(?:incl(?:uded|uding|usive|\.)?|inclusive\s+of|covered|all[\s-]?in)\b/i.test(l);
      if (NOT_INCLUDED.test(l) || (!amounts.length && !saysIncluded)) notes.push(`Destination charges are NOT included${who ? ` (for ${who}’s account)` : ''}.`);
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
    if ((section === 'origin' || section === 'destination') && !dest && !origin && (/\b(?:o\/f|ocean freight|sea freight|air freight|all-?in|freight rate)\b/i.test(l) || (FREIGHT_WORDS.test(l) && /(?:\/|per) ?(?:cbm|w ?\/ ?m|r ?\/ ?t|(?:20|40|45)|container|cntr|teu|kg|pallet|truck)/i.test(l))) && !LOCAL_WORDS.test(l)) section = 'none';
    const here: ChargeSection | null = section === 'origin' || section === 'destination' ? section : LOCAL_WORDS.test(l) && !/\ball-?in\b/i.test(l) ? 'other' : FREIGHT_WORDS.test(l) ? 'freight' : /^total\b/i.test(l) ? 'other' : null;
    if (!here) continue;
    if (/^(?:sub-?)?total\b/i.test(l) || /^ttl\b/i.test(l)) {
      const m = amounts[amounts.length - 1]!;
      const n = parseAmount(m[2] ?? m[3]!);
      if (n) subtotals.push({ section: here, currency: toIso(m[1] ?? m[4]!), amount: round2(n) });
      continue;
    }
    let prevEnd = 0;
    let last: ChargeLine | null = null;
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
      const said = saidBasis(b?.[1]);
      last = { section: sec, label: (label || (allIn ? 'All-in' : sec === 'freight' ? 'Freight' : 'Charge')).slice(0, 80), currency: toIso(m[1] ?? m[4]!), amount: round2(n), basis: basisOf(b?.[1]), ...(said ? { said } : {}), qty: q ? parseAmount(q[1]!) : null, stated_total: null, ...(allIn ? { all_in: true } : {}) };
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
    const sum = lines.reduce((t, c) => t + (c.stated_total ?? (c.qty ? c.amount * c.qty : c.basis === 'per_cbm' || c.basis === 'per_container' || c.basis === 'per_kg' || c.basis === 'per_truck' || c.basis === 'per_pallet' ? NaN : c.amount)), 0);
    if (lines.length && !Number.isNaN(sum) && Math.abs(sum - s.amount) > 0.5) notes.push(`The partner’s ${s.section === 'other' ? '' : `${s.section} `}total (${s.currency} ${s.amount}) does not match their lines (${s.currency} ${round2(sum)}): check with them.`);
  }
  return { charges, warnings: scheduleWarnings(text), charge_notes: [...new Set(notes)] };
}

const SCHEDULE = /\b(?:miss(?:es|ed)?\b|will not make|won'?t make|not make it|cannot make|can ?not meet|arrives? after|would arrive|after your required|later than (?:your|the) required|too late|rolled|roll-?over|no space|fully booked|shut ?out|blank sailing|omit(?:s|ted)?|delay(?:ed|s)?|congestion|next (?:vessel|sailing) only)\b/i;
/**
 * The partner's own caveats about the price or the schedule: "ETD subject to vessel space", "schedule not guaranteed", "subject to equipment availability", "rate subject to
 * change", "subject to PSS / GRI / peak season surcharge USD 300", and the Arabic equivalents. A quote carrying one is never the suggestion (compare treats every warning as the sender's).
 */
const CAVEAT = new RegExp([
  String.raw`\bsubject\s+to\s+(?:[\w/-]+\s+){0,2}?(?:space|equipment|availability|slots?|allocation)\b`,
  String.raw`\b(?:schedules?|sailings?|etd|eta|departures?)\b[^.\n]{0,40}\b(?:not\s+guaranteed|tentative|not\s+confirmed)\b|\bnot\s+guaranteed\b`,
  String.raw`\b(?:rates?|prices?|offer)\b[^.\n]{0,25}\bsubject\s+to\s+(?:change|review|revision|reconfirmation|confirmation)\b|\bsubject\s+to\s+(?:change\s+without|rate\s+change|reconfirmation)\b`,
  String.raw`\bsubject\s+to\s+(?:[\w/&-]+\s+){0,4}?(?:pss|gri|ebs|lss|baf|caf|peak(?:[- ]season)?|surcharges?|war[- ]risk|congestion)\b`,
  'يخضع\\s+(?:لل|ل)(?:ال)?(?:توفر|رسوم|زيادة|تغيير|تغير)',
  '(?:رهن|مرهون|مشروط|حسب)\\S*\\s+(?:ب|ل)?(?:ال)?توفر',
  'الجدول\\S*\\s+(?:الزمني\\s+)?غير\\s+مضمون|غير\\s+مضمون',
  '(?:الأسعار|السعر|الاسعار)\\s+(?:قابل|عرضة)\\S*\\s+(?:لل|ل)?(?:ال)?(?:تغيير|تغير|تعديل)',
].join('|'), 'i');

/** The partner's own sentences about the schedule not working or the price being conditional. Wrapped lines are joined first, so a sentence broken over two lines is read whole. */
export function scheduleWarnings(input: string): string[] {
  const text = withoutListMarkers(input);
  const out: string[] = [];
  for (const para of text.split(/\n\s*\n/)) {
    const joined = para.split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
    for (const s of joined.split(/(?<=[.!?؟])\s+(?=[A-Z0-9\u0600-\u06FF])/)) {
      const t = s.trim();
      if (t.length > 8 && t.length <= 320 && (SCHEDULE.test(t) || CAVEAT.test(t)) && !out.includes(t)) out.push(t);
    }
  }
  return out.slice(0, 8);
}

/** A validity already past ("valid until 15 November 2026", read on 1 December 2026) is a warning in the sender's column, so the quote is never the suggestion. Null when not past or not a date. */
export function expiredWarning(validUntil: string | null, today: Date): string | null {
  if (!validUntil || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return null;
  const now = today.toISOString().slice(0, 10);
  return validUntil < now ? `Quote expired: its validity (${validUntil}) is already past (read on ${now}). Ask the partner to reconfirm the rate.` : null;
}

/** Said when a per-truck charge meets a job with no truck count (the same words as the rate sheets and `totalFor`). */
export const NO_TRUCK_COUNT_NOTE = 'The RFQ has no truck count: ask the customer or enter it.';

/** What the job holds, as far as a charge's basis needs it. A quantity the RFQ does not state is NEVER assumed (round 3.0, batch 3): the line is not worked out and a person is asked. */
export interface ChargeJob {
  volume_cbm: number | null; weight_kg?: number | null; container_count: number | null; chargeable_kg?: number | null; trucks?: number | null; pallets?: number | null;
  /** The lane's mode. On LCL (or when not known) a per-cbm line is a W/M line; elsewhere a per-cbm line is charged on the volume alone (as the rate sheets and the tariff do). */
  mode?: string | null;
}

/**
 * Which quantity a basis needs, as the code word of the "ask" note (owner's ruling, 2026-12-08: a W/M charge needs BOTH the volume and the weight; a per-cbm line needs the volume;
 * a per-kg line needs the weight; a missing figure is asked, never counted as 0). `volume_or_weight` is kept only so notes stored before the ruling still read.
 */
export type MissingQuantity = 'container_count' | 'weight' | 'truck_count' | 'pallet_count' | 'volume' | 'volume_and_weight' | 'volume_or_weight';
/**
 * A note about a charge line's quantity, as a CODE and its params (worded in the reader's language at display time by the quoting reasons):
 * `charge_qty_missing` the RFQ does not state the quantity the line is charged on, so it is not worked out (ask the customer or enter it);
 * `lcl_minimum` a per-cbm (W/M) line on a cargo under 1 cbm (W/M) is charged as 1, the minimum, and this says so.
 */
export interface QuantityNote {
  code: 'charge_qty_missing' | 'lcl_minimum';
  /** `basis: 'wm'` on a charge_qty_missing note: the line is W/M, which needs both figures (the sentence says so). */
  params: { label: string; what?: MissingQuantity; wm?: string; basis?: 'wm' };
  /** The section of the line the note is about, and whether a person typed the line (a typed freight or other line is added to the freight; a read one is shown only). */
  section?: ChargeSection; hand?: boolean;
}

/** Whether a per-cbm line is charged W/M (the greater of the volume in cbm and the weight in tonnes): the ONE rule of @spot/kernel `isWm` (LCL, a job of unknown mode, or the partner wrote W/M). */
export const isWmLine = (c: { basis: ChargeBasis; said?: string | null }, mode: string | null | undefined): boolean => c.basis === 'per_cbm' && isWm(mode, c.said);

const pos = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/**
 * What each charge comes to for THIS job. The partner's own line total is kept when they give one, and checked: if their quantity is not ours
 * (they priced 7.5 cbm, the job says 9), that is said, because the total will move. A quantity the RFQ does not state is never taken as 1: the line
 * gets no total (unless the partner wrote their own quantity or total) and a `charge_qty_missing` note asks a person. A W/M line needs BOTH the volume and the weight (owner, 2026-12-08:
 * one of them alone is never enough, the other is never 0); a plain per-cbm line needs the volume. The W/M minimum of 1 cbm stays and is noted when both figures are there.
 */
export function priceCharges(x: QuoteExtras, job: ChargeJob): QuoteExtras & { qty_notes: QuantityNote[] } {
  const notes = [...x.charge_notes];
  const qtyNotes: QuantityNote[] = [];
  const cbm = pos(job.volume_cbm), kg = pos(job.weight_kg);
  // the cargo's own W/M figure, before the minimum: only when BOTH figures are stated (a missing one is never counted as 0)
  const wm = cbm == null || kg == null ? null : Math.max(cbm, kg / 1000);
  const countable = (b: ChargeBasis) => b === 'per_cbm' || b === 'per_container' || b === 'per_kg' || b === 'per_truck' || b === 'per_pallet';
  /** The job's quantity for a line, or what is missing. per_bl, per_shipment, flat, per_awb: one, by their meaning. */
  const oursFor = (c: ChargeLine): { q: number } | { missing: MissingQuantity } => {
    switch (c.basis) {
      case 'per_cbm':
        // W/M needs the volume AND the weight; a plain per-cbm line (not LCL, not W/M in the partner's words) needs the volume
        if (isWmLine(c, job.mode)) return wm == null ? { missing: cbm == null && kg == null ? 'volume_and_weight' : cbm == null ? 'volume' : 'weight' } : { q: revenueTons({ volume_cbm: cbm, weight_kg: kg }) };
        return cbm == null ? { missing: 'volume' } : { q: cbm };
      case 'per_container': { const n = pos(job.container_count); return n == null ? { missing: 'container_count' } : { q: n }; }
      case 'per_kg': { const n = pos(job.chargeable_kg) ?? kg; return n == null ? { missing: 'weight' } : { q: n }; }
      case 'per_truck': { const n = pos(job.trucks); return n == null ? { missing: 'truck_count' } : { q: n }; }
      case 'per_pallet': { const n = pos(job.pallets); return n == null ? { missing: 'pallet_count' } : { q: n }; }
      default: return { q: 1 };
    }
  };
  const unitName = (b: ChargeBasis) => (b === 'per_cbm' ? 'cbm (W/M)' : b === 'per_container' ? 'container(s)' : b === 'per_kg' ? 'kg' : b === 'per_truck' ? 'truck(s)' : 'pallet(s)');
  const charges = x.charges.map((c) => {
    const o = oursFor(c);
    if (c.stated_total != null && c.qty != null && Math.abs(c.amount * c.qty - c.stated_total) > 0.5) notes.push(`${c.label}: the partner’s arithmetic does not add up (${c.amount} x ${c.qty} is ${round2(c.amount * c.qty)}, they wrote ${c.stated_total}).`);
    if ('missing' in o) {
      // the RFQ does not state the quantity: the line is NOT priced for one (the partner's own quantity or total, if they wrote one, still stands); a person is asked
      if (c.qty == null && c.stated_total == null) {
        const wmLine = isWmLine(c, job.mode) && o.missing !== 'volume_and_weight';
        qtyNotes.push({ code: 'charge_qty_missing', params: { label: c.label, what: o.missing, ...(wmLine ? { basis: 'wm' as const } : {}) }, section: c.section, ...((c as { hand?: boolean }).hand ? { hand: true } : {}) });
        return { ...c, total: null };
      }
      return { ...c, total: c.stated_total ?? round2(c.amount * c.qty!) };
    }
    if (c.qty != null && countable(c.basis) && Math.abs(c.qty - o.q) > 0.01 && !c.part) notes.push(`${c.label}: the partner priced ${c.qty} ${unitName(c.basis)}, the job has ${round2(o.q)}: the total will change.`);
    // the W/M minimum of 1 cbm stays; when it is what the line is charged on, it is said
    if (isWmLine(c, job.mode) && c.qty == null && c.stated_total == null && wm != null && wm < 1) qtyNotes.push({ code: 'lcl_minimum', params: { label: c.label, wm: String(round2(wm)) }, section: c.section, ...((c as { hand?: boolean }).hand ? { hand: true } : {}) });
    return { ...c, total: c.stated_total ?? round2(c.amount * (c.qty ?? o.q)) };
  });
  return { charges, warnings: x.warnings, charge_notes: [...new Set(notes)], qty_notes: qtyNotes.filter((n, i, a) => a.findIndex((m) => m.code === n.code && m.params.label === n.params.label && m.params.what === n.params.what && m.section === n.section) === i) };
}

/** The totals a person compares: the freight, the origin charges, the destination charges, per currency. */
export function sectionTotals(charges: ChargeLine[]): Array<{ section: ChargeSection; currency: string; total: number }> {
  const m = new Map<string, number>();
  for (const c of charges) {
    if (c.part || c.total == null) continue;
    if (c.section === 'freight' && charges.some((o) => o.section === 'freight' && o.all_in) && !c.all_in) continue;
    const k = `${c.section}|${c.currency}`;
    m.set(k, round2((m.get(k) ?? 0) + c.total));
  }
  return [...m].map(([k, total]) => ({ section: k.split('|')[0] as ChargeSection, currency: k.split('|')[1]!, total }));
}
