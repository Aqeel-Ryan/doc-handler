import type { Tx } from '@spot/db';
import { countText } from '@spot/kernel';
import { QuotingError } from '../errors.ts';
import { convertWithSources } from '../fx/convert.ts';
import { companyRateBook } from '../fx/service.ts';
import { todayIso } from './price-format.ts';

/**
 * OPTIONAL payment and credit terms. A company switch (company_setting.payment_terms_enabled), OFF by default. While it is off there is no field anywhere, nothing is required and the quotation and
 * the PDF carry no payment terms. While it is on, the coordinator PICKS the terms (decision 55): nothing is pre-selected, not even "In advance"; "No payment terms" is an explicit choice, so a quotation can
 * still go out with none, but not without the coordinator saying so (the wire: `terms` absent = nothing chosen, refused; `terms: null` = No payment terms).
 *  - the standard terms offered (a list of days) and the most days a coordinator may offer a customer with no terms of their own are the COMPANY's policy (Owner): LIMITS, not defaults;
 *  - a customer may have terms of their own (kind, credit days, a limit and its currency, a note, a review date: all optional, Owner-only to write);
 *  - the coordinator picks from the standard list, up to that customer's days. More is REFUSED with a plain message. There is no approval flow;
 *  - a credit LIMIT only WARNS: this product does not know what has been paid;
 *  - the markup never moves because of credit (decision 54): there is no credit-cost uplift.
 */
export const TERMS_KINDS = ['advance', 'on_delivery', 'credit'] as const;
export type TermsKind = (typeof TERMS_KINDS)[number];
/** What customer_quote.terms holds: days only with credit. */
export interface QuoteTerms { kind: TermsKind; days?: number }
export type TermsLanguage = 'en' | 'ar';

export const NOT_KNOWN_PAID = 'This product does not know what has been paid; the figure counts open and won quotations only.';
export const OVER_DAYS = 'More days than this customer may have. The Owner sets the days this customer may have on the customer record.';

export interface TermsPolicy {
  enabled: boolean; standardDays: number[]; maxDays: number;
  customer: { id: string | null; kind: TermsKind | null; days: number | null; limit: number | null; limitCurrency: string | null };
}
/** The days that may be chosen for credit on this customer: the standard list up to the customer's own days (the company's most when the customer has none), from 1 day. */
export const customerCap = (p: TermsPolicy): number => p.customer.days ?? p.maxDays;
export const allowedDays = (p: TermsPolicy): number[] => p.standardDays.filter((d) => d >= 1 && d <= customerCap(p));

const kindOk = (k: unknown): k is TermsKind => typeof k === 'string' && (TERMS_KINDS as readonly string[]).includes(k);

/** The policy for the customer of an RFQ (the customer part is empty when the RFQ has none). */
export async function loadTermsPolicy(tx: Tx, rfqId: string | null): Promise<TermsPolicy> {
  const r = (await tx.query(
    `SELECT s.payment_terms_enabled, s.payment_terms_standard_days, s.payment_terms_max_days,
            c.id AS customer_id, c.terms_kind, c.terms_days, c.credit_limit, trim(c.credit_currency) AS credit_currency
       FROM company_setting s LEFT JOIN rfq r ON r.id = $1 LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id`, [rfqId])).rows[0];
  return {
    enabled: !!r?.payment_terms_enabled, standardDays: ((r?.payment_terms_standard_days ?? []) as number[]).map(Number).sort((a, b) => a - b),
    maxDays: Number(r?.payment_terms_max_days ?? 0),
    customer: { id: r?.customer_id ?? null, kind: kindOk(r?.terms_kind) ? r.terms_kind : null, days: r?.terms_days != null ? Number(r.terms_days) : null, limit: r?.credit_limit != null ? Number(r.credit_limit) : null, limitCurrency: r?.credit_currency ?? null },
  };
}

export const TERMS_NOT_CHOSEN = 'Choose the payment terms: in advance, on delivery, credit, or No payment terms.';
/**
 * Checks what the coordinator chose against the policy and returns what is stored (null = none stated). Throws QuotingError: refused (422) or invalid (400).
 * With the company switch ON, `undefined` (nothing chosen) is refused: the coordinator picks, nothing is pre-selected (decision 55); `null` is the explicit "No payment terms".
 * With the switch OFF nothing changes: absent or null is none, anything else is refused.
 */
export function validateTerms(input: unknown, p: TermsPolicy, o: { approvalAvailable?: boolean } = {}): QuoteTerms | null {
  if (input === undefined && p.enabled) throw new QuotingError('invalid', TERMS_NOT_CHOSEN);
  if (input == null) return null;
  if (!p.enabled) throw new QuotingError('refused', 'Payment terms are switched off.');
  const t = input as { kind?: unknown; days?: unknown };
  if (typeof input !== 'object' || !kindOk(t.kind)) throw new QuotingError('invalid', 'Choose payment terms: in advance, on delivery or credit.');
  if (t.kind !== 'credit') {
    if (t.days != null) throw new QuotingError('invalid', 'Only credit terms have a number of days.');
    return { kind: t.kind };
  }
  const days = t.days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1) throw new QuotingError('invalid', 'Give the number of days of credit, a whole number of 1 or more.');
  // beyond the customer's allowance: refused, unless the company has a manager to ask (the quotation is then made and waits for the manager's approval of the credit terms)
  if (days > customerCap(p) && !o.approvalAvailable) throw new QuotingError('refused', OVER_DAYS, { allowedDays: allowedDays(p) });
  if (!p.standardDays.includes(days)) throw new QuotingError('refused', 'The days must be one of the company’s standard payment terms.', { allowedDays: allowedDays(p) });
  return { kind: 'credit', days };
}

const TEXT: Record<TermsLanguage, { advance: string; on_delivery: string; label: string }> = {
  en: { advance: 'Payment in advance', on_delivery: 'Payment on delivery', label: 'Payment terms' },
  ar: { advance: 'الدفع مقدماً', on_delivery: 'الدفع عند التسليم', label: 'شروط الدفع' },
};
/** "Payment in advance", "Payment on delivery", "Payment within 30 days" / "الدفع خلال 30 يومًا" (the Arabic count agrees with the number: 1 is "يوم واحد"). */
export function termsText(t: QuoteTerms, lang: TermsLanguage): string {
  if (t.kind !== 'credit') return TEXT[lang][t.kind];
  const n = t.days ?? 0;
  return lang === 'ar' ? `الدفع خلال ${countText(n, 'day', 'ar')}` : `Payment within ${countText(n, 'day', 'en')}`;
}
export const termsLabel = (lang: TermsLanguage): string => TEXT[lang].label;
/** The line for the mail: "Payment terms: Payment within 30 days". */
export const termsLine = (t: QuoteTerms, lang: TermsLanguage): string => `${TEXT[lang].label}: ${termsText(t, lang)}`;

/** What is stored, read back: null for anything that is not terms. */
export function storedTerms(v: unknown): QuoteTerms | null {
  const t = v as { kind?: unknown; days?: unknown } | null;
  if (!t || !kindOk(t.kind)) return null;
  return t.kind === 'credit' && typeof t.days === 'number' ? { kind: 'credit', days: t.days } : { kind: t.kind };
}

export interface CreditWarning { code: 'credit_limit_exceeded' | 'credit_limit_no_rate'; text: string; params: Record<string, string> }
const money = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The credit-limit WARNING (never a block; never on the PDF or in the mail): when the customer has a limit, this quotation's sell amount plus the customer's OTHER open (sent, not past its validity)
 * and won (accepted) quotations, each converted to the limit's currency with the company's rates, is over the limit. With no rate for a pair the comparison could not be made and the warning says so.
 * Other versions of the same RFQ never count (only one is live), withdrawn, rejected, expired and superseded ones are not open. Empty when the switch is off or there is no limit.
 */
export async function creditLimitWarnings(tx: Tx, o: { rfqId: string; sell: number; currency: string; now?: Date }): Promise<CreditWarning[]> {
  const p = await loadTermsPolicy(tx, o.rfqId);
  const { id: customerId, limit, limitCurrency } = p.customer;
  if (!p.enabled || !customerId || limit == null || !limitCurrency) return [];
  const today = todayIso(o.now ?? new Date());
  const others = (await tx.query(
    `SELECT trim(q.currency) AS currency, q.sell_amount FROM customer_quote q JOIN rfq r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id
      WHERE r.customer_id = $1 AND q.rfq_id <> $2 AND (q.status = 'accepted' OR (q.status = 'sent' AND q.valid_until >= $3::date))`, [customerId, o.rfqId, today])).rows;
  const { book } = await companyRateBook(tx, { now: o.now });
  const lines = [{ currency: o.currency, amount: o.sell }, ...others.map((r) => ({ currency: String(r.currency), amount: Number(r.sell_amount) }))];
  let total = 0;
  for (const l of lines) {
    const c = l.currency === limitCurrency ? { amount: l.amount } : convertWithSources(l.amount, l.currency, limitCurrency, book);
    if (!c) {
      return [{ code: 'credit_limit_no_rate', params: { from: l.currency, to: limitCurrency, limit: money(limit) },
        text: `This customer has a credit limit of ${limitCurrency} ${money(limit)}, but there is no exchange rate from ${l.currency} to ${limitCurrency}, so the comparison could not be made. ${NOT_KNOWN_PAID}` }];
    }
    total += c.amount;
  }
  total = Math.round(total * 100) / 100;
  if (total <= limit) return [];
  return [{ code: 'credit_limit_exceeded', params: { total: money(total), limit: money(limit), currency: limitCurrency },
    text: `With this quotation, this customer’s open and won quotations come to ${limitCurrency} ${money(total)}, over their credit limit of ${limitCurrency} ${money(limit)}. ${NOT_KNOWN_PAID}` }];
}
