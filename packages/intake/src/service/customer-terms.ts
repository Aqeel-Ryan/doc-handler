import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';

/**
 * A customer's OWN payment terms (all optional; the Owner writes them, coordinators read them) and only while the company's payment-terms switch is on. While it is off nothing here is
 * read or written, and the customer API shows none of these fields. Stored in customer.terms_kind / terms_days / credit_limit / credit_currency / credit_note / credit_review_on.
 */
export type CustomerTermsKind = 'advance' | 'on_delivery' | 'credit';
export interface CustomerTerms { kind: CustomerTermsKind | null; days: number | null; creditLimit: number | null; creditCurrency: string | null; note: string | null; reviewOn: string | null }
export class TermsError extends Error { constructor(readonly code: 'off' | 'not_found' | 'invalid', message: string) { super(message); } }

export const NO_TERMS: CustomerTerms = { kind: null, days: null, creditLimit: null, creditCurrency: null, note: null, reviewOn: null };

export async function paymentTermsOn(tx: Tx): Promise<boolean> {
  return !!(await tx.query(`SELECT payment_terms_enabled FROM company_setting`)).rows[0]?.payment_terms_enabled;
}

export const customerTermsOf = (r: Record<string, any>): CustomerTerms => ({
  kind: r.terms_kind ?? null, days: r.terms_days != null ? Number(r.terms_days) : null, creditLimit: r.credit_limit != null ? Number(r.credit_limit) : null,
  creditCurrency: r.credit_currency ? String(r.credit_currency).trim() : null, note: r.credit_note ?? null, reviewOn: r.review_on ?? null,
});

/** The columns the customer SELECT needs for terms (the review date as text). */
export const TERMS_COLUMNS = `c.terms_kind, c.terms_days, c.credit_limit, c.credit_currency, c.credit_note, to_char(c.credit_review_on, 'YYYY-MM-DD') AS review_on`;

/** Replaces the customer's terms with `input` (what is not given is cleared). Refused while the switch is off. The caller checks the person may (policy.manage). */
export async function saveCustomerTerms(tx: Tx, actor: string, customerId: string, input: Partial<CustomerTerms>): Promise<CustomerTerms> {
  if (!(await paymentTermsOn(tx))) throw new TermsError('off', 'Payment terms are switched off.');
  const before = (await tx.query(`SELECT ${TERMS_COLUMNS} FROM customer c WHERE c.id = $1 FOR UPDATE`, [customerId])).rows[0];
  if (!before) throw new TermsError('not_found', 'That customer could not be found.');
  const t: CustomerTerms = { ...NO_TERMS, ...input };
  if (t.kind != null && !['advance', 'on_delivery', 'credit'].includes(t.kind)) throw new TermsError('invalid', 'Choose advance, on delivery or credit.');
  if (t.days != null && (t.kind !== 'credit')) throw new TermsError('invalid', 'Credit days belong to credit terms: choose credit, or leave the days empty.');
  if (t.days != null && (!Number.isInteger(t.days) || t.days < 0 || t.days > 365)) throw new TermsError('invalid', 'Credit days are a whole number from 0 to 365.');
  if (t.creditLimit != null && (!Number.isFinite(t.creditLimit) || t.creditLimit < 0 || t.creditLimit >= 1e12)) throw new TermsError('invalid', 'The credit limit is a number of zero or more.');
  if (t.creditLimit != null && !t.creditCurrency) throw new TermsError('invalid', 'Choose the currency of the credit limit.');
  if (t.creditCurrency != null && !(await tx.query(`SELECT 1 FROM ref_currency WHERE code = $1`, [t.creditCurrency])).rowCount) throw new TermsError('invalid', 'That currency is not known.');
  if (t.note != null && t.note.length > 1000) throw new TermsError('invalid', 'The note is too long (1,000 characters at most).');
  if (t.reviewOn != null && !/^\d{4}-\d{2}-\d{2}$/.test(t.reviewOn)) throw new TermsError('invalid', 'Give the review date as year-month-day.');
  await tx.query(
    `UPDATE customer SET terms_kind = $2, terms_days = $3, credit_limit = $4, credit_currency = $5, credit_note = $6, credit_review_on = $7 WHERE id = $1`,
    [customerId, t.kind, t.days, t.creditLimit, t.creditCurrency, t.note?.trim() || null, t.reviewOn]);
  await audit(tx, { actor, action: 'customer.terms_changed', entity: 'customer', entityId: customerId, data: { before: customerTermsOf(before), after: t } });
  return t;
}
