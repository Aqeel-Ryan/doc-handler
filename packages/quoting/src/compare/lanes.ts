// Options across ONE or TWO lanes. PURE: no database. See build.ts for how the rows are written.
//  - planOptions: which quotes make which options (a through quote alone; a lane-1 quote with a lane-2 quote), the quotes waiting for a lane, the lanes nobody priced;
//  - comparedAcrossLanes: the compared price of an option of two quotes: origin charges from the FIRST quote, destination charges from the LAST, freight from both plus what
//    is charged where the lanes join, each counted once.
import { round2 } from '../margin/price.ts';
import { comparedPrice, type Component, type Compared, type ComparedReason, type Needed, type PartResult, type PricedInput, type TariffOffer } from './components.ts';

/** What the planner needs to know about a quote. */
export interface LaneQuote { id: string; partner_id: string | null; lane_id: string | null; lane_ids?: string[] | null; needs_lane?: boolean }

/** The lane ids a quote prices, in lane order; null = not assigned to any lane. On a ONE-lane RFQ a quote with no lane belongs to the one lane (as it always did). */
export function lanesOfQuote(q: LaneQuote, laneIds: string[]): string[] | null {
  const own = q.lane_ids?.length ? q.lane_ids : q.lane_id ? [q.lane_id] : null;
  if (laneIds.length <= 1) return own ?? laneIds;
  if (q.needs_lane || !own) return null;
  const known = laneIds.filter((l) => own.includes(l));
  return known.length === own.length && known.length > 0 ? known : null;
}

export interface Plan<Q> {
  /** Every option that can be built, best first (through quotes first, then pairs, the most recent quotes first). Not yet capped. */
  candidates: Q[][];
  /** Quotes of the RFQ that wait for a person to say which lane they price (two-lane RFQs only). */
  waiting: Q[];
  /** Two-lane RFQs: the lanes (1 or 2) that no quote prices, so no option can be built through them. */
  unpricedLanes: number[];
}

/**
 * `quotes` are the received or selected quotes of the RFQ, NEWEST FIRST; `laneIds` the RFQ's lanes in order.
 * One lane: the latest quote of each partner (a rate-sheet quote has no partner: each stands alone).
 * Two lanes: through quotes (one per partner) are options by themselves; the latest lane-1 quote of each partner pairs with the latest lane-2 quote of each partner (every pair is an option).
 */
export function planOptions<Q extends LaneQuote>(quotes: Q[], laneIds: string[]): Plan<Q> {
  const latestOf = (list: Q[]): Q[] => { const seen = new Set<string>(); return list.filter((q) => { const k = q.partner_id ?? `sheet:${q.id}`; return seen.has(k) ? false : (seen.add(k), true); }); };
  if (laneIds.length <= 1) {
    const mine = quotes.filter((q) => q.lane_id == null || laneIds.length === 0 || q.lane_id === laneIds[0]);
    return { candidates: latestOf(mine).map((q) => [q]), waiting: [], unpricedLanes: [] };
  }
  const [l1, l2] = laneIds as [string, string];
  const through: Q[] = [], first: Q[] = [], second: Q[] = [], waiting: Q[] = [];
  for (const q of quotes) {
    const ls = lanesOfQuote(q, laneIds);
    if (!ls) waiting.push(q);
    else if (ls.length === 2) through.push(q);
    else if (ls[0] === l1) first.push(q);
    else if (ls[0] === l2) second.push(q);
    else waiting.push(q);
  }
  const t = latestOf(through), a = latestOf(first), b = latestOf(second);
  const pairs: Array<{ i: number; j: number }> = [];
  a.forEach((_, i) => b.forEach((__, j) => pairs.push({ i, j })));
  pairs.sort((x, y) => (x.i + x.j) - (y.i + y.j) || x.i - y.i);
  const candidates: Q[][] = [...t.map((q) => [q]), ...pairs.map((p) => [a[p.i]!, b[p.j]!])];
  const unpricedLanes: number[] = [];
  if (!t.length && !a.length) unpricedLanes.push(1);
  if (!t.length && !b.length) unpricedLanes.push(2);
  return { candidates, waiting, unpricedLanes };
}

export interface LegPrice { price: number | null }
export type ComparedAcross = Compared & { legs: LegPrice[] };

const sumAmounts = (xs: Array<number | null>): number | null => { const v = xs.filter((x): x is number => x != null); return v.length ? round2(v.reduce((a, b) => a + b, 0)) : null; };

/**
 * The compared price of an option made of one quote (it reaches the destination: a one-lane quote, or a through quote) or two quotes (lane 1, then lane 2).
 * Two quotes: ORIGIN charges are the first quote's, DESTINATION charges the last quote's (and the destination tariff fills a gap at the FINAL destination only); FREIGHT is the sum of both
 * quotes' freight (each must be priced when the Incoterm makes freight ours). Whatever the first quote lists as destination charges and the last as origin charges is charged where the lanes JOIN
 * (terminal handling, release, transit formalities, pick-up): it is paid to the partners, so when the freight is ours it is added to the freight (decision 84).
 * A part the Incoterm makes ours that nobody priced makes the option incomplete, as for one quote (its reason names the lane in `params.leg`).
 */
export function comparedAcrossLanes(need: Needed, parts: PricedInput[], convert: (amount: number, from: string) => number | null, currency: string, tariff: TariffOffer | null = null): ComparedAcross {
  if (parts.length <= 1) { const c = comparedPrice(need, parts[0]!, convert, currency, tariff); return { ...c, legs: [{ price: c.price }] }; }
  const last = parts.length - 1;
  const results = parts.map((p, i) => comparedPrice({ ...need, needs: need.needs.filter((c) => (c !== 'origin' || i === 0) && (c !== 'destination' || i === last)) }, p, convert, currency, i === last ? tariff : null));
  const reasons: ComparedReason[] = results.flatMap((r, i) => r.reasons.map((x) => ({ ...x, params: { ...x.params, leg: String(i + 1) } })));
  const fr = results.map((r) => r.components.freight);
  const freight: PartResult = { state: 'missing', amount: null, currency, from: null, note: null };
  if (!need.needs.includes('freight')) { freight.state = 'not_needed'; freight.amount = sumAmounts(fr.map((f) => f.amount)); }
  else if (fr.every((f) => f.state === 'priced' || f.state === 'filled')) {
    freight.state = 'priced'; freight.amount = sumAmounts(fr.map((f) => f.amount)) ?? null; freight.from = fr.some((f) => f.from === 'quote') ? 'quote' : 'covered';
    if (freight.amount == null) freight.note = 'Covered by the typed price.';
  } else freight.note = fr.find((f) => f.state !== 'priced' && f.note)?.note ?? null;
  const prices = results.map((r) => r.price);
  if (need.needs.includes('freight') && freight.state === 'priced') {
    // what is charged where the lanes join: all of it or none, so a failed exchange rate never leaves a part sum behind
    const lines = parts.flatMap((p, i) => p.sections.filter((x) => (x.section === 'destination' && i < last) || (x.section === 'origin' && i > 0)).map((x) => ({ i, ...x })));
    const converted = lines.map((x) => ({ i: x.i, cur: x.currency, v: convert(x.total, x.currency) }));
    const bad = converted.find((x) => x.v == null);
    if (bad) {
      freight.state = 'missing'; freight.amount = null; freight.note = `No exchange rate from ${bad.cur} to ${currency}.`;
      reasons.push({ code: 'no_rate', component: 'freight', text: `No exchange rate from ${bad.cur} to ${currency}, so the charges at the transfer point cannot be priced in ${currency}. Add the rate on the Exchange rates page.`, params: { from: bad.cur, to: currency, component: 'freight', leg: String(bad.i + 1) } });
    } else {
      let total = 0;
      for (const x of converted) { total += x.v!; prices[x.i] = round2((prices[x.i] ?? 0) + x.v!); }
      total = round2(total);
      if (total) { freight.amount = round2((freight.amount ?? 0) + total); freight.join = total; }
    }
  }
  const components: Record<Component, PartResult> = { origin: results[0]!.components.origin, freight, destination: results[last]!.components.destination };
  return { components, price: sumAmounts(prices), reasons, legs: prices.map((price) => ({ price })) };
}

/** Day arithmetic on YYYY-MM-DD. */
export const addDaysIso = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface LegSchedule { etd: string | null; transit_days: number | null; valid_until: string | null }
export interface Schedule { etd: string | null; arrival: string | null; transitDays: number | null; transitMissing: boolean; validUntil: string | null; connects: { ok: true } | { ok: false; arrives: string; departs: string } }

/**
 * The timing of an option. Validity = the EARLIEST validity of its quotes. Transit of a pair = the SUM of both, only when both are stated (else null, `transitMissing`); the transfer between the lanes is NOT included.
 * Lane 2 must start on or after lane 1 arrives (etd + transit), when those dates are known; arrival of the whole = lane 2's etd + its transit, else (no lane-2 date) lane 1's etd + the summed transit.
 */
export function scheduleOf(legs: LegSchedule[]): Schedule {
  const valids = legs.map((l) => l.valid_until).filter((v): v is string => !!v);
  const validUntil = valids.length ? valids.reduce((a, b) => (a <= b ? a : b)) : null;
  const first = legs[0]!, lastLeg = legs[legs.length - 1]!;
  const stated = legs.every((l) => l.transit_days != null);
  const transitDays = legs.length === 1 ? first.transit_days : stated ? legs.reduce((s, l) => s + (l.transit_days as number), 0) : null;
  let arrival: string | null = null;
  if (legs.length === 1) arrival = first.etd && first.transit_days ? addDaysIso(first.etd, first.transit_days) : null;
  else if (lastLeg.etd && lastLeg.transit_days) arrival = addDaysIso(lastLeg.etd, lastLeg.transit_days);
  else if (first.etd && transitDays) arrival = addDaysIso(first.etd, transitDays);
  let connects: Schedule['connects'] = { ok: true };
  if (legs.length === 2 && first.etd && first.transit_days && lastLeg.etd) {
    const arrives = addDaysIso(first.etd, first.transit_days);
    if (lastLeg.etd < arrives) connects = { ok: false, arrives, departs: lastLeg.etd };
  }
  return { etd: first.etd, arrival, transitDays, transitMissing: legs.length > 1 && !stated, validUntil, connects };
}
