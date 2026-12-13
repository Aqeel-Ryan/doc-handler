import type { Tx } from '@spot/db';
import { QuotingError } from '../errors.ts';
import { markupResult, type MarkupResult } from './price.ts';

/**
 * Where a suggested margin comes from (decision 77), in the order it is looked for:
 * the coordinator's own memory for this customer on this lane, the coordinator's latest memory for this customer on any lane, the coordinator's personal default,
 * the company default the Owner once set (dormant: kept for companies that still have one), else nothing.
 */
export type MarginSource = 'customer_lane' | 'customer' | 'personal_default' | 'company_default' | 'none';
/** `pct` is null (source 'none') when nothing is remembered and no default is set: MARSA supplies no figure of its own (decision 19). */
export interface MarginSuggestion { pct: number | null; source: MarginSource; note?: string | null; defaultPct: number | null; mode: string; originLocode: string; destLocode: string }

/**
 * The margin on cost SUGGESTED for an RFQ, for the coordinator who holds it (its assignee). It only suggests: a person confirms the margin on the quotation, and a suggestion is never applied silently.
 * Order: (a) this coordinator's remembered margin for this customer and this lane (the RFQ's first lane: mode, origin and destination place codes), (b) this coordinator's most recent remembered margin for this
 * customer on any lane, (c) this coordinator's personal default, (d) the company default when one is set (retired, dormant), (e) none.
 */
export async function suggestMargin(tx: Tx, o: { rfqId: string }): Promise<MarginSuggestion> {
  const r = (await tx.query(
    `SELECT r.customer_id, r.assignee_id, l.mode, l.origin_locode AS origin, l.dest_locode AS dest, s.default_margin_pct AS company_default, u.default_margin_pct AS personal_default
       FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id)
       JOIN company_setting s ON s.tenant_id = r.tenant_id LEFT JOIN app_user u ON u.tenant_id = r.tenant_id AND u.id = r.assignee_id WHERE r.id = $1`, [o.rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  const company = r.company_default == null ? null : Number(r.company_default);
  const base = { defaultPct: company, mode: r.mode as string, originLocode: (r.origin as string | null) ?? '', destLocode: (r.dest as string | null) ?? '' };
  if (r.customer_id && r.assignee_id) {
    const lane = (await tx.query(
      `SELECT margin_pct FROM customer_margin WHERE customer_id = $1 AND user_id = $2 AND mode = $3 AND origin_locode IS NOT DISTINCT FROM $4 AND dest_locode IS NOT DISTINCT FROM $5`, [r.customer_id, r.assignee_id, r.mode, r.origin, r.dest])).rows[0];
    if (lane) return { ...base, pct: Number(lane.margin_pct), source: 'customer_lane' };
    const any = (await tx.query(`SELECT margin_pct FROM customer_margin WHERE customer_id = $1 AND user_id = $2 ORDER BY updated_at DESC, id LIMIT 1`, [r.customer_id, r.assignee_id])).rows[0];
    if (any) return { ...base, pct: Number(any.margin_pct), source: 'customer' };
  }
  if (r.personal_default != null) return { ...base, pct: Number(r.personal_default), source: 'personal_default' };
  return company == null ? { ...base, pct: null, source: 'none' } : { ...base, pct: company, source: 'company_default' };
}

/**
 * Remembers the margin a SENT quotation was made at, for the sender and the RFQ's customer and first lane (set_how 'quoted'). Called only from the place that records a sent quotation, never from a draft.
 * Nothing is written for an RFQ with no customer.
 */
export async function rememberQuotedMargin(tx: Tx, o: { rfqId: string; userId: string; marginPct: number }): Promise<void> {
  const r = (await tx.query(
    `SELECT r.customer_id, l.mode, l.origin_locode AS origin, l.dest_locode AS dest
       FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id) WHERE r.id = $1`, [o.rfqId])).rows[0];
  if (!r?.customer_id) return;
  await tx.query(
    `INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how, updated_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'quoted', now())
     ON CONFLICT (tenant_id, customer_id, user_id, mode, (coalesce(origin_locode, '')), (coalesce(dest_locode, ''))) DO UPDATE SET margin_pct = EXCLUDED.margin_pct, set_how = 'quoted', updated_at = now()`,
    [r.customer_id, o.userId, r.mode, r.origin, r.dest, o.marginPct]);
}

/** The cost, the suggested margin and what the price, profit and profit as a share of the selling price would be at it: for showing, never for sending. Null parts when there is no chosen option. */
export async function marginPreview(tx: Tx, rfqId: string): Promise<{ suggestion: MarginSuggestion; minimum: number | null; below: boolean; cost: { amount: number; currency: string } | null; price: number | null; result: MarkupResult | null }> {
  const suggestion = await suggestMargin(tx, { rfqId });
  const o = (await tx.query(`SELECT o.price, trim(o.currency) AS currency FROM rfq r JOIN quote_option o ON o.tenant_id = r.tenant_id AND o.id = r.chosen_option_id WHERE r.id = $1`, [rfqId])).rows[0];
  const cost = o?.price != null ? { amount: Number(o.price), currency: o.currency as string } : null;
  const result = cost && cost.amount > 0 && suggestion.pct != null ? markupResult(cost.amount, suggestion.pct) : null;
  // the company minimum no longer exists as a warning (decision 77): the fields stay in the answer so an older page does not break
  return { suggestion, minimum: null, below: false, cost, price: result ? result.sell : null, result };
}
