import type { Tx } from '@spot/db';
import { addTimeline, audit } from '@spot/kernel';
import { listQuotes } from '@spot/sourcing/service';
import { buildOptions, MAX_OPTIONS, type BuildNote, type OptionRow, type Reason, type WarningItem } from '../compare/build.ts';
import { ackSatisfied, unpricedItems, type UnpricedItem } from '../compare/ack.ts';
import { neededComponents, type CustomerRole, type Needed } from '../compare/components.ts';
import { QuotingError } from '../errors.ts';

const STAGES = ['sourcing', 'compare', 'quote'];

async function sentQuotation(tx: Tx, rfqId: string): Promise<boolean> {
  return ((await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status IN ('sent', 'accepted') LIMIT 1`, [rfqId])).rowCount ?? 0) > 0;
}

/**
 * Compares the prices: builds the options (see buildOptions), sets the RFQ to the compare stage and writes the timeline. Refused unless the RFQ is open and at sourcing, compare or
 * quote, and while a quotation that was SENT stands (the options it was built on must not change). Whether the person may see or edit the RFQ is the API's job.
 */
export async function runComparison(tx: Tx, actor: string, rfqId: string, o: { now?: Date } = {}): Promise<{ runId: string; options: number; suggested: string | null; notes: BuildNote[] }> {
  const r = (await tx.query(`SELECT stage, status FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'open') throw new QuotingError('conflict', 'This RFQ is not open, so its prices are not compared.');
  if (!STAGES.includes(r.stage)) throw new QuotingError('conflict', 'Ask the partners for prices first: there is nothing to compare yet.');
  if (await sentQuotation(tx, rfqId)) throw new QuotingError('conflict', 'A quotation was already sent for this RFQ, so the prices cannot be compared again.');
  const res = await buildOptions(tx, rfqId, o);
  await tx.query(`UPDATE rfq SET stage = 'compare', compared_at = $2, updated_at = now() WHERE id = $1`, [rfqId, res.builtAt]);
  const suggested = res.options.find((x) => x.suggested)?.id ?? null;
  const data = { run_id: res.runId, options: res.options.length, complete: res.options.filter((x) => x.complete).length, eligible: res.options.filter((x) => x.complete && x.eligible).length, suggested, capped: res.notes.some((n) => n.code === 'capped') };
  await addTimeline(tx, { rfqId, actor, kind: 'compare.built', data });
  await audit(tx, { actor, action: 'compare.built', entity: 'rfq', entityId: rfqId, data });
  return { runId: res.runId, options: res.options.length, suggested, notes: res.notes };
}

export interface ChooseResult {
  optionId: string; partnerQuoteIds: string[]; partnerNames: string[];
  /** The cost the quotation starts from: the option's price in the company's currency. Never null for a chosen option. */
  price: number; currency: string; incoterm: string | null; mode: string; validUntil: string | null; transitDays: number | null;
  previousOptionId: string | null; changed: boolean;
  /** The components the person acknowledged as not priced (empty when the option is complete). */
  acknowledged: Array<'origin' | 'destination'>;
}

/**
 * Chooses an option for the quotation. Only an ELIGIBLE option of the CURRENT comparison, with a price. A COMPLETE one is chosen as it is. An INCOMPLETE one is chosen only when the person
 * acknowledges every component it does not price (`acknowledgedReasons`: component names such as "destination", or the stored reason codes): the refusal (422) lists what is missing from the
 * acknowledgement. An ineligible option, or one whose FREIGHT is unpriced, can never be chosen. The acknowledgement is stored on the RFQ (chosen_ack) and written to the timeline with who made it.
 * Choosing again is allowed until a quotation has been SENT.
 */
export async function chooseOption(tx: Tx, actor: string, rfqId: string, optionId: string, acknowledgedReasons: string[] = [], o2: { now?: Date } = {}): Promise<ChooseResult> {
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
  let items: UnpricedItem[] = [];
  if (!o.complete) {
    const u = unpricedItems(reasons);
    if (u.blocking.length) throw new QuotingError('refused', `This option cannot be chosen, even if you acknowledge what is not priced: ${u.blocking.map((x) => x.text).join(' ')}`.trim(), { blocking: u.blocking.map((x) => ({ code: x.code, component: x.component })) });
    items = u.items;
    const need = ackSatisfied(items, acknowledgedReasons);
    if (!need.ok) {
      throw new QuotingError('refused', `This option is incomplete. To choose it, acknowledge that ${need.missing.map((i) => i.text.charAt(0).toLowerCase() + i.text.slice(1)).join('; ')}. It will be stated as not included in the quotation.`,
        { unpriced: items.map((i) => ({ component: i.component, codes: i.codes, text: i.text })), missing: need.missing.map((i) => i.component) });
    }
  }
  const now = o2.now ?? new Date();
  const ack = items.length ? { by: actor, at: now.toISOString(), option_id: optionId, components: items.map((i) => i.component), reasons: items.flatMap((i) => i.codes.map((c) => `${c}:${i.component}`)) } : null;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, chosen_ack = $3, stage = CASE WHEN stage = 'compare' THEN 'quote' ELSE stage END, updated_at = now() WHERE id = $1`, [rfqId, optionId, ack ? JSON.stringify(ack) : null]);
  const previous: string | null = r.chosen_option_id ?? null;
  const data = { option_id: optionId, partners: o.partner_names, price: Number(o.price), currency: String(o.currency).trim(), previous, complete: !!o.complete };
  await addTimeline(tx, { rfqId, actor, kind: 'compare.chosen', data });
  if (ack) await addTimeline(tx, { rfqId, actor, kind: 'compare.acknowledged', data: { option_id: optionId, components: ack.components, reasons: ack.reasons, by: actor } });
  await audit(tx, { actor, action: 'compare.chosen', entity: 'rfq', entityId: rfqId, data: ack ? { ...data, acknowledged: ack.components } : data });
  return { optionId, partnerQuoteIds: o.partner_quote_ids, partnerNames: o.partner_names, price: Number(o.price), currency: String(o.currency).trim(), incoterm: o.incoterm, mode: r.mode, validUntil: o.valid_until ? new Date(o.valid_until).toISOString().slice(0, 10) : null, transitDays: o.transit_days, previousOptionId: previous, changed: previous !== optionId, acknowledged: items.map((i) => i.component) };
}

/** Where a quote came from when it came from the company's own rate sheet (never a partner). */
export interface SheetSource { name: string; version: number; lineNo: number }
export interface OptionView {
  /** The rate-sheet lines this option rests on (empty for a partner's quote). Internal: the quotation never says it. */
  sheets: SheetSource[];
  id: string; partnerQuoteIds: string[]; partners: string[]; price: number | null; currency: string; components: OptionRow['components'];
  complete: boolean; incompleteReasons: Reason[]; eligible: boolean; ineligibleReason: string | null; ineligible: Array<{ code: string; params: Record<string, string> }>;
  suggested: boolean; notSuggestedReason: string | null; notSuggested: { code: string; params: Record<string, string> } | null; rank: number | null;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: unknown; warnings: WarningItem[]; incoterm: string | null; chosen: boolean;
  /** What an incomplete option does not price (origin and destination charges), as the person must acknowledge it to choose it; empty for a complete option. */
  unpriced: Array<{ component: 'origin' | 'destination'; codes: string[]; text: string }>;
  /** Eligible, priced, and nothing that can never be acknowledged: it can be chosen (after the acknowledgement when it is incomplete). */
  choosable: boolean;
}
export interface ComparisonView {
  rfqId: string; runId: string | null; builtAt: Date | null; currency: string; incoterm: string | null; customerRole: CustomerRole | null; mode: string;
  needed: Pick<Needed, 'needs' | 'pay' | 'conditional' | 'stated' | 'assumption' | 'warning' | 'rule' | 'askWhatToPrice'>;
  options: OptionView[]; notes: BuildNote[]; chosenOptionId: string | null;
  /** Who acknowledged what was not priced when the chosen option is incomplete (null when it is complete or nothing is chosen). */
  acknowledgement: { by: string; at: string; components: Array<'origin' | 'destination'> } | null;
  /** Partner quotes that arrived (or changed) after this comparison was built: compare again to include them. */
  newerQuotes: number; quotationSent: boolean;
}

/** The stored comparison of an RFQ (the current run): every option with the reasons that were written when it was built. Nothing is recomputed. */
export async function getComparison(tx: Tx, rfqId: string): Promise<ComparisonView> {
  const r = (await tx.query(
    `SELECT r.id, r.incoterm, r.customer_role, r.chosen_option_id, r.chosen_ack, l.mode, l.origin_locode, l.dest_locode, trim(s.quote_currency) AS currency FROM rfq r
       JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id) JOIN company_setting s ON s.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  const rows = (await tx.query(`SELECT *, to_char(valid_until, 'YYYY-MM-DD') AS valid_until_s FROM quote_option WHERE rfq_id = $1 AND status = 'current' ORDER BY (rank IS NULL), rank, price NULLS LAST, built_at, id`, [rfqId])).rows;
  const needed = neededComponents(r.incoterm, r.customer_role, { mode: r.mode });
  const builtAt: Date | null = rows[0]?.built_at ?? null;
  const notes: BuildNote[] = [];
  let newer = 0;
  if (rows.length) {
    const quotes = (await listQuotes(tx, rfqId)).filter((q) => q.status === 'received' || q.status === 'selected');
    const partners = new Set(quotes.map((q) => q.partner_id ?? q.id));
    if (partners.size > rows.length && rows.length >= MAX_OPTIONS) notes.push({ code: 'capped', text: `Only ${MAX_OPTIONS} partner quotes are compared (the most recent ones); ${partners.size - rows.length} older ${partners.size - rows.length === 1 ? 'quote was' : 'quotes were'} left out.`, params: { max: String(MAX_OPTIONS), left: String(partners.size - rows.length) } });
    const inRun = new Set(rows.flatMap((o) => o.partner_quote_ids as string[]));
    newer = quotes.filter((q) => !inRun.has(q.id) && builtAt != null && new Date(q.received_at) >= new Date(builtAt) ).length;
  }
  const sent = await sentQuotation(tx, rfqId);
  const sheetOf = new Map((await tx.query(`SELECT id, sheet_name, sheet_version, sheet_line_no FROM partner_quote WHERE sheet_line_id IS NOT NULL AND id = ANY($1)`, [rows.flatMap((o) => o.partner_quote_ids as string[])])).rows
    .map((x) => [x.id as string, { name: x.sheet_name as string, version: x.sheet_version as number, lineNo: x.sheet_line_no as number }] as const));
  const options: OptionView[] = rows.map((o) => {
    const u = o.complete ? { items: [] as UnpricedItem[], blocking: [] } : unpricedItems(o.incomplete_reasons);
    return {
    id: o.id, sheets: (o.partner_quote_ids as string[]).flatMap((id) => sheetOf.get(id) ?? []), partnerQuoteIds: o.partner_quote_ids, partners: o.partner_names, price: o.price == null ? null : Number(o.price), currency: String(o.currency).trim(), components: o.components,
    complete: o.complete, incompleteReasons: o.incomplete_reasons, eligible: o.eligible, ineligibleReason: o.ineligible_reason, ineligible: o.components?.why?.ineligible ?? [],
    suggested: o.suggested, notSuggestedReason: o.not_suggested_reason, notSuggested: o.components?.why?.not_suggested ?? null, rank: o.rank,
    validUntil: o.valid_until_s, transitDays: o.transit_days, routing: o.routing, viaPort: o.via_port, coverage: o.coverage, warnings: o.warnings, incoterm: o.incoterm, chosen: o.id === r.chosen_option_id,
    unpriced: u.items, choosable: o.eligible && o.price != null && u.blocking.length === 0,
  }; });
  return {
    rfqId, runId: rows[0]?.run_id ?? null, builtAt, currency: r.currency, incoterm: r.incoterm, customerRole: r.customer_role, mode: r.mode,
    needed: { needs: needed.needs, pay: needed.pay, conditional: needed.conditional, stated: needed.stated, assumption: needed.assumption, warning: needed.warning, rule: needed.rule, askWhatToPrice: needed.askWhatToPrice },
    options, notes, chosenOptionId: r.chosen_option_id, acknowledgement: r.chosen_ack ? { by: r.chosen_ack.by, at: r.chosen_ack.at, components: r.chosen_ack.components } : null, newerQuotes: newer, quotationSent: sent,
  };
}
