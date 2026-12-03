import { describe, expect, it } from 'vitest';
import { ALLOWED_PLACEHOLDERS, CUSTOMER_PLACEHOLDERS, defaultTemplate, PARTNER_KINDS, renderTemplate, SAMPLE_VARS, TEMPLATE_KINDS, validateTemplate } from '../src/quotation/templates.ts';

describe('email templates', () => {
  it('every built-in text of every kind and language is valid for its own kind', () => {
    for (const kind of TEMPLATE_KINDS) for (const l of ['en', 'ar'] as const) expect(() => validateTemplate(kind, defaultTemplate(kind, l)), `${kind} ${l}`).not.toThrow();
  });
  it('an unknown placeholder is refused at save time, naming it and what may be used', () => {
    expect(() => validateTemplate('quotation', { subject: 'Hi', body: 'Dear {{customer_nam}}' })).toThrow(/\{\{customer_nam\}\}.*not a placeholder/);
    expect(() => validateTemplate('quotation', { subject: 'Hi {{price}}', body: 'ok {{ reference }}' })).not.toThrow();
    expect(() => validateTemplate('nope', { subject: 'x', body: 'y' })).toThrow(/not known/);
  });
  it('a partner-facing kind refuses every placeholder that could carry the customer', () => {
    for (const kind of PARTNER_KINDS) {
      for (const p of CUSTOMER_PLACEHOLDERS) expect(() => validateTemplate(kind, { subject: 's', body: `x {{${p}}}` }), `${kind} ${p}`).toThrow(/never sees the customer/);
      for (const allowed of ALLOWED_PLACEHOLDERS[kind]) for (const c of CUSTOMER_PLACEHOLDERS) expect(allowed).not.toBe(c);
    }
    expect(() => validateTemplate('partner_request', { subject: 'Rate {{reference}}', body: 'Route {{route}} by {{deadline}}' })).not.toThrow();
  });
  it('renders the values, drops empty ones and keeps the text tidy; the sample data fills every placeholder', () => {
    const r = renderTemplate('quotation', 'en', { customer_name: 'Ahmed', reference: 'RFQ-1', route: 'A to B', price: 'USD 5.00', valid_until: '1 Jan 2027', signature: '' });
    expect(r.subject).toBe('Quotation RFQ-1: A to B');
    expect(r.body).toContain('Dear Ahmed,');
    expect(r.body.endsWith('Kind regards,')).toBe(true);
    for (const kind of TEMPLATE_KINDS) for (const l of ['en', 'ar'] as const) expect(JSON.stringify(renderTemplate(kind, l, SAMPLE_VARS))).not.toContain('{{');
  });
});
