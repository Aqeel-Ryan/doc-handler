import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';

/**
 * The commercial terms an approval is tied to (docs/plans/ROLES.md 7.3): the option, the cost, the markup, the selling price, the payment terms and the validity of ONE quotation,
 * and the partner quotes the option rests on. sha256 of a canonical JSON (fixed key order, numbers written the one way), so the same terms always give the same hash.
 * Any change of one field gives another hash: an approval made for the old terms no longer matches, and the send is refused until the manager has approved the new ones.
 */
export interface CommercialTerms {
  optionId: string;
  cost: number | string;
  currency: string;
  markupPct: number | string;
  sell: number | string;
  paymentTerms: { kind: string; days?: number } | null;
  validUntil: string;
  partnerQuoteIds: string[];
}

const num = (v: number | string): string => String(Number(v));

export function canonicalTerms(t: CommercialTerms): string {
  const terms = t.paymentTerms ? (t.paymentTerms.kind === 'credit' ? { kind: 'credit', days: Number(t.paymentTerms.days ?? 0) } : { kind: t.paymentTerms.kind }) : null;
  return JSON.stringify({
    option_id: t.optionId, cost: num(t.cost), currency: String(t.currency).trim(), markup_pct: num(t.markupPct), sell: num(t.sell),
    payment_terms: terms, valid_until: t.validUntil, partner_quote_ids: [...t.partnerQuoteIds].sort(),
  });
}

/** The hash of the commercial terms (64 hex characters). */
export const commercialHash = (t: CommercialTerms): string => createHash('sha256').update(canonicalTerms(t)).digest('hex');

export interface QuoteTermsRow {
  quoteId: string; rfqId: string; version: number; status: string; messageId: string | null; terms: CommercialTerms; hash: string;
}

/** The terms of one quotation as stored, with their hash. Null when there is no such quotation. A read: it writes nothing. */
export async function commercialTermsOf(tx: Tx, quoteId: string): Promise<QuoteTermsRow | null> {
  const q = (await tx.query(
    `SELECT q.id, q.rfq_id, q.version, q.status, q.message_id, q.option_id, q.cost_amount, trim(q.currency) AS currency, q.margin_pct, q.sell_amount, q.terms, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until,
            coalesce(o.partner_quote_ids, '{}') AS partner_quote_ids
       FROM customer_quote q LEFT JOIN quote_option o ON o.id = q.option_id AND o.tenant_id = q.tenant_id WHERE q.id = $1`, [quoteId])).rows[0];
  if (!q) return null;
  const terms: CommercialTerms = {
    optionId: q.option_id, cost: q.cost_amount, currency: q.currency, markupPct: q.margin_pct, sell: q.sell_amount,
    paymentTerms: q.terms && typeof q.terms === 'object' && typeof q.terms.kind === 'string' ? { kind: q.terms.kind, ...(typeof q.terms.days === 'number' ? { days: q.terms.days } : {}) } : null,
    validUntil: q.valid_until, partnerQuoteIds: (q.partner_quote_ids ?? []) as string[],
  };
  return { quoteId: q.id, rfqId: q.rfq_id, version: q.version, status: q.status, messageId: q.message_id, terms, hash: commercialHash(terms) };
}
