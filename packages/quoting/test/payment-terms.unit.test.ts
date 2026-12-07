import { describe, expect, it } from 'vitest';
import { allowedDays, customerCap, TERMS_NOT_CHOSEN, termsLine, termsText, validateTerms, type TermsPolicy } from '../src/quotation/terms.ts';
import { quoteHtml, type QuotePdfData } from '../src/pdf/html.ts';
import { ALLOWED_PLACEHOLDERS, defaultTemplate, renderTemplate, validateTemplate } from '../src/quotation/templates.ts';

const policy = (o: Omit<Partial<TermsPolicy>, 'customer'> & { customer?: Partial<TermsPolicy['customer']> } = {}): TermsPolicy => ({
  enabled: true, standardDays: [0, 7, 15, 30, 45, 60], maxDays: 0, ...o,
  customer: { id: 'c', kind: null, days: null, limit: null, limitCurrency: null, ...(o.customer ?? {}) },
});

describe('payment terms: the policy', () => {
  it('switched off, a terms object is refused in plain words; none is always fine', () => {
    expect(() => validateTerms({ kind: 'advance' }, policy({ enabled: false }))).toThrow(/Payment terms are switched off/);
    expect(validateTerms(null, policy({ enabled: false }))).toBeNull();
    expect(validateTerms(undefined, policy({ enabled: false }))).toBeNull();   // switched off: nothing changes, nothing is asked
  });
  it('switched on, nothing chosen is refused; No payment terms (null) is an explicit choice (decision 55)', () => {
    expect(() => validateTerms(undefined, policy())).toThrow(TERMS_NOT_CHOSEN);
    expect(validateTerms(null, policy())).toBeNull();
  });
  it('advance and on delivery need nothing else; days belong to credit only', () => {
    expect(validateTerms({ kind: 'advance' }, policy())).toEqual({ kind: 'advance' });
    expect(validateTerms({ kind: 'on_delivery' }, policy())).toEqual({ kind: 'on_delivery' });
    expect(() => validateTerms({ kind: 'on_delivery', days: 30 }, policy())).toThrow(/Only credit/);
    expect(() => validateTerms({ kind: 'cash' }, policy())).toThrow(/Choose payment terms/);
    expect(() => validateTerms({ kind: 'credit' }, policy())).toThrow(/number of days/);
    expect(() => validateTerms({ kind: 'credit', days: 0 }, policy())).toThrow(/number of days/);
    expect(() => validateTerms({ kind: 'credit', days: 10.5 }, policy())).toThrow(/number of days/);
  });
  it('credit is held to the customer’s days, or the company’s most when they have none (default 0 refuses all credit)', () => {
    expect(() => validateTerms({ kind: 'credit', days: 7 }, policy())).toThrow(/The Owner sets the days this customer may have on the customer record/);
    expect(customerCap(policy())).toBe(0);
    expect(allowedDays(policy())).toEqual([]);
    expect(validateTerms({ kind: 'credit', days: 15 }, policy({ maxDays: 15 }))).toEqual({ kind: 'credit', days: 15 });
    expect(() => validateTerms({ kind: 'credit', days: 30 }, policy({ maxDays: 15 }))).toThrow(/Owner sets/);
    // the customer's own days win over the company's most (up or down)
    const c = policy({ maxDays: 15, customer: { kind: 'credit', days: 45 } });
    expect(allowedDays(c)).toEqual([7, 15, 30, 45]);
    expect(validateTerms({ kind: 'credit', days: 45 }, c)).toEqual({ kind: 'credit', days: 45 });
    expect(() => validateTerms({ kind: 'credit', days: 60 }, c)).toThrow(/Owner sets/);
    expect(() => validateTerms({ kind: 'credit', days: 7 }, policy({ maxDays: 15, customer: { kind: 'credit', days: 5 } }))).toThrow(/Owner sets/);
  });
  it('the days must be in the standard list', () => {
    expect(() => validateTerms({ kind: 'credit', days: 20 }, policy({ customer: { kind: 'credit', days: 60 } }))).toThrow(/standard payment terms/);
    expect(validateTerms({ kind: 'credit', days: 30 }, policy({ standardDays: [30], customer: { kind: 'credit', days: 60 } }))).toEqual({ kind: 'credit', days: 30 });
  });
});

describe('payment terms: the words', () => {
  it('English and Arabic, with the Arabic count agreeing with the number', () => {
    expect(termsText({ kind: 'advance' }, 'en')).toBe('Payment in advance');
    expect(termsText({ kind: 'on_delivery' }, 'en')).toBe('Payment on delivery');
    expect(termsText({ kind: 'credit', days: 30 }, 'en')).toBe('Payment within 30 days');
    expect(termsText({ kind: 'credit', days: 1 }, 'en')).toBe('Payment within 1 day');
    expect(termsText({ kind: 'advance' }, 'ar')).toBe('الدفع مقدماً');
    expect(termsText({ kind: 'on_delivery' }, 'ar')).toBe('الدفع عند التسليم');
    expect(termsText({ kind: 'credit', days: 30 }, 'ar')).toBe('الدفع خلال 30 يومًا');
    expect(termsText({ kind: 'credit', days: 1 }, 'ar')).toBe('الدفع خلال يوم واحد');
    expect(termsText({ kind: 'credit', days: 7 }, 'ar')).toContain('7 أيام');
    expect(termsLine({ kind: 'credit', days: 45 }, 'en')).toBe('Payment terms: Payment within 45 days');
    expect(termsLine({ kind: 'credit', days: 45 }, 'ar')).toBe('شروط الدفع: الدفع خلال 45 يومًا');
  });
  it('the mail template carries {{payment_terms}}: empty when none, a line when stated', () => {
    expect(ALLOWED_PLACEHOLDERS.quotation).toContain('payment_terms');
    expect(() => validateTemplate('quotation', { subject: 's {{reference}}', body: 'x {{payment_terms}}' })).not.toThrow();
    expect(() => validateTemplate('partner_request', { subject: 's', body: 'x {{payment_terms}}' })).toThrow(/not a placeholder/);
    const base = { customer_name: 'A', reference: 'R', route: 'X to Y', price: 'USD 1.00', valid_until: '1 Jan 2027', valid_days: '7 days', signature: 'S', legs: '', exclusions: '' };
    expect(renderTemplate('quotation', 'en', { ...base, payment_terms: '' }).body).not.toMatch(/payment/i);
    expect(renderTemplate('quotation', 'en', { ...base, payment_terms: 'Payment terms: Payment in advance' }).body).toContain('Payment terms: Payment in advance');
    expect(defaultTemplate('quotation', 'ar').body).toContain('{{payment_terms}}');
  });
});

describe('payment terms: the markup never moves because of credit (decision 54)', () => {
  it('the credit-cost uplift is gone from the terms module', async () => {
    const m = await import('../src/quotation/terms.ts');
    expect('creditCostPoints' in m).toBe(false);
    expect(Object.keys(policy())).not.toContain('creditCostPctPer30');
  });
});

const data = (o: Partial<QuotePdfData> = {}): QuotePdfData => ({
  language: 'en', brand: { name: 'Gulf Co', nameAr: null, color: null, contact: null, termsEn: null, termsAr: null, logo: null }, reference: 'RFQ-1', version: 1, date: '2026-11-12', validUntil: '2026-11-19', currency: 'USD', total: 1125, customer: 'Zeb',
  exclusions: [], legs: [{ mode: 'FCL', origin: 'Shanghai', destination: 'Hamad', equipment: null, routing: null }], cargo: { goods: 'Tiles', weight: null, volume: null, incoterm: 'FOB', readyDate: null, transitDays: null }, ...o,
});
describe('payment terms: the PDF page', () => {
  it('says nothing about terms without them', () => {
    for (const language of ['en', 'ar', 'both'] as const) { const h = quoteHtml(data({ language })); expect(h).not.toContain('payment-terms'); expect(h).not.toMatch(/Payment|شروط الدفع/); }
    expect(quoteHtml(data({ terms: null }))).not.toContain('payment-terms');
  });
  it('states them in the language(s) of the quotation', () => {
    const en = quoteHtml(data({ terms: { kind: 'credit', days: 30 } }));
    expect(en).toContain('data-testid="payment-terms"'); expect(en).toContain('Payment within 30 days'); expect(en).not.toContain('الدفع');
    const ar = quoteHtml(data({ language: 'ar', terms: { kind: 'credit', days: 30 } }));
    expect(ar).toContain('الدفع خلال 30 يومًا'); expect(ar).not.toContain('Payment within');
    const both = quoteHtml(data({ language: 'both', terms: { kind: 'advance' } }));
    expect(both).toContain('Payment in advance'); expect(both).toContain('الدفع مقدماً');
    expect(quoteHtml(data({ language: 'ar', terms: { kind: 'credit', days: 1 } }))).toContain('الدفع خلال يوم واحد');
  });
});
