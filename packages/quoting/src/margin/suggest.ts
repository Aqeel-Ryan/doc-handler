import type { Tx } from '@spot/db';
import { QuotingError } from '../errors.ts';
import { markupResult, type MarkupResult } from './price.ts';

/** `pct` is null (source 'none') when the Owner set no default markup and no rule applies: MARSA supplies no figure of its own (decision 19). */
export interface MarginSuggestion { pct: number | null; source: 'rule' | 'default' | 'none'; ruleId?: string; note?: string | null; defaultPct: number | null; mode: string }

/**
 * The markup on cost SUGGESTED for an RFQ: the first enabled margin rule by position whose mode, origin country, destination country and customer all match (an empty field of a rule matches
 * anything), else the company default when the Owner set one, else nothing (pct null). It only suggests: a person confirms the markup on the quotation, and the default is never applied silently.
 */
export async function suggestMargin(tx: Tx, o: { rfqId: string }): Promise<MarginSuggestion> {
  const r = (await tx.query(
    `SELECT r.customer_id, l.mode, COALESCE(o.country, left(l.origin_locode, 2)) AS origin_country, COALESCE(d.country, left(l.dest_locode, 2)) AS dest_country, s.default_margin_pct
       FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id)
       LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode JOIN company_setting s ON s.tenant_id = r.tenant_id WHERE r.id = $1`, [o.rfqId])).rows[0];
  if (!r) throw new QuotingError('not_found', 'That RFQ could not be found.');
  const rule = (await tx.query(
    `SELECT id, margin_pct, note FROM margin_rule WHERE enabled
       AND (mode IS NULL OR mode = $1) AND (origin_country IS NULL OR trim(origin_country) = $2) AND (dest_country IS NULL OR trim(dest_country) = $3) AND (customer_id IS NULL OR customer_id = $4)
     ORDER BY position, created_at, id LIMIT 1`, [r.mode, r.origin_country, r.dest_country, r.customer_id])).rows[0];
  const defaultPct = r.default_margin_pct == null ? null : Number(r.default_margin_pct);
  if (rule) return { pct: Number(rule.margin_pct), source: 'rule', ruleId: rule.id, note: rule.note, defaultPct, mode: r.mode };
  return defaultPct == null ? { pct: null, source: 'none', defaultPct: null, mode: r.mode } : { pct: defaultPct, source: 'default', defaultPct, mode: r.mode };
}

/** The company's optional minimum markup on cost for a mode (company_setting.min_margin_pct, per mode; absent or null = off). */
export async function minimumMarginFor(tx: Tx, mode: string): Promise<number | null> {
  const m = (await tx.query(`SELECT min_margin_pct FROM company_setting`)).rows[0]?.min_margin_pct as Record<string, unknown> | undefined;
  const v = m?.[mode];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A warning (never a block) when the markup `pct` is under the company's minimum for the mode; null when there is no minimum or the markup reaches it. */
export async function minimumMarginWarning(tx: Tx, mode: string, pct: number): Promise<string | null> {
  const min = await minimumMarginFor(tx, mode);
  return min != null && pct < min ? minimumWarningText(mode, pct, min) : null;
}
export const minimumWarningText = (mode: string, pct: number, min: number): string => `A markup on cost of ${pct}% is below the company’s minimum of ${min}% for ${mode}. You can still go on.`;

/** The cost, the suggested markup and what the price, profit and margin of the sell price would be at it: for showing, never for sending. Null when there is no chosen option. */
export async function marginPreview(tx: Tx, rfqId: string): Promise<{ suggestion: MarginSuggestion; minimum: number | null; below: boolean; cost: { amount: number; currency: string } | null; price: number | null; result: MarkupResult | null }> {
  const suggestion = await suggestMargin(tx, { rfqId });
  const minimum = await minimumMarginFor(tx, suggestion.mode);
  const o = (await tx.query(`SELECT o.price, trim(o.currency) AS currency FROM rfq r JOIN quote_option o ON o.tenant_id = r.tenant_id AND o.id = r.chosen_option_id WHERE r.id = $1`, [rfqId])).rows[0];
  const cost = o?.price != null ? { amount: Number(o.price), currency: o.currency as string } : null;
  return { suggestion, minimum, below: minimum != null && suggestion.pct != null && suggestion.pct < minimum, cost, price: cost && cost.amount > 0 && suggestion.pct != null ? markupResult(cost.amount, suggestion.pct).sell : null, result: cost && cost.amount > 0 && suggestion.pct != null ? markupResult(cost.amount, suggestion.pct) : null };
}
