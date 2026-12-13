import type { Tx } from '@spot/db';
import { addTimeline, audit, quotationStands, recordReview, revisionOpen, plainPlaceName } from '@spot/kernel';
import { listQuotes } from '@spot/sourcing/service';
import { buildOptions, MAX_OPTIONS, type BuildNote, type OptionLeg, type OptionRow, type Reason, type WarningItem } from '../compare/build.ts';
import { ackSatisfied, destChargesAnswerOf, unpricedItems, type UnpricedItem } from '../compare/ack.ts';
import type { DestChargesAnswer } from '../compare/stop-short-answers.ts';
import { planOptions } from '../compare/lanes.ts';
import { neededComponents, type CustomerRole, type Needed } from '../compare/components.ts';
import { QuotingError } from '../errors.ts';
import { localizeReason, reasonText, type ReasonLang } from '../reasons.ts';
import { coverageQuestion, raiseStopShortReviews, settleCoverage, type CoverageAnswer, type CoverageAsk, type CoverageAuto, type CoverageConfirmed } from '../compare/choose-coverage.ts';

const STAGES = ['sourcing', 'compare', 'quote'];

/** A quotation that went out STANDS (kernel quotationStands): the prices and the choice are closed. While a REVISION is open (decision 53: the customer's change was applied after the quotation was sent) they are not: the sent version keeps standing for the customer until the new version is sent. */
const sentQuotation = quotationStands;

/**
 * Compares the prices: builds the options (see buildOptions), sets the RFQ to the compare stage and writes the timeline. Refused unless the RFQ is open and at sourcing, compare or
 * quote, and while a quotation that was SENT stands and no revision is open (the options it was built on must not change; decision 53). Whether the person may see or edit the RFQ is the API's job.
 */
export async function runComparison(tx: Tx, actor: string, rfqId: string, o: { now?: Date } = {}): Promise<{ runId: string; options: number; suggested: string | null; notes: BuildNote[] }> {
  const r = (await tx.query(`SELECT stage, status FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'open') throw new QuotingError('conflict', 'This RFQ is not open, so its prices are not compared.');
  if (!STAGES.includes(r.stage)) throw new QuotingError('conflict', 'Ask the partners for prices first: there is nothing to compare yet.');
  if (await sentQuotation(tx, rfqId)) throw new QuotingError('conflict', 'A quotation was already sent for this RFQ, so the prices cannot be compared again.');
  const res = await buildOptions(tx, rfqId, o);
  const reviews = await raiseStopShortReviews(tx, rfqId, res.options);   // a stated stop-short raises the second-lane review by itself, once
  await tx.query(`UPDATE rfq SET stage = 'compare', compared_at = $2, updated_at = now() WHERE id = $1`, [rfqId, res.builtAt]);
  const suggested = res.options.find((x) => x.suggested)?.id ?? null;
  const data = { run_id: res.runId, options: res.options.length, complete: res.options.filter((x) => x.complete).length, eligible: res.options.filter((x) => x.complete && x.eligible).length, suggested, capped: res.notes.some((n) => n.code === 'capped'), reviews_opened: reviews };
  await addTimeline(tx, { rfqId, actor, kind: 'compare.built', data });
  await audit(tx, { actor, action: 'compare.built', entity: 'rfq', entityId: rfqId, data });
  return { runId: res.runId, options: res.options.length, suggested, notes: res.notes };
}

export interface ChooseResult {
  optionId: string; partnerQuoteIds: string[]; partnerNames: string[];
  /** The cost the quotation starts from: the option's price in the company's currency. Never null for a chosen option. */
  price: number; currency: string; incoterm: string | null; mode: string; validUntil: string | null; transitDays: number | null;
  previousOptionId: string | null; changed: boolean;
  /** The components the person acknowledged as not priced (empty when the option is complete); 'charges' = the charge lines whose quantity the RFQ does not state. */
  acknowledged: Array<'origin' | 'destination' | 'charges'>;
  /** The answer to the coverage question when it was asked by this choice (null when it was not needed or was answered before). */
  coverage: CoverageConfirmed | null;
}

/**
 * Chooses an option for the quotation. Only an ELIGIBLE option of the CURRENT comparison, with a price. A COMPLETE one is chosen as it is. An INCOMPLETE one is chosen only when the person
 * acknowledges every component it does not price (`acknowledgedReasons`: component names such as "destination", or the stored reason codes): the refusal (422) lists what is missing from the
 * acknowledgement. An ineligible option, or one whose FREIGHT is unpriced, can never be chosen. The acknowledgement is stored on the RFQ (chosen_ack) and written to the timeline with who made it.
 * Choosing again is allowed until a quotation has been SENT.
 */
export async function chooseOption(tx: Tx, actor: string, rfqId: string, optionId: string, acknowledgedReasons: string[] = [], o2: { now?: Date; coverage?: CoverageAnswer | CoverageAnswer[] } = {}): Promise<ChooseResult> {
  const r = (await tx.query(`SELECT r.stage, r.status, r.chosen_option_id, l.mode FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id) WHERE r.id = $1 FOR UPDATE OF r`, [rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'open') throw new QuotingError('conflict', 'This RFQ is not open, so an option cannot be chosen.');
  if (await sentQuotation(tx, rfqId)) throw new QuotingError('conflict', 'A quotation was already sent for this RFQ, so another option cannot be chosen. Replace the quotation instead.');
  const o = (await tx.query(`SELECT * FROM quote_option WHERE id = $1 AND rfq_id = $2`, [optionId, rfqId])).rows[0];
  if (!o) throw new QuotingError('not_found', 'That option could not be found.');
  if (o.status !== 'current') throw new QuotingError('conflict', 'The prices were compared again since: choose from the new comparison.');
  if (!o.eligible) throw new QuotingError('refused', `This option cannot be chosen: it is not eligible. ${o.ineligible_reason ?? ''}`.trim());
  if (o.price == null) throw new QuotingError('refused', 'This option cannot be chosen: it has no price.');
  const reasons = o.incomplete_reasons as Reason[];
  // round 5.0: the destination-charges answer is one of two; both at once is no answer (refused, nothing chosen)
  const acks = acknowledgedReasons.map((x) => String(x).trim().toLowerCase());
  if (acks.includes('destination:included') && acks.includes('destination:not_included')) throw new QuotingError('invalid', 'Say either that the destination charges are included in the partner’s price or that they are not, not both.', { question: 'dest_charges' });
  let items: UnpricedItem[] = [];
  if (!o.complete) {
    const u = unpricedItems(reasons);
    if (u.blocking.length) throw new QuotingError('refused', `This option cannot be chosen, even if you acknowledge what is not priced: ${u.blocking.map((x) => x.text).join(' ')}`.trim(), { blocking: u.blocking.map((x) => ({ code: x.code, component: x.component })) });
    items = u.items;
    const need = ackSatisfied(items, acknowledgedReasons);
    const unasked = need.missing.find((i) => i.ask);
    if (unasked) throw new QuotingError('refused', `${unasked.text}: say whether they are included in the partner’s price or not before choosing it.`,
      { unpriced: items.map((i) => ({ component: i.component, codes: i.codes, text: i.text, ...(i.charges ? { charges: i.charges } : {}), ...(i.ask ? { ask: i.ask } : {}) })), missing: need.missing.map((i) => i.component), question: 'dest_charges' });
    if (!need.ok) {
      throw new QuotingError('refused', `This option is incomplete. To choose it, acknowledge that ${need.missing.map((i) => i.text.charAt(0).toLowerCase() + i.text.slice(1)).join('; ')}. It will be stated as not included in the quotation.`,
        { unpriced: items.map((i) => ({ component: i.component, codes: i.codes, text: i.text, ...(i.charges ? { charges: i.charges } : {}), ...(i.ask ? { ask: i.ask } : {}) })), missing: need.missing.map((i) => i.component) });
    }
  }
  const now = o2.now ?? new Date();
  const previous: string | null = r.chosen_option_id ?? null;
  // the owner's safeguard: when the quote does not say where its rate stops, ask once whether it covers delivery to the destination (a No opens the second-lane review; it does not block the choice)
  const covs = await settleCoverage(tx, actor, rfqId, { id: optionId, partnerQuoteIds: o.partner_quote_ids as string[] }, o2.coverage, now);
  // Owner, round 4.0: a "No" makes the option INCOMPLETE AT ONCE (a stops_short reason), adds the exclusion to the quotation (the acknowledgement below) and the comparison is MARKED AGAIN
  // (Lowest price moves to the cheapest complete option). The No itself is the acknowledgement that delivery is not covered (and of the charges at the stop the partner leaves out): no extra click.
  // The price does not move (round 5.0: DESTINATION-CHARGES.md keeps our tariff and the partner's prices through a No; checked below).
  // Round 5.0 (DESTINATION-CHARGES.md rows R, Q): the partner says nothing of the destination charges, and the person SAID which (checked above: no answer, no choice). Stored and audited beside the coverage
  // answers, never carried to another quote (it bears on the price); the comparison is built again with it, so the option is priced as the person said.
  const asked = items.find((i) => i.ask);
  const destAnswer = asked ? destChargesAnswerOf(acknowledgedReasons) : null;
  if (asked && destAnswer) {
    const rec: DestChargesAnswer = { field: 'dest_charges', option_id: optionId, quote_ids: [asked.ask!.quote], answer: destAnswer, by: actor, at: now.toISOString(), destination: asked.ask!.dest, basis: 'person', tariff: asked.ask!.tariff, currency: asked.ask!.currency };
    await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify([rec])]);
    const cd = { option_id: optionId, quote_ids: rec.quote_ids, answer: destAnswer, destination: rec.destination, tariff: rec.tariff ?? null, currency: rec.currency ?? null, by: actor };
    await addTimeline(tx, { rfqId, actor, kind: 'compare.dest_charges_confirmed', data: cd });
    await audit(tx, { actor, action: 'compare.dest_charges_confirmed', entity: 'rfq', entityId: rfqId, data: cd });
  }
  const said = covs.filter((c) => c.answer === 'no').flatMap((c) => c.quote_ids);
  const shortAlready = (id: string) => reasons.some((x) => x.code === 'stops_short' && (o.partner_quote_ids.length === 1 || o.partner_quote_ids[Number(x.params?.leg ?? 1) - 1] === id));
  let chosenId = optionId, complete = !!o.complete;
  // what the timeline, the audit and the answer say was chosen: the option as chosen, or (after a No rebuilt the options) the REBUILT option (round 4.0 W3 review, N3)
  let chosen = { partnerQuoteIds: o.partner_quote_ids as string[], partnerNames: o.partner_names as string[], price: Number(o.price), currency: String(o.currency).trim(), incoterm: o.incoterm as string | null,
    validUntil: o.valid_until ? new Date(o.valid_until).toISOString().slice(0, 10) : null, transitDays: o.transit_days as number | null };
  if (said.some((id) => !shortAlready(id)) || destAnswer) {
    const built = await buildOptions(tx, rfqId, { now });
    const same = (ids: string[]) => ids.length === o.partner_quote_ids.length && ids.every((id: string, i: number) => id === o.partner_quote_ids[i]);
    const again = built.options.find((x) => same(x.partnerQuoteIds));
    if (!again || !again.eligible || again.price == null) throw new QuotingError('conflict', 'The prices were compared again since: choose from the new comparison.');
    // the markup preview the person confirmed was worked out on the price they saw: the quotation is never made on another one. The table keeps the price through a No (DESTINATION-CHARGES.md:
    // our tariff stays for the destination's own charges, the partner's lines and words stay), so this never fires; if it ever did, nothing is saved and the person sees the new price first.
    // the one move the person saw and chose: "Not included: add our tariff (<amount>)" adds that amount (the screen's markup preview adds it too)
    // and a No on a rate whose charges the partner priced or said (P2, I2, C2): our tariff for the destination's own charges, shown beside the No
    const T = Number((o.components as { dest_tariff?: number | null } | null)?.dest_tariff ?? 0) || 0;
    const lastId = (o.partner_quote_ids as string[])[(o.partner_quote_ids as string[]).length - 1]!;
    const shortNow = said.includes(lastId) && !shortAlready(lastId);
    const destFrom = (o.components as { destination?: { from?: string | null } } | null)?.destination?.from ?? null;
    const partnerHad = destFrom === 'quote' || destFrom === 'covered' || destFrom === 'included' || reasons.some((x) => x.code === 'dest_words_differ');
    const adds = destAnswer === 'not_included' || (shortNow && (partnerHad || destAnswer === 'included'));
    const expected = Math.round((Number(o.price) + (adds ? T : 0)) * 100) / 100;
    if (Number(again.price) !== expected) throw new QuotingError('conflict', `The price changed when your answer was applied (${String(o.currency).trim()} ${expected.toFixed(2)} to ${Number(again.price).toFixed(2)}): nothing was saved. Compare again and check the margin.`, { answer: 'option', price_before: String(expected), price_after: String(Number(again.price)) });
    const u = unpricedItems(again.incompleteReasons);
    if (u.blocking.length) throw new QuotingError('refused', `This option cannot be chosen, even if you acknowledge what is not priced: ${u.blocking.map((x) => x.text).join(' ')}`.trim(), { blocking: u.blocking.map((x) => ({ code: x.code, component: x.component })) });
    const need = ackSatisfied(u.items, [...acknowledgedReasons, ...(items.length ? items.map((i) => i.component) : []), 'stops_short', 'stop_charges_excluded', ...(destAnswer ? [`destination:${destAnswer}`] : []), ...(again.components.destination.state === 'missing' || shortNow ? ['destination'] : [])]);   // the No is the acknowledgement of every line it adds (shown beside it)
    if (!need.ok) throw new QuotingError('refused', `This option is incomplete. To choose it, acknowledge that ${need.missing.map((i) => i.text.charAt(0).toLowerCase() + i.text.slice(1)).join('; ')}. It will be stated as not included in the quotation.`,
      { unpriced: u.items.map((i) => ({ component: i.component, codes: i.codes, text: i.text, ...(i.charges ? { charges: i.charges } : {}) })), missing: need.missing.map((i) => i.component) });
    items = u.items; chosenId = again.id; complete = again.complete;
    chosen = { partnerQuoteIds: again.partnerQuoteIds, partnerNames: again.partnerNames, price: Number(again.price), currency: String(again.currency).trim(), incoterm: again.incoterm, validUntil: again.validUntil ? String(again.validUntil).slice(0, 10) : null, transitDays: again.transitDays };
    const suggestedNow = built.options.find((x) => x.suggested)?.id ?? null;
    const data = { run_id: built.runId, options: built.options.length, complete: built.options.filter((x) => x.complete).length, eligible: built.options.filter((x) => x.complete && x.eligible).length, suggested: suggestedNow, capped: built.notes.some((n) => n.code === 'capped'), reviews_opened: 0, reason: destAnswer && !said.length ? 'dest_charges' : 'coverage_no' };
    await addTimeline(tx, { rfqId, actor, kind: 'compare.built', data });
    await audit(tx, { actor, action: 'compare.built', entity: 'rfq', entityId: rfqId, data });
  }
  const ack = items.length ? { by: actor, at: now.toISOString(), option_id: chosenId, components: items.map((i) => i.component), reasons: items.flatMap((i) => i.codes.map((c) => `${c}:${i.component}`)), ...(items.some((i) => i.charges) ? { charges: items.flatMap((i) => i.charges ?? []) } : {}), ...(chosenId !== optionId ? { from_coverage_no: true } : {}) } : null;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, chosen_ack = $3, stage = CASE WHEN stage = 'compare' THEN 'quote' ELSE stage END, updated_at = now() WHERE id = $1`, [rfqId, chosenId, ack ? JSON.stringify(ack) : null]);
  const data = { option_id: chosenId, partners: chosen.partnerNames, price: chosen.price, currency: chosen.currency, previous, complete };
  await addTimeline(tx, { rfqId, actor, kind: 'compare.chosen', data });
  const cov = covs[0] ?? null;
  for (const c of covs) {
    const cd = { option_id: chosenId, quote_ids: c.quote_ids, answer: c.answer, preAnswer: c.preAnswer, read: c.read ?? null, destination: c.destination, place: c.place, place_locode: c.place_locode, by: actor, ...(c.flags?.length ? { flags: c.flags } : {}), ...(c.basis && c.basis !== 'person' ? { basis: c.basis } : {}) };
    await addTimeline(tx, { rfqId, actor, kind: 'compare.coverage_confirmed', data: cd });
    await audit(tx, { actor, action: 'compare.coverage_confirmed', entity: 'rfq', entityId: rfqId, data: cd });
  }
  if (ack) await addTimeline(tx, { rfqId, actor, kind: 'compare.acknowledged', data: { option_id: chosenId, components: ack.components, reasons: ack.reasons, by: actor } });
  await audit(tx, { actor, action: 'compare.chosen', entity: 'rfq', entityId: rfqId, data: ack ? { ...data, acknowledged: ack.components } : data });
  // review log R13 (one row per coverage answer), R16 (option choice: price-bearing, logged only), R26 (the acknowledgement of what is not priced)
  for (const c of covs) {
    if (c.basis && c.basis !== 'person') continue;   // carried and matched answers wrote their own rows (basis, pointer to the source) in settleCoverage
    const partnerId = c.quote_ids[0] ? ((await tx.query(`SELECT partner_id FROM partner_quote WHERE id = $1`, [c.quote_ids[0]])).rows[0]?.partner_id as string | null | undefined) ?? null : null;
    await recordReview(tx, { kind: 'coverage', actor, field: 'covers_destination', rfqId, ctx: partnerId ? { type: 'partner', id: partnerId } : null, systemAnswer: c.preAnswer ?? null, personAnswer: c.answer });
  }
  const suggested = ((await tx.query(`SELECT id FROM quote_option WHERE rfq_id = $1 AND status = 'current' AND suggested LIMIT 1`, [rfqId])).rows[0]?.id as string | undefined) ?? null;
  await recordReview(tx, { kind: 'option_choice', actor, rfqId, systemAnswer: suggested, personAnswer: chosenId });
  if (ack) await recordReview(tx, { kind: 'incomplete_ack', actor, rfqId, systemAnswer: null, personAnswer: ack.components });
  return { optionId: chosenId, partnerQuoteIds: chosen.partnerQuoteIds, partnerNames: chosen.partnerNames, price: chosen.price, currency: chosen.currency, incoterm: chosen.incoterm, mode: r.mode, validUntil: chosen.validUntil, transitDays: chosen.transitDays, previousOptionId: previous, changed: previous !== chosenId, acknowledged: items.map((i) => i.component), coverage: cov };
}

/** Where a quote came from when it came from the company's own rate sheet (never a partner). */
export interface SheetSource { name: string; version: number; lineNo: number }
export interface OptionView {
  /** The rate-sheet lines this option rests on (empty for a partner's quote). Internal: the quotation never says it. */
  sheets: SheetSource[];
  /** Decision 64: the partner prices of this option whose currency was ASSUMED from a bare '$' or dirham (the currency and the word), shown beside the price as "read from $". */
  currencyAssumed: Array<{ currency: string; from: string }>;
  id: string; partnerQuoteIds: string[]; partners: string[]; price: number | null; currency: string; components: OptionRow['components'];
  complete: boolean; incompleteReasons: Reason[]; eligible: boolean; ineligibleReason: string | null; ineligible: Array<{ code: string; params: Record<string, string>; text: string }>;
  suggested: boolean; notSuggestedReason: string | null; notSuggested: { code: string; params: Record<string, string>; text: string } | null; rank: number | null;
  /**
   * Owner, round 4.0: a PERSON confirmed that every quote of this option covers delivery to its destination: a person's own Yes, or a person's earlier Yes carried to the same words on this RFQ.
   * A matched answer (two independent mails agree) is not a person's confirmation; a reading is not either.
   */
  coverageConfirmed: boolean;
  /** The mark on the Lowest price option (decision 57), in the reader's language: "Lowest price", or "Lowest price, coverage not confirmed" when coverageConfirmed is false. Null when the option is not marked. */
  mark: { code: 'lowest_price' | 'lowest_price_unconfirmed'; text: string } | null;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: unknown; warnings: WarningItem[]; incoterm: string | null; chosen: boolean;
  /** Two-lane RFQs: each quote of the option in lane order (partner, the lanes it prices, its own price in the company currency, transit, validity, routing); empty on a one-lane RFQ. */
  legs: OptionLeg[];
  /** Two-lane RFQs: ONE quote prices both lanes (a THROUGH rate). */
  through: boolean;
  /** What an incomplete option does not price (origin and destination charges), as the person must acknowledge it to choose it; empty for a complete option. */
  unpriced: UnpricedItem[];
  /** Eligible, priced, and nothing that can never be acknowledged: it can be chosen (after the acknowledgement when it is incomplete). */
  choosable: boolean;
  /** Choosing this option asks once, for every quote of it, whether the rate covers delivery to the destination (needed = not answered yet for these quotes). */
  coverageQuestion: { needed: boolean; destination: string; /** Quotes that needed no person: answered by an earlier answer of this RFQ (carried) or matched by two independent mails; shown with an Undo. */ auto: CoverageAuto[]; /** One question for EVERY quote of the option not yet answered (lane order), each about the destination of the lane that quote prices, with the coverage as read, the partner's sentence and the pre-answer. */ questions: Array<Omit<CoverageAsk, 'mode'>> };
}
/** A second-lane review row of the RFQ (built in Round 7; here it is only shown). */
export interface OpenReview { id: string; kind: 'price_stops_short' | 'customer_named_second_leg'; evidence: string | null; place: string | null; placeName: string | null; partnerQuoteId: string | null; state: 'open' | 'answered'; createdAt: Date }
export interface ComparisonView {
  rfqId: string; runId: string | null; builtAt: Date | null; currency: string; incoterm: string | null; customerRole: CustomerRole | null; mode: string;
  /** The RFQ's lanes in order (one or two): what a leg of an option is about. */
  lanes: Array<{ seq: number; mode: string; origin: string | null; destination: string | null }>;
  needed: Pick<Needed, 'needs' | 'pay' | 'conditional' | 'stated' | 'assumption' | 'warning' | 'rule' | 'askWhatToPrice'>;
  options: OptionView[]; notes: BuildNote[]; chosenOptionId: string | null;
  /** Who acknowledged what was not priced when the chosen option is incomplete (null when it is complete or nothing is chosen). */
  acknowledgement: { by: string; at: string; components: Array<'origin' | 'destination' | 'charges'> } | null;
  /** Partner quotes that arrived (or changed) after this comparison was built: compare again to include them. */
  newerQuotes: number; quotationSent: boolean;
  /** Decision 53: a revision is open: the customer changed the request after quotation version `standingVersion` was sent; the choice made now becomes the next version. Null when no revision is open. */
  revision: { standingVersion: number } | null;
  /** The RFQ's open second-lane reviews (kind, the evidence in the partner's or the coordinator's words, the place where the rate stops). */
  openReviews: OpenReview[];
}

/** The stored comparison of an RFQ (the current run): every option with the reasons that were written when it was built. Nothing is recomputed. Every reason's `text` is written here, in `lang`, from its code and params; the stored sentence is the fallback for a code that is not known (old rows). */
export async function getComparison(tx: Tx, rfqId: string, o: { lang?: ReasonLang } = {}): Promise<ComparisonView> {
  const lang: ReasonLang = o.lang === 'ar' ? 'ar' : 'en';
  const r = (await tx.query(
    `SELECT r.id, r.incoterm, r.customer_role, r.chosen_option_id, r.chosen_ack, l.mode, l.origin_locode, l.dest_locode, trim(s.quote_currency) AS currency FROM rfq r
       JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id) JOIN company_setting s ON s.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  const rows = (await tx.query(`SELECT *, to_char(valid_until, 'YYYY-MM-DD') AS valid_until_s FROM quote_option WHERE rfq_id = $1 AND status = 'current' ORDER BY (rank IS NULL), rank, price NULLS LAST, built_at, id`, [rfqId])).rows;
  const needed = neededComponents(r.incoterm, r.customer_role, { mode: r.mode });
  const builtAt: Date | null = rows[0]?.built_at ?? null;
  const notes: BuildNote[] = [];
  let newer = 0;
  const laneRows = (await tx.query(
    `SELECT l.id, l.seq, l.mode, coalesce(o.name, l.origin_text, l.origin_locode) AS origin, coalesce(d.name, l.dest_text, l.dest_locode) AS destination FROM rfq_lane l
       LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = $1 ORDER BY l.seq`, [rfqId])).rows;
  const two = laneRows.length > 1;
  if (rows.length || two) {
    const quotes = (await listQuotes(tx, rfqId)).filter((q) => q.status === 'received' || q.status === 'selected');
    const meta = new Map((await tx.query(`SELECT id, lane_ids, needs_lane FROM partner_quote WHERE rfq_id = $1`, [rfqId])).rows.map((x) => [x.id as string, x] as const));
    const plan = planOptions(quotes.map((q) => ({ ...q, lane_ids: (meta.get(q.id)?.lane_ids as string[] | null | undefined) ?? null, needs_lane: !!meta.get(q.id)?.needs_lane })), laneRows.map((x) => x.id as string).slice(0, 2));
    const waiting = new Set(plan.waiting.map((q) => q.id));
    if (two) {
      const left = plan.candidates.length - rows.length;
      if (rows.length >= MAX_OPTIONS && left > 0) notes.push({ code: 'capped', text: `Only ${MAX_OPTIONS} options are compared; ${left} more ${left === 1 ? 'was' : 'were'} left out.`, params: { max: String(MAX_OPTIONS), left: String(left), what: 'options' } });
      if (waiting.size) notes.push({ code: 'waiting_lane', text: `${waiting.size} ${waiting.size === 1 ? 'quote waits' : 'quotes wait'} for a lane assignment.`, params: { n: String(waiting.size) } });
    } else {
      const partners = new Set(quotes.map((q) => q.partner_id ?? q.id));
      if (partners.size > rows.length && rows.length >= MAX_OPTIONS) notes.push({ code: 'capped', text: `Only ${MAX_OPTIONS} partner quotes are compared (the most recent ones); ${partners.size - rows.length} older ${partners.size - rows.length === 1 ? 'quote was' : 'quotes were'} left out.`, params: { max: String(MAX_OPTIONS), left: String(partners.size - rows.length) } });
    }
    const inRun = new Set(rows.flatMap((o) => o.partner_quote_ids as string[]));
    newer = quotes.filter((q) => !inRun.has(q.id) && !waiting.has(q.id) && builtAt != null && new Date(q.received_at) >= new Date(builtAt) ).length;
  }
  const sent = await sentQuotation(tx, rfqId);
  const revision = (await revisionOpen(tx, rfqId)) ? { standingVersion: Number((await tx.query(`SELECT max(version) AS v FROM customer_quote WHERE rfq_id = $1 AND status = 'sent'`, [rfqId])).rows[0].v) } : null;
  const sheetOf = new Map((await tx.query(`SELECT id, sheet_name, sheet_version, sheet_line_no FROM partner_quote WHERE sheet_line_id IS NOT NULL AND id = ANY($1)`, [rows.flatMap((o) => o.partner_quote_ids as string[])])).rows
    .map((x) => [x.id as string, { name: x.sheet_name as string, version: x.sheet_version as number, lineNo: x.sheet_line_no as number }] as const));
  const assumedOf = new Map((await tx.query(`SELECT id, trim(currency) AS currency, evidence->>'currency_assumed' AS assumed FROM partner_quote WHERE id = ANY($1) AND evidence ? 'currency_assumed'`, [rows.flatMap((o) => o.partner_quote_ids as string[])])).rows
    .map((x) => [x.id as string, { currency: x.currency as string, from: x.assumed as string }] as const));
  const confirmedYes = new Set(((((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.coverage_confirmed ?? []) as CoverageConfirmed[]))
    .filter((c) => c.answer === 'yes' && (c.basis == null || c.basis === 'person' || c.basis === 'carried')).flatMap((c) => c.quote_ids ?? []));
  const questions = new Map<string, OptionView['coverageQuestion']>();
  for (const o of rows) { const q = await coverageQuestion(tx, rfqId, o.id, o.partner_quote_ids); questions.set(o.id, { needed: q.needed, destination: q.destination, auto: q.auto, questions: (q.pending ?? []).map(({ mode: _mode, ...p }) => p) }); }
  const openReviews: OpenReview[] = (await tx.query(
    `SELECT v.id, v.kind, v.evidence_text, v.stops_at_locode, u.name AS place_name, u.name_ascii AS place_ascii, v.partner_quote_id, v.state, v.created_at FROM lane_review v LEFT JOIN ref_unlocode u ON u.code = v.stops_at_locode WHERE v.rfq_id = $1 AND v.state = 'open' ORDER BY v.created_at, v.id`, [rfqId])).rows
    .map((x) => ({ id: x.id, kind: x.kind, evidence: x.evidence_text, place: x.stops_at_locode, placeName: x.place_name ? plainPlaceName(x.place_name as string) : x.place_name, partnerQuoteId: x.partner_quote_id, state: x.state, createdAt: x.created_at }));
  const options: OptionView[] = rows.map((o) => {
    const u = o.complete ? { items: [] as UnpricedItem[], blocking: [] } : unpricedItems(o.incomplete_reasons, lang);
    const store = (x: { code: string; params?: Record<string, string> }) => ({ code: x.code, params: x.params ?? {}, text: reasonText(x.code, x.params, lang) ?? '' });
    const ineligible = ((o.components?.why?.ineligible ?? []) as Array<{ code: string; params?: Record<string, string> }>).map(store);
    const ns = o.components?.why?.not_suggested as { code: string; params?: Record<string, string> } | null | undefined;
    const notSuggested = ns ? { ...store(ns), text: reasonText(ns.code, ns.params, lang) ?? o.not_suggested_reason ?? '' } : null;
    const coverageConfirmed = (o.partner_quote_ids as string[]).every((id) => confirmedYes.has(id));
    const markCode = coverageConfirmed ? 'lowest_price' as const : 'lowest_price_unconfirmed' as const;
    return {
    coverageConfirmed, mark: o.suggested ? { code: markCode, text: reasonText(markCode, {}, lang)! } : null,
    id: o.id, sheets: (o.partner_quote_ids as string[]).flatMap((id) => sheetOf.get(id) ?? []),
    currencyAssumed: [...new Map((o.partner_quote_ids as string[]).flatMap((id) => assumedOf.get(id) ?? []).map((a) => [`${a.currency}|${a.from}`, a])).values()], partnerQuoteIds: o.partner_quote_ids, partners: o.partner_names, price: o.price == null ? null : Number(o.price), currency: String(o.currency).trim(), components: o.components,
    complete: o.complete, incompleteReasons: (o.incomplete_reasons as Reason[]).map((x) => localizeReason(x, lang)), eligible: o.eligible, ineligibleReason: ineligible.length && ineligible.every((x) => x.text) ? ineligible.map((x) => x.text).join(' ') : o.ineligible_reason, ineligible,
    suggested: o.suggested, notSuggestedReason: notSuggested ? notSuggested.text : o.not_suggested_reason, notSuggested, rank: o.rank,
    validUntil: o.valid_until_s, transitDays: o.transit_days, routing: o.routing, viaPort: o.via_port, coverage: o.coverage, warnings: ((o.warnings ?? []) as WarningItem[]).map((w) => (w.from === 'compare' ? localizeReason(w, lang) : w)), incoterm: o.incoterm, chosen: o.id === r.chosen_option_id,
    legs: ((o.components?.legs ?? []) as OptionLeg[]), through: o.components?.through === true,
    unpriced: u.items, choosable: o.eligible && o.price != null && u.blocking.length === 0,
    coverageQuestion: o.eligible && o.price != null && u.blocking.length === 0 ? questions.get(o.id)! : { ...questions.get(o.id)!, needed: false, auto: [], questions: [] },
  }; });
  return {
    rfqId, runId: rows[0]?.run_id ?? null, builtAt, currency: r.currency, incoterm: r.incoterm, customerRole: r.customer_role, mode: r.mode,
    lanes: laneRows.map((x) => ({ seq: x.seq, mode: x.mode, origin: x.origin, destination: x.destination })),
    needed: { needs: needed.needs, pay: needed.pay, conditional: needed.conditional, stated: needed.stated, assumption: needed.assumption, warning: needed.warning, rule: needed.rule, askWhatToPrice: needed.askWhatToPrice },
    options, notes: notes.map((n) => localizeReason(n, lang)), chosenOptionId: r.chosen_option_id, acknowledgement: r.chosen_ack ? { by: r.chosen_ack.by, at: r.chosen_ack.at, components: r.chosen_ack.components } : null, newerQuotes: newer, quotationSent: sent, revision, openReviews,
  };
}
