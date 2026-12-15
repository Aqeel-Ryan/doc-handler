import { randomUUID } from 'node:crypto';
import type { Tx } from '@spot/db';
import { listQuotes, loadRfqContext, type QuoteView, type RfqContext } from '@spot/sourcing/service';
import { COVERAGE_NOT_STATED_TEXT, priceCharges, sectionTotals, type ChargeLine } from '@spot/sourcing/quote';
import { round2 } from '../margin/price.ts';
import { equipmentKeyOf, priceTariffLines } from '../tariff/price.ts';
import { tariffFor } from '../tariff/service.ts';
import { neededComponents, type TariffOffer, type ComparedReason, type Component, type CustomerRole, type Needed, type PartResult } from './components.ts';
import { ackSatisfied, storedAck, unpricedItems } from './ack.ts';
import { confirmedPlaceAliases, coverageNoAnswers, destChargesAnswers, stopShortAnswers } from './stop-short-answers.ts';
import { isDestination, reachesDestination, stopsShort, type DestinationFacts } from './coverage.ts';
import { destinationWordsOf, type DestReach } from './destination-case.ts';
import { coverageNotStated } from './choose-coverage.ts';
import { missingQuantityText, reasonText } from '../reasons.ts';
import { comparedAcrossLanes, planOptions, scheduleOf } from './lanes.ts';
import { companyRateBook } from '../fx/service.ts';
import { todayIn } from '../fx/dates.ts';
import { convertWithSources, distinctRates, staleWarning, type UsedRate } from '../fx/convert.ts';

export { todayIn };

/** A fee line named as a transfer, border or transit fee: charged where two lanes join. Not "transit time" and not customs clearance, which is never estimated. */
const TRANSFER_FEE = /\b(?:transfer|trans-?ship(?:ment)?|trans-?load(?:ing)?|border|cross[- ]?border|transit\s+(?:fee|charge|document|doc|customs))\b/i;

/** At most this many options are compared; more partner quotes than this are left out and the caller is told (a note with code 'capped'). */
export const MAX_OPTIONS = 12;

export interface Reason { code: string; component: string; text: string; params: Record<string, string> }
export interface WarningItem { code: string; text: string; params?: Record<string, string>; /** 'sender' = the partner's own warning about the quote (blocks the suggestion); 'compare' = said by Spot; 'note' = the charge reader's note. */ from: 'sender' | 'compare' | 'note' }
export interface OptionRow {
  id: string; runId: string; partnerQuoteIds: string[]; partnerNames: string[]; currency: string; price: number | null;
  components: Record<Component, PartResult> & { /** Round 5.0: what our destination tariff adds, in the company currency; null when it adds nothing. */ dest_tariff?: number | null; /** Round 5.0: what the last quote's words say of the destination charges (shown beside a No). */ dest_words?: 'included' | 'not_included' | 'both' | null; legs?: OptionLeg[]; through?: boolean; fx: UsedRate[]; schedule: { etd: string | null; arrival: string | null; transit_days: number | null }; why: { ineligible: Array<{ code: string; params: Record<string, string> }>; not_suggested: { code: string; params: Record<string, string> } | null } };
  complete: boolean; incompleteReasons: Reason[]; eligible: boolean; ineligibleReason: string | null; suggested: boolean; notSuggestedReason: string | null; rank: number | null;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: QuoteView['coverage']; warnings: WarningItem[]; incoterm: string | null;
}
export interface BuildNote { code: 'capped' | 'no_quotes' | 'waiting_lane' | 'lane_not_priced'; text: string; params?: Record<string, string> }
/** One quote of an option on a TWO-lane RFQ, as the screen shows it (lane order). `lanes` = the lane numbers it prices ([1], [2] or [1, 2] for a through quote). */
export interface OptionLeg { quote_id: string; partner: string; lanes: number[]; price: number | null; currency: string; quote_total: number | null; transit_days: number | null; etd: string | null; valid_until: string | null; routing: 'direct' | 'via_hub' | null; via_port: string | null }
export interface BuildResult { runId: string; builtAt: Date; options: OptionRow[]; notes: BuildNote[]; needed: Needed; currency: string }

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the lane's destination is beyond: for CPT/CIP the L rule needs to know if the named place is beyond the arrival terminal. Sea and air only; a place we cannot judge is not beyond. */
function beyondTerminal(mode: string, functions: string | null, locode: string | null): boolean {
  if (!locode || !functions) return false;
  if (mode === 'FCL' || mode === 'LCL') return functions[0] !== '1';
  if (mode === 'AIR') return functions[3] !== '4';
  return false;
}

type PQ = QuoteView & { lane_ids: string[] | null; needs_lane: boolean };
interface LaneFacts { ctx: RfqContext; destFn: string | null; destNames: string[]; job: { volume_cbm: number | null; weight_kg: number | null; container_count: number | null; chargeable_kg: number | null; trucks: number | null; pallets: number | null; mode: string } }

/**
 * Builds the options of an RFQ. ONE lane: one option per received partner quote (the latest of each partner; superseded and rejected quotes do not count; a quote entered by hand does).
 * TWO lanes: a THROUGH quote (one quote pricing both lanes) is an option; so is every pair of a lane-1 quote and a lane-2 quote (see planOptions); a quote that waits for a lane assignment is left out and said.
 * At most 12 options. Everything decided here is WRITTEN as rows of quote_option (reasons included) under a new run id; the earlier current rows become 'superseded'. No guard on the RFQ's
 * stage (see runComparison); no timeline entry. Run inside the company's transaction.
 */
export async function buildOptions(tx: Tx, rfqId: string, o: { now?: Date } = {}): Promise<BuildResult> {
  const now = o.now ?? new Date();
  const laneIds = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map((r) => r.id as string).slice(0, 2);
  const two = laneIds.length > 1;
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  const extra = (await tx.query(`SELECT customer_role, to_char(ready_date, 'YYYY-MM-DD') AS ready_date, to_char(needed_by, 'YYYY-MM-DD') AS needed_by, transshipment_pref FROM rfq WHERE id = $1`, [rfqId])).rows[0]!;
  const set = (await tx.query(`SELECT trim(quote_currency) AS quote_currency, timezone FROM company_setting`)).rows[0]!;
  const currency: string = set.quote_currency;
  const { book, today, maxAgeDays } = await companyRateBook(tx, { now });
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const factsOf = async (c: RfqContext): Promise<LaneFacts> => {
    const eq = c.lane.equipment as Record<string, unknown>;
    const destFn = c.lane.destLocode ? ((await tx.query(`SELECT functions FROM ref_unlocode WHERE code = $1`, [c.lane.destLocode])).rows[0]?.functions as string | null | undefined) ?? null : null;
    return { ctx: c, destFn, destNames: [c.facts.dest_name, c.lane.destText ?? '', c.lane.destLocode ?? ''].filter(Boolean),
      job: { volume_cbm: num(c.volumeCbm == null ? null : Number(c.volumeCbm)) ?? num(eq.cbm), weight_kg: num(c.weightKg == null ? null : Number(c.weightKg)) ?? num(eq.kg),   // the cargo's figures, else the lane's (as the tariff, totalFor and the rate sheets read them)
       container_count: c.lane.mode === 'FCL' ? num(eq.count) : null, chargeable_kg: num(eq.chargeable_kg), trucks: num(eq.trucks), pallets: num(eq.pallets), mode: c.lane.mode } };
  };
  const first = await factsOf(ctx);
  const last = two ? await factsOf(await loadRfqContext(tx, rfqId, laneIds[1]!)) : first;   // the FINAL destination: the last lane's
  const warnMode = two ? ([first, last].map((l) => l.ctx.lane.mode).find((m) => ['AIR', 'FTL', 'LTL'].includes(m)) ?? first.ctx.lane.mode) : ctx.lane.mode;
  const needed = neededComponents(ctx.incoterm, (extra.customer_role as CustomerRole | null) ?? null, { mode: warnMode, beyondTerminal: beyondTerminal(last.ctx.lane.mode, last.destFn, last.ctx.lane.destLocode) });
  const eq = last.ctx.lane.equipment as Record<string, unknown>;

  // our own destination tariff: looked up once for the FINAL destination, mode and size, and priced for this RFQ's own cargo (used only where an option's destination is a gap nobody priced)
  let tariffOffer: TariffOffer | null = null;
  if (needed.needs.includes('destination')) {
    const lines = await tariffFor(tx, { locode: last.ctx.lane.destLocode, mode: last.ctx.lane.mode, equipmentKey: equipmentKeyOf(last.ctx.lane.mode, eq), on: today });
    if (lines.length) {
      const p = priceTariffLines(lines, { mode: last.ctx.lane.mode, equipment: eq, volumeCbm: last.job.volume_cbm, weightKg: last.job.weight_kg });
      tariffOffer = { found: true, totals: p.totals, unpriced: p.unpriced.map((u) => `${u.label} (${u.why})`), unpricedAr: p.unpriced.map((u) => `${u.label} (${missingQuantityText(u.what, 'ar') ?? u.why})`), minimum: p.priced.filter((x) => x.minimum_wm != null).map((x) => ({ label: x.label, wm: x.minimum_wm! })) };
    }
  }

  // the quotes that count: the latest received/selected quote of each partner on each lane (a quote with no lane belongs to the one lane of a one-lane RFQ; on two lanes a quote not yet given a lane waits)
  const meta = new Map((await tx.query(`SELECT id, lane_ids, needs_lane FROM partner_quote WHERE rfq_id = $1`, [rfqId])).rows.map((r) => [r.id as string, r] as const));
  const all: PQ[] = (await listQuotes(tx, rfqId)).filter((q) => q.status === 'received' || q.status === 'selected').map((q) => ({ ...q, lane_ids: (meta.get(q.id)?.lane_ids as string[] | null | undefined) ?? null, needs_lane: !!meta.get(q.id)?.needs_lane }));   // listQuotes is newest first
  const plan = planOptions(all, laneIds);
  const used = plan.candidates.slice(0, MAX_OPTIONS);
  const notes: BuildNote[] = [];
  const left = plan.candidates.length - used.length;
  if (left > 0) notes.push(two
    ? { code: 'capped', text: `Only ${MAX_OPTIONS} options are compared; ${left} more ${left === 1 ? 'was' : 'were'} left out.`, params: { max: String(MAX_OPTIONS), left: String(left), what: 'options' } }
    : { code: 'capped', text: `Only ${MAX_OPTIONS} partner quotes are compared (the most recent ones); ${left} older ${left === 1 ? 'quote was' : 'quotes were'} left out.`, params: { max: String(MAX_OPTIONS), left: String(left) } });
  if (plan.waiting.length) notes.push({ code: 'waiting_lane', text: `${plan.waiting.length} ${plan.waiting.length === 1 ? 'quote waits' : 'quotes wait'} for a lane assignment.`, params: { n: String(plan.waiting.length) } });
  if (!used.length) {
    if (two && all.length > plan.waiting.length) for (const l of plan.unpricedLanes) notes.push({ code: 'lane_not_priced', text: `Nobody has priced lane ${l} yet, so no option can be built.`, params: { lane: String(l) } });
    else notes.push({ code: 'no_quotes', text: 'No partner has sent a price that can be compared yet.' });
  }

  const runId = randomUUID();
  const answeredShort = await stopShortAnswers(tx, rfqId);   // "No, one lane is enough": those quotes stop short for good (incomplete, never cheaper, never suggested)
  const answeredNo = await coverageNoAnswers(tx, rfqId);     // owner, round 4.0: a "No" to the coverage question makes the option incomplete at once
  const aliases = await confirmedPlaceAliases(tx, rfqId);    // places match exactly or by an alias a person confirmed
  const destAnswers = await destChargesAnswers(tx, rfqId);   // round 5.0: a person's answer about destination charges the partner says nothing of
  const destOf = (d: LaneFacts, interLane: boolean): DestinationFacts => ({ locode: d.ctx.lane.destLocode, names: d.destNames, mode: d.ctx.lane.mode, functions: d.destFn, interLane, aliases });
  const rows: OptionRow[] = used.map((parts) => option(parts));

  function option(parts: PQ[]): OptionRow {
    const pair = parts.length > 1, through = two && !pair;
    const jobFacts = (k: number) => (pair && k > 0 ? last : first);                    // a through quote is worked out for the first lane's cargo
    const destFacts = (k: number) => (pair ? (k === 0 ? first : last) : last);          // the lane whose destination this quote must reach: its own (a through quote: the final one)
    const fxUsed: UsedRate[] = [];
    const prepared = parts.map((q, k) => {
      const x = priceCharges({ charges: (q.charges ?? []) as ChargeLine[], warnings: [], charge_notes: q.charge_notes ?? [] }, jobFacts(k).job);
      // decision 84: on a pair, a fee the partner files under "other" but names as a transfer or a border or transit fee is charged where the lanes join
      const asJoin = (c: ChargeLine) => pair && !(c as { hand?: boolean }).hand && c.section === 'other' && TRANSFER_FEE.test(c.label) ? { ...c, section: k === 0 ? 'destination' as const : 'origin' as const } : c;
      const sections = sectionTotals(x.charges.map(asJoin)).filter((s): s is typeof s & { section: 'origin' | 'destination' } => s.section === 'origin' || s.section === 'destination');
      const total = q.total_amount == null ? null : Number(q.total_amount);
      // the lines a PERSON typed under freight or other are part of the freight; the ones read from a mail keep their old meaning (shown, not added)
      const freightExtras = sectionTotals(x.charges.filter((c) => (c as { hand?: boolean }).hand && (c.section === 'freight' || c.section === 'other'))).map((t) => ({ currency: t.currency, total: t.total }));
      // Round 5.0 (DESTINATION-CHARGES.md, destination-case.ts): where the rate ends and what the partner's own words say about the destination charges decide who prices them and what is stated.
      // A rate that stops short (read so, a person's "No", or "one lane is enough") keeps our tariff for the destination's own charges; the delivery from the stop is stated (owner item 2 of round 4.0).
      const d = destOf(destFacts(k), pair && k === 0);
      const reach: DestReach = answeredShort.has(q.id) || answeredNo.has(q.id) || stopsShort(q.coverage, d) ? 'stops_short'
        : reachesDestination(q.coverage, d) ? 'reaches' : coverageNotStated(q.coverage) ? 'not_stated' : 'stated';
      const ev = (q.evidence ?? {}) as Record<string, string>;
      const destWords = destinationWordsOf([q.coverage?.text, ev.coverage, ev.price, ...x.charge_notes]);
      return { q, x, reach, destWords, input: { freight: { amount: total, currency: q.currency.trim() }, sections, chargeNotes: x.charge_notes, covers: q.covers ?? null, freightExtras, reach, destWords, destAnswer: destAnswers.get(q.id) ?? (q.covers && q.covers.destination === false ? 'not_included' : null) } };   // a person who typed the price and left "destination" unticked said it is not in it
    });
    const cmp = comparedAcrossLanes(needed, prepared.map((p) => p.input), (a, c) => { const v = convertWithSources(a, c, currency, book); if (v) fxUsed.push(...v.usedRates); return v ? v.amount : null; }, currency, tariffOffer);
    const reasons: Reason[] = cmp.reasons.map((r: ComparedReason) => ({ code: r.code, component: r.component, text: r.text, params: r.params }));
    // a charge line whose quantity the RFQ does not state (owner, 2026-12-08): the option is INCOMPLETE (choosing it needs the acknowledgement; the quotation states the charge as not included),
    // raised only for a line the option's price is made of: its origin (first quote) or destination (last quote) charges when that component is ours and priced from the quote's own lines (not an origin
    // that is not needed, not a destination our tariff filled or the person said is covered), and lines a person typed under freight or other (they are added to the freight). Lines read from a
    // mail under freight or other are shown, not added, so they never make the option incomplete. Entering the missing figure on the RFQ prices the line on the next comparison.
    const lastLeg = parts.length - 1;
    // decision 84: what a pair charges where the lanes join is part of the freight
    const atJoin = (k: number, section?: string) => pair && needed.needs.includes('freight') && ((section === 'destination' && k < lastLeg) || (section === 'origin' && k > 0));
    const sectionPriced = (k: number, n: { section?: string; hand?: boolean; label?: string }): boolean => {
      const comp = cmp.components as Record<'origin' | 'freight' | 'destination', { state: string; from: string | null }>;
      if (atJoin(k, n.section)) return comp.freight.state === 'priced';
      if (pair && n.section === 'other' && !n.hand && TRANSFER_FEE.test(n.label ?? '') && needed.needs.includes('freight')) return comp.freight.state === 'priced';   // a transfer fee filed under "other" is counted at the join
      if (n.section === 'origin') return k === 0 && comp.origin.state === 'priced' && comp.origin.from === 'quote';
      if (n.section === 'destination') return k === lastLeg && comp.destination.state === 'priced' && comp.destination.from === 'quote';
      return !!n.hand && comp.freight.state === 'priced' && comp.freight.from === 'quote';
    };
    prepared.forEach((p, k) => {
      for (const n of p.x.qty_notes) {
        if (n.code !== 'charge_qty_missing' || !sectionPriced(k, { ...n, label: n.params?.label })) continue;
        const section = n.section ?? 'other';
        // the line's charge-type code (ref_charge_type), when the rules recognised its label: the quotation names the type, not the partner's label
        const type = (p.x.charges as Array<{ label: string; section: string; charge_type?: string }>).find((c) => c.label === n.params.label && c.section === section)?.charge_type;
        const params = { ...n.params, section, ...(type ? { charge_type: type } : {}), ...(pair ? { leg: String(k + 1) } : {}) } as Record<string, string>;
        reasons.push({ code: 'charge_qty_missing', component: section === 'origin' || section === 'destination' ? section : 'freight', text: reasonText('charge_qty_missing', params, 'en') ?? 'charge_qty_missing', params });
      }
    });
    // decision 84: a partner says its own charges at the join are NOT included and prices none: the option is incomplete (never cheaper), and the quotation says so
    if (pair && needed.needs.includes('freight')) {
      prepared.forEach((p, k) => {
        const side = k === 0 ? 'destination' : 'origin';
        if (k !== 0 && k !== lastLeg) return;
        const said = p.input.chargeNotes.some((n) => /not included/i.test(n) && n.toLowerCase().startsWith(side === 'destination' ? 'destination charges' : 'origin local charges'));
        if (!said || p.input.sections.some((x) => atJoin(k, x.section))) return;
        const at = destFacts(0).destNames.find((n) => n.trim()) ?? destFacts(0).ctx.lane.destLocode ?? 'the transfer point';
        reasons.push({ code: 'stop_charges_excluded', component: 'destination', text: `The partner says the charges at ${at}, where the two lanes join, are not included.`, params: { at, leg: String(k + 1) } });
      });
    }
    if (needed.askWhatToPrice) reasons.push({ code: 'ask_what_to_price', component: 'all', text: 'Under EXW the seller has nothing of transport to pay: ask the customer what they want priced.', params: {} });

    // stops short of the destination (what the coverage says; nothing inferred): each quote against the destination of the lane it prices
    parts.forEach((q, k) => {
      const d = destFacts(k);
      const short = stopsShort(q.coverage, destOf(d, pair && k === 0));
      if (short) reasons.push({ code: 'stops_short', component: 'destination', text: short.text, params: pair ? { ...short.params, leg: String(k + 1) } : short.params });
      else if (answeredShort.has(q.id) || answeredNo.has(q.id)) {
        // "one lane is enough" on the lane review, or (owner, round 4.0) a "No" to the coverage question: incomplete at once, with the place the person named
        const said = answeredShort.get(q.id) ?? answeredNo.get(q.id)!, where = d.destNames.find((n) => n.trim()) ?? d.ctx.lane.destLocode ?? 'the destination';
        const leg: Record<string, string> = pair ? { leg: String(k + 1) } : {};
        reasons.push(said.place
          ? { code: 'stops_short', component: 'destination', text: `The rate stops at ${said.place}, short of ${where}.`, params: { stops: said.place, dest: where, ...(said.from ? { by: 'coordinator' } : {}), ...leg } as Record<string, string> }
          : said.from ? { code: 'stops_short', component: 'destination', text: `A coordinator says the rate does not cover delivery to ${where}.`, params: { by: 'coordinator', dest: where, ...leg } }
            : { code: 'stops_short', component: 'destination', text: `A coordinator confirmed the rate does not reach ${where}.`, params: { said: said.evidence ?? 'confirmed by a coordinator', dest: where, ...leg } });
      }
    });

    // Round 5.0: a destination reason names WHERE when it is not the destination itself (the exclusion names exactly what is not priced): the charges at the place the rate stops; the delivery from the stop to the destination
    parts.forEach((q, k) => {
      const d = destFacts(k);
      const where = d.destNames.find((n) => n.trim()) ?? d.ctx.lane.destLocode ?? '';
      const legOk = (r: Reason) => !pair || r.params.leg === String(k + 1);
      const said = answeredShort.get(q.id) ?? answeredNo.get(q.id) ?? null;
      const cov = q.coverage;
      const stop = said?.place ?? (cov?.covers_to?.trim() && !isDestination(cov.covers_to, destOf(d, pair && k === 0)) ? cov.covers_to.trim() : null);
      for (const r of reasons) {
        if (r.component !== 'destination' || !legOk(r)) continue;
        if (r.code === 'stops_short') { r.params = { ...r.params, ...(stop && !r.params.stops ? { stops: stop } : {}), dest: r.params.dest ?? where }; continue; }
        if (k !== parts.length - 1) continue;   // the destination charges are the last quote's
        if (r.code === 'dest_charges_ask') { r.params = { ...r.params, dest: where, quote: q.id }; continue; }
        // the charges AT THE STOP, when the partner leaves them out (or its words differ) on a rate that stops short (named when the place is known); the destination's own charges keep the plain words
        if ((r.code === 'stop_charges_excluded' || r.code === 'dest_words_differ') && prepared[k]!.reach === 'stops_short') r.params = { ...r.params, ...(stop ? { at: stop } : { at_stop: '1' }) };   // a stop with no name keeps its own words
      }
    });

    // timing: validity = the earliest; transit of two lanes = the sum; lane 2 must start on or after lane 1 arrives
    const sched = scheduleOf(parts.map((q) => ({ etd: q.etd, transit_days: q.transit_days, valid_until: q.valid_until })));
    const arrival = sched.arrival;
    const why: Array<{ code: string; text: string; params: Record<string, string> }> = [];
    if (sched.validUntil && sched.validUntil < today) why.push({ code: 'expired', text: `The quote expired on ${sched.validUntil}.`, params: { date: sched.validUntil } });
    const etd = parts[0]!.etd;
    if (extra.ready_date && etd && etd < extra.ready_date) why.push({ code: 'leaves_early', text: `It leaves on ${etd}, before the cargo is ready on ${extra.ready_date}.`, params: { etd, ready: extra.ready_date } });
    if (!sched.connects.ok) why.push({ code: 'lanes_do_not_connect', text: `Lane 2 leaves on ${sched.connects.departs}, before lane 1 arrives on ${sched.connects.arrives}.`, params: { arrives: sched.connects.arrives, departs: sched.connects.departs } });
    if (extra.needed_by && arrival && arrival > extra.needed_by) why.push({ code: 'arrives_late', text: `It arrives about ${arrival}, after the ${extra.needed_by} the customer needs it by.`, params: { arrival, needed: extra.needed_by } });
    if (extra.transshipment_pref === 'direct_only') {
      for (const q of parts) {
        if (q.routing === 'via_hub') why.push({ code: 'via_hub_direct_only', text: `It goes ${q.via_port ? `via ${q.via_port}` : 'via a hub'}, and the customer asked for a direct service.`, params: { port: q.via_port ?? '' } });
        else if (q.routing == null) why.push({ code: 'routing_not_stated', text: 'The partner did not say whether it is direct, and the customer asked for a direct service.', params: {} });
      }
    }
    // an option read from an image and not yet confirmed by a person is not eligible: it cannot be chosen, and so is never the suggestion
    for (const q of parts) if (q.read_from_image && !q.image_confirmed_by) why.push({ code: 'image_unconfirmed', text: 'Read from an image: confirm the figures before this can be chosen', params: {} });

    const warnings: WarningItem[] = [];
    parts.forEach((q, k) => {
      const who = pair ? `${q.partner_name}: ` : '';
      const leg = pair ? { leg: String(k + 1) } : undefined;
      for (const w of q.warnings ?? []) warnings.push({ code: 'sender_warning', text: `${who}${String(w)}`, from: 'sender' });
      for (const n of prepared[k]!.x.charge_notes) warnings.push({ code: 'charge_note', text: `${who}${n}`, from: 'note' });
      // the W/M minimum of 1 cbm, when it applies, is said (a charge whose quantity the RFQ does not state is an incomplete reason above, not a warning)
      for (const n of prepared[k]!.x.qty_notes) { if (n.code !== 'lcl_minimum') continue; const params = { ...n.params, ...(leg ?? {}) } as Record<string, string>; warnings.push({ code: n.code, text: reasonText(n.code, params, 'en') ?? n.code, params, from: 'compare' }); }
      const j = jobFacts(k);
      const wm = j.job.volume_cbm == null || j.job.weight_kg == null ? null : Math.max(j.job.volume_cbm, j.job.weight_kg / 1000);   // W/M needs both figures
      // a rate-sheet quote: the step on which the W/M minimum took over carries the coded note (packages/rates/src/price.ts); said here as Spot's sentence
      for (const c of (q.charges ?? []) as Array<{ label?: string; section?: string; sheet?: { note?: string; note_params?: Record<string, unknown> } }>) {
        if (c.sheet?.note !== 'lcl_minimum') continue;
        const params = { ...(c.section === 'freight' ? { part: 'freight' } : { label: String(c.label ?? '') }), wm: String(c.sheet.note_params?.wm ?? ''), source: 'sheet', ...(leg ?? {}) };
        warnings.push({ code: 'lcl_minimum', text: reasonText('lcl_minimum', params, 'en') ?? 'lcl_minimum', params, from: 'compare' });
      }
      if (q.source !== 'sheet' && q.unit === 'per_cbm' && j.ctx.lane.mode === 'LCL' && q.total_amount != null && wm != null && wm < 1) { const params = { part: 'freight', wm: String(Math.round(wm * 100) / 100), ...(leg ?? {}) }; warnings.push({ code: 'lcl_minimum', text: reasonText('lcl_minimum', params, 'en') ?? 'lcl_minimum', params, from: 'compare' }); }
      if (q.coverage == null) warnings.push({ code: 'coverage_not_stated', text: COVERAGE_NOT_STATED_TEXT, from: 'compare', ...(leg ? { params: leg } : {}) });
      if (q.confidence === 'unsure') warnings.push({ code: 'low_certainty', text: 'The price was read with low certainty: check the partner’s mail.', from: 'compare', ...(leg ? { params: leg } : {}) });
    });
    // our own destination tariff filled the destination: a line of it charged at the W/M minimum of 1 cbm is said
    if ((cmp.components as { destination?: { from?: string | null } }).destination?.from === 'tariff') {
      for (const m of tariffOffer?.minimum ?? []) { const params = { label: m.label, wm: String(m.wm), source: 'tariff' }; warnings.push({ code: 'lcl_minimum', text: reasonText('lcl_minimum', params, 'en') ?? 'lcl_minimum', params, from: 'compare' }); }
    }
    // decision 84: both partners list the same kind of fee at the join: said, never removed (they may be two real fees)
    if (pair && needed.needs.includes('freight')) {
      const at = (k: number, section: string) => new Set(prepared[k]!.x.charges.filter((c) => c.section === section && !c.part && c.total != null).map((c) => String((c as { charge_type?: string }).charge_type ?? c.label).replace(/\s+/g, ' ').trim().toLowerCase()));
      const twice = [...at(0, 'destination')].filter((t) => at(parts.length - 1, 'origin').has(t));
      if (twice.length) { const params = { fee: twice.join(', '), at: destFacts(0).destNames.find((n) => n.trim()) ?? '' }; warnings.push({ code: 'join_fee_twice', text: reasonText('join_fee_twice', params, 'en') ?? 'join_fee_twice', params, from: 'compare' }); }
    }
    if (pair) warnings.push({ code: 'transfer_not_included', text: 'Transfer time between lanes is not included.', from: 'compare' });
    if (sched.transitMissing) warnings.push({ code: 'transit_not_stated', text: 'A transit time is missing for one lane, so no total transit time is shown.', from: 'compare' });

    // the rates the price rests on (a person can see which), and a warning, never a block, when any is older than the company's limit
    const fx = distinctRates(fxUsed);
    const stale = staleWarning(fx, maxAgeDays);
    if (stale) warnings.push(stale);

    const viaLeg = parts.find((q) => q.routing === 'via_hub');
    const routing: OptionRow['routing'] = parts.length === 1 ? parts[0]!.routing : viaLeg ? 'via_hub' : parts.every((q) => q.routing === 'direct') ? 'direct' : null;
    const lastQ = parts[parts.length - 1]!;
    // round 5.0: what our tariff adds for the destination's own charges, in the company currency (null: no line, a line that cannot be worked out, or no exchange rate). Shown beside a No and beside
    // "Not included: add our tariff", and the choice checks the cost moved by exactly this
    const destTariff = (): number | null => {
      if (!tariffOffer?.found || tariffOffer.unpriced.length || !needed.needs.includes('destination')) return null;
      let sum = 0;
      for (const t of tariffOffer.totals) { const v = convertWithSources(t.total, t.currency, currency, book); if (!v) return null; sum += v.amount; }
      return round2(sum);
    };
    const legs: OptionLeg[] | null = two ? parts.map((q, k) => ({ quote_id: q.id, partner: q.partner_name, lanes: through ? [1, 2] : [k + 1], price: cmp.legs[k]?.price ?? null, currency: q.currency.trim(), quote_total: q.total_amount == null ? null : Number(q.total_amount), transit_days: q.transit_days, etd: q.etd, valid_until: q.valid_until, routing: q.routing, via_port: q.via_port })) : null;
    const complete = reasons.length === 0;
    return {
      id: randomUUID(), runId, partnerQuoteIds: parts.map((q) => q.id), partnerNames: parts.map((q) => q.partner_name), currency, price: cmp.price, complete, incompleteReasons: reasons,
      eligible: why.length === 0, ineligibleReason: why.length ? why.map((w) => w.text).join(' ') : null, suggested: false, notSuggestedReason: null, rank: null,
      validUntil: sched.validUntil, transitDays: sched.transitDays, routing, viaPort: viaLeg?.via_port ?? (parts.length === 1 ? parts[0]!.via_port : null), coverage: lastQ.coverage, warnings, incoterm: needed.incoterm,
      components: { ...cmp.components, ...(legs ? { legs, through } : {}), dest_tariff: destTariff(), dest_words: prepared[prepared.length - 1]!.destWords, fx, schedule: { etd: sched.etd, arrival, transit_days: sched.transitDays }, why: { ineligible: why.map((w) => ({ code: w.code, params: w.params })), not_suggested: null } },
    };
  }

  // the mark "Lowest price" (decision 57; the internal name stays `suggested`): the cheapest complete eligible option without a warning from its own sender; ties go to the shorter transit. Only a tick.
  const live = rows.filter((r) => r.complete && r.eligible && r.price != null);
  const senderWarned = (r: OptionRow) => r.warnings.some((w) => w.from === 'sender');
  // a charge whose quantity the RFQ does not state makes the option incomplete (owner, 2026-12-08), so it is not among these at all (decision 57: the cheapest COMPLETE option)
  const unmarkable = (r: OptionRow) => senderWarned(r);
  const order = (a: OptionRow, b: OptionRow) => a.price! - b.price! || (a.transitDays ?? Infinity) - (b.transitDays ?? Infinity);
  live.sort(order);
  live.forEach((r, i) => { r.rank = i + 1; });
  const pick = live.find((r) => !unmarkable(r)) ?? null;
  if (pick) pick.suggested = true;
  for (const r of live) {
    if (r === pick) continue;
    let code: string, text: string, params: Record<string, string>;
    if (senderWarned(r)) { const w = r.warnings.find((x) => x.from === 'sender')!; code = 'sender_warning'; params = { warning: w.text }; text = `Its sender warns about it (“${w.text}”), so it is never marked Lowest price: read their mail first.`; }
    else if (pick && r.price! > pick.price!) { code = 'dearer'; params = { currency, amount: fmt(round2(r.price! - pick.price!)) }; text = `Dearer by ${currency} ${params.amount}.`; }
    else if (pick) { code = 'longer_transit'; params = {}; text = r.transitDays != null && pick.transitDays != null && r.transitDays === pick.transitDays ? 'The same price and transit time as the Lowest price option.' : 'The same price as the Lowest price option, with a longer or unstated transit time.'; if (text.startsWith('The same price and')) code = 'same_as_suggestion'; }
    else { code = 'no_suggestion'; params = {}; text = reasonText('no_suggestion', {}, 'en')!; }
    r.notSuggestedReason = text;
    r.components.why.not_suggested = { code, params };
  }

  // store: the earlier current rows become superseded; the chosen option follows the same quotes into the new run when it still stands
  const prevRow = (await tx.query(`SELECT o.partner_quote_ids, r.chosen_ack FROM rfq r JOIN quote_option o ON o.tenant_id = r.tenant_id AND o.id = r.chosen_option_id WHERE r.id = $1`, [rfqId])).rows[0];
  const prevChosen = prevRow?.partner_quote_ids as string[] | undefined;
  const prevAck = storedAck(prevRow?.chosen_ack ?? null);
  await tx.query(`UPDATE quote_option SET status = 'superseded' WHERE rfq_id = $1 AND status = 'current'`, [rfqId]);
  const builtAt = now;
  for (const r of rows) {
    await tx.query(
      `INSERT INTO quote_option (id, tenant_id, rfq_id, run_id, status, partner_quote_ids, partner_names, currency, price, components, complete, incomplete_reasons, eligible, ineligible_reason, suggested,
          not_suggested_reason, rank, valid_until, transit_days, routing, via_port, coverage, warnings, incoterm, built_at)
       VALUES ($1, app_current_tenant(), $2, $3, 'current', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
      [r.id, rfqId, runId, r.partnerQuoteIds, r.partnerNames, r.currency, r.price, JSON.stringify(r.components), r.complete, JSON.stringify(r.incompleteReasons), r.eligible, r.ineligibleReason, r.suggested,
        r.notSuggestedReason, r.rank, r.validUntil, r.transitDays, r.routing, r.viaPort, r.coverage ? JSON.stringify(r.coverage) : null, JSON.stringify(r.warnings), r.incoterm, builtAt]);
  }
  // the choice follows the same quotes into the new run when it still stands: a complete option as before; an incomplete one only when every component it leaves unpriced now is one the person acknowledged
  const stands = (r: OptionRow): boolean => {
    if (!r.eligible || r.price == null) return false;
    if (r.complete) return true;
    const u = unpricedItems(r.incompleteReasons);
    return u.blocking.length === 0 && prevAck != null && ackSatisfied(u.items, prevAck.components, prevAck.charges).ok;   // more or other unpriced charges than acknowledged: a new acknowledgement
  };
  const keep = prevChosen ? rows.find((r) => stands(r) && r.partnerQuoteIds.length === prevChosen.length && r.partnerQuoteIds.every((id, i) => id === prevChosen[i])) : undefined;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, chosen_ack = CASE WHEN $2::uuid IS NULL OR $3::boolean THEN NULL ELSE chosen_ack END WHERE id = $1`, [rfqId, keep?.id ?? null, keep?.complete ?? false]);
  return { runId, builtAt, options: rows, notes, needed, currency };
}
