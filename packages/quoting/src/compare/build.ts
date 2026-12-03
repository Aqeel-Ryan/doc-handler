import { randomUUID } from 'node:crypto';
import type { Tx } from '@spot/db';
import { listQuotes, loadRfqContext, type QuoteView } from '@spot/sourcing/service';
import { COVERAGE_NOT_STATED_TEXT, priceCharges, sectionTotals, type ChargeLine } from '@spot/sourcing/quote';
import { round2 } from '../margin/price.ts';
import { equipmentKeyOf, priceTariffLines } from '../tariff/price.ts';
import { tariffFor } from '../tariff/service.ts';
import { comparedPrice, neededComponents, type Compared, type TariffOffer, type ComparedReason, type Component, type CustomerRole, type Needed, type PartResult } from './components.ts';
import { ackSatisfied, unpricedItems } from './ack.ts';
import { stopsShort } from './coverage.ts';
import { companyRateBook } from '../fx/service.ts';
import { todayIn } from '../fx/dates.ts';
import { convertWithSources, distinctRates, staleWarning, type UsedRate } from '../fx/convert.ts';

export { todayIn };

/** At most this many options are compared; more partner quotes than this are left out and the caller is told (a note with code 'capped'). */
export const MAX_OPTIONS = 12;

export interface Reason { code: string; component: string; text: string; params: Record<string, string> }
export interface WarningItem { code: string; text: string; params?: Record<string, string>; /** 'sender' = the partner's own warning about the quote (blocks the suggestion); 'compare' = said by Spot; 'note' = the charge reader's note. */ from: 'sender' | 'compare' | 'note' }
export interface OptionRow {
  id: string; runId: string; partnerQuoteIds: string[]; partnerNames: string[]; currency: string; price: number | null;
  components: Record<Component, PartResult> & { fx: UsedRate[]; schedule: { etd: string | null; arrival: string | null; transit_days: number | null }; why: { ineligible: Array<{ code: string; params: Record<string, string> }>; not_suggested: { code: string; params: Record<string, string> } | null } };
  complete: boolean; incompleteReasons: Reason[]; eligible: boolean; ineligibleReason: string | null; suggested: boolean; notSuggestedReason: string | null; rank: number | null;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: QuoteView['coverage']; warnings: WarningItem[]; incoterm: string | null;
}
export interface BuildNote { code: 'capped' | 'no_quotes'; text: string; params?: Record<string, string> }
export interface BuildResult { runId: string; builtAt: Date; options: OptionRow[]; notes: BuildNote[]; needed: Needed; currency: string }

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the lane's destination is beyond: for CPT/CIP the L rule needs to know if the named place is beyond the arrival terminal. Sea and air only; a place we cannot judge is not beyond. */
function beyondTerminal(mode: string, functions: string | null, locode: string | null): boolean {
  if (!locode || !functions) return false;
  if (mode === 'FCL' || mode === 'LCL') return functions[0] !== '1';
  if (mode === 'AIR') return functions[3] !== '4';
  return false;
}

/**
 * Builds the options of an RFQ's one lane: one per received partner quote (the latest of each partner; superseded and rejected quotes do not count; a quote entered by hand does),
 * at most 12. Everything decided here is WRITTEN as rows of quote_option (reasons included) under a new run id; the earlier current rows become 'superseded'. No guard on the RFQ's
 * stage (see runComparison); no timeline entry. Run inside the company's transaction.
 */
export async function buildOptions(tx: Tx, rfqId: string, o: { now?: Date } = {}): Promise<BuildResult> {
  const now = o.now ?? new Date();
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  const extra = (await tx.query(`SELECT customer_role, to_char(ready_date, 'YYYY-MM-DD') AS ready_date, to_char(needed_by, 'YYYY-MM-DD') AS needed_by, transshipment_pref FROM rfq WHERE id = $1`, [rfqId])).rows[0]!;
  const set = (await tx.query(`SELECT trim(quote_currency) AS quote_currency, timezone FROM company_setting`)).rows[0]!;
  const currency: string = set.quote_currency;
  const { book, today, maxAgeDays } = await companyRateBook(tx, { now });
  const destFn = ctx.lane.destLocode ? ((await tx.query(`SELECT functions FROM ref_unlocode WHERE code = $1`, [ctx.lane.destLocode])).rows[0]?.functions as string | null | undefined) ?? null : null;
  const needed = neededComponents(ctx.incoterm, (extra.customer_role as CustomerRole | null) ?? null, { mode: ctx.lane.mode, beyondTerminal: beyondTerminal(ctx.lane.mode, destFn, ctx.lane.destLocode) });
  const eq = ctx.lane.equipment as Record<string, unknown>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const job = { volume_cbm: ctx.volumeCbm == null ? null : Number(ctx.volumeCbm), weight_kg: ctx.weightKg == null ? null : Number(ctx.weightKg), container_count: ctx.lane.mode === 'FCL' ? num(eq.count) : null, chargeable_kg: num(eq.chargeable_kg), trucks: num(eq.trucks), pallets: num(eq.pallets) };

  // our own destination tariff: looked up once for the lane's destination, mode and size, and priced for this RFQ's own cargo (used only where an option's destination is a gap nobody priced)
  let tariffOffer: TariffOffer | null = null;
  if (needed.needs.includes('destination')) {
    const lines = await tariffFor(tx, { locode: ctx.lane.destLocode, mode: ctx.lane.mode, equipmentKey: equipmentKeyOf(ctx.lane.mode, eq), on: today });
    if (lines.length) {
      const p = priceTariffLines(lines, { mode: ctx.lane.mode, equipment: eq, volumeCbm: job.volume_cbm, weightKg: job.weight_kg });
      tariffOffer = { found: true, totals: p.totals, unpriced: p.unpriced.map((u) => `${u.label} (${u.why})`) };
    }
  }

  // the quotes that count: the latest received/selected quote of each partner on this lane (a quote with no lane belongs to the one lane)
  const all = (await listQuotes(tx, rfqId)).filter((q) => (q.status === 'received' || q.status === 'selected') && (q.lane_id == null || q.lane_id === ctx.lane.id));
  const seen = new Set<string>();
  const latest = all.filter((q) => { const k = q.partner_id ?? `sheet:${q.sheet_id}:${q.id}`; return seen.has(k) ? false : (seen.add(k), true); });   // a rate-sheet quote has no partner: each stands alone   // listQuotes is newest first
  const used = latest.slice(0, MAX_OPTIONS);
  const notes: BuildNote[] = [];
  if (latest.length > used.length) notes.push({ code: 'capped', text: `Only ${MAX_OPTIONS} partner quotes are compared (the most recent ones); ${latest.length - used.length} older ${latest.length - used.length === 1 ? 'quote was' : 'quotes were'} left out.`, params: { max: String(MAX_OPTIONS), left: String(latest.length - used.length) } });
  if (!used.length) notes.push({ code: 'no_quotes', text: 'No partner has sent a price that can be compared yet.' });

  const destNames = [ctx.facts.dest_name, ctx.lane.destText ?? '', ctx.lane.destLocode ?? ''].filter(Boolean);
  const runId = randomUUID();
  const rows: OptionRow[] = used.map((q) => option(q));

  function option(q: QuoteView): OptionRow {
    const x = priceCharges({ charges: (q.charges ?? []) as ChargeLine[], warnings: [], charge_notes: q.charge_notes ?? [] }, job);
    const sections = sectionTotals(x.charges).filter((s): s is typeof s & { section: 'origin' | 'destination' } => s.section === 'origin' || s.section === 'destination');
    const total = q.total_amount == null ? null : Number(q.total_amount);
    // the lines a PERSON typed under freight or other are part of the freight; the ones read from a mail keep their old meaning (shown, not added)
    const freightExtras = sectionTotals(x.charges.filter((c) => (c as { hand?: boolean }).hand && (c.section === 'freight' || c.section === 'other'))).map((t) => ({ currency: t.currency, total: t.total }));
    const fxUsed: UsedRate[] = [];
    const cmp: Compared = comparedPrice(needed, { freight: { amount: total, currency: q.currency.trim() }, sections, chargeNotes: x.charge_notes, covers: q.covers ?? null, freightExtras }, (a, c) => { const v = convertWithSources(a, c, currency, book); if (v) fxUsed.push(...v.usedRates); return v ? v.amount : null; }, currency, tariffOffer);
    const reasons: Reason[] = cmp.reasons.map((r: ComparedReason) => ({ code: r.code, component: r.component, text: r.text, params: r.params }));
    if (needed.askWhatToPrice) reasons.push({ code: 'ask_what_to_price', component: 'all', text: 'Under EXW the seller has nothing of transport to pay: ask the customer what they want priced.', params: {} });

    // stops short of the destination (what the coverage says; nothing inferred)
    const short = stopsShort(q.coverage, { locode: ctx.lane.destLocode, names: destNames, mode: ctx.lane.mode, functions: destFn });
    if (short) reasons.push({ code: 'stops_short', component: 'destination', text: short.text, params: short.params });

    // eligibility
    const why: Array<{ code: string; text: string; params: Record<string, string> }> = [];
    const arrival = q.etd && q.transit_days ? addDays(q.etd, q.transit_days) : null;
    if (q.valid_until && q.valid_until < today) why.push({ code: 'expired', text: `The quote expired on ${q.valid_until}.`, params: { date: q.valid_until } });
    if (extra.ready_date && q.etd && q.etd < extra.ready_date) why.push({ code: 'leaves_early', text: `It leaves on ${q.etd}, before the cargo is ready on ${extra.ready_date}.`, params: { etd: q.etd, ready: extra.ready_date } });
    if (extra.needed_by && arrival && arrival > extra.needed_by) why.push({ code: 'arrives_late', text: `It arrives about ${arrival}, after the ${extra.needed_by} the customer needs it by.`, params: { arrival, needed: extra.needed_by } });
    if (extra.transshipment_pref === 'direct_only') {
      if (q.routing === 'via_hub') why.push({ code: 'via_hub_direct_only', text: `It goes ${q.via_port ? `via ${q.via_port}` : 'via a hub'}, and the customer asked for a direct service.`, params: { port: q.via_port ?? '' } });
      else if (q.routing == null) why.push({ code: 'routing_not_stated', text: 'The partner did not say whether it is direct, and the customer asked for a direct service.', params: {} });
    }
    // (an option read from an image and not yet confirmed by a person is not eligible: the confirmation column arrives in Round 8, so nothing is skipped here yet)

    const warnings: WarningItem[] = [];
    for (const w of q.warnings ?? []) warnings.push({ code: 'sender_warning', text: String(w), from: 'sender' });
    for (const n of x.charge_notes) warnings.push({ code: 'charge_note', text: n, from: 'note' });
    if (q.coverage == null) warnings.push({ code: 'coverage_not_stated', text: COVERAGE_NOT_STATED_TEXT, from: 'compare' });
    if (q.confidence === 'unsure') warnings.push({ code: 'low_certainty', text: 'The price was read with low certainty: check the partner’s mail.', from: 'compare' });

    // the rates the price rests on (a person can see which), and a warning, never a block, when any is older than the company's limit
    const fx = distinctRates(fxUsed);
    const stale = staleWarning(fx, maxAgeDays);
    if (stale) warnings.push(stale);

    const complete = reasons.length === 0;
    return {
      id: randomUUID(), runId, partnerQuoteIds: [q.id], partnerNames: [q.partner_name], currency, price: cmp.price, complete, incompleteReasons: reasons,
      eligible: why.length === 0, ineligibleReason: why.length ? why.map((w) => w.text).join(' ') : null, suggested: false, notSuggestedReason: null, rank: null,
      validUntil: q.valid_until, transitDays: q.transit_days, routing: q.routing, viaPort: q.via_port, coverage: q.coverage, warnings, incoterm: needed.incoterm,
      components: { ...cmp.components, fx, schedule: { etd: q.etd, arrival, transit_days: q.transit_days }, why: { ineligible: why.map((w) => ({ code: w.code, params: w.params })), not_suggested: null } },
    };
  }

  // the suggestion: the cheapest complete eligible option without a warning from its own sender; ties go to the shorter transit. Only a tick.
  const live = rows.filter((r) => r.complete && r.eligible && r.price != null);
  const senderWarned = (r: OptionRow) => r.warnings.some((w) => w.from === 'sender');
  const order = (a: OptionRow, b: OptionRow) => a.price! - b.price! || (a.transitDays ?? Infinity) - (b.transitDays ?? Infinity);
  live.sort(order);
  live.forEach((r, i) => { r.rank = i + 1; });
  const pick = live.find((r) => !senderWarned(r)) ?? null;
  if (pick) pick.suggested = true;
  for (const r of live) {
    if (r === pick) continue;
    let code: string, text: string, params: Record<string, string>;
    if (senderWarned(r)) { const w = r.warnings.find((x) => x.from === 'sender')!; code = 'sender_warning'; params = { warning: w.text }; text = `Its sender warns about it (“${w.text}”), so it is never the suggestion: read their mail first.`; }
    else if (pick && r.price! > pick.price!) { code = 'dearer'; params = { currency, amount: fmt(round2(r.price! - pick.price!)) }; text = `Dearer by ${currency} ${params.amount}.`; }
    else if (pick) { code = 'longer_transit'; params = {}; text = r.transitDays != null && pick.transitDays != null && r.transitDays === pick.transitDays ? 'The same price and transit time as the suggestion.' : 'The same price as the suggestion, with a longer or unstated transit time.'; if (text.startsWith('The same price and')) code = 'same_as_suggestion'; }
    else { code = 'no_suggestion'; params = {}; text = 'Nothing is suggested: every option that fits carries a warning from its own sender.'; }
    r.notSuggestedReason = text;
    r.components.why.not_suggested = { code, params };
  }

  // store: the earlier current rows become superseded; the chosen option follows the same quotes into the new run when it still stands
  const prevRow = (await tx.query(`SELECT o.partner_quote_ids, r.chosen_ack FROM rfq r JOIN quote_option o ON o.tenant_id = r.tenant_id AND o.id = r.chosen_option_id WHERE r.id = $1`, [rfqId])).rows[0];
  const prevChosen = prevRow?.partner_quote_ids as string[] | undefined;
  const prevAck = (prevRow?.chosen_ack ?? null) as { components?: string[] } | null;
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
    return u.blocking.length === 0 && prevAck != null && ackSatisfied(u.items, prevAck.components ?? []).ok;
  };
  const keep = prevChosen ? rows.find((r) => stands(r) && r.partnerQuoteIds.length === prevChosen.length && r.partnerQuoteIds.every((id, i) => id === prevChosen[i])) : undefined;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, chosen_ack = CASE WHEN $2::uuid IS NULL OR $3::boolean THEN NULL ELSE chosen_ack END WHERE id = $1`, [rfqId, keep?.id ?? null, keep?.complete ?? false]);
  return { runId, builtAt, options: rows, notes, needed, currency };
}
