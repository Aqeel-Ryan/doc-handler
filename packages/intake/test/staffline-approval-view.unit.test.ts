import { describe, expect, it } from 'vitest';
import { APPROVAL_VIEW_FIELDS, approvalView, approvalWords, type ApprovalAsk } from '../src/staffline/press.ts';

// Round 5.0, the owner (9 Dec 2026): "A Manager on WhatsApp with prices allowed sees the RFQ reference, markup, selling price and credit days. Nothing else."
const ask = (o: Partial<ApprovalAsk> = {}): ApprovalAsk => ({ id: 'a1', rfqId: 'r1', reference: 'RFQ-2026-0042', kind: 'markup', markupPct: 12.5, sell: 1234.5, currency: 'USD', creditDays: 30, ...o });

describe('a Manager\'s approval view on WhatsApp (prices allowed)', () => {
  it('has exactly four fields: the RFQ reference, the markup, the selling price with its currency, the credit days', () => {
    expect(APPROVAL_VIEW_FIELDS).toEqual(['reference', 'markupPct', 'sellingPrice', 'creditDays']);
    const v = approvalView(ask());
    expect(Object.keys(v)).toEqual([...APPROVAL_VIEW_FIELDS]);
    expect(v).toEqual({ reference: 'RFQ-2026-0042', markupPct: 12.5, sellingPrice: { amount: 1234.5, currency: 'USD' }, creditDays: 30 });
  });
  it('the words carry those fields and nothing else: one line of what is asked, then markup, selling price, credit days', () => {
    expect(approvalWords(ask())).toBe('RFQ RFQ-2026-0042 asks your approval of the markup.\nMarkup: 12.5%\nSelling price: USD 1,234.50\nCredit days: 30');
    expect(approvalWords(ask({ kind: 'credit' }))).toBe('RFQ RFQ-2026-0042 asks your approval of the payment terms.\nMarkup: 12.5%\nSelling price: USD 1,234.50\nCredit days: 30');
    // a field the quotation does not have is left out, never guessed
    expect(approvalWords(ask({ creditDays: null }))).toBe('RFQ RFQ-2026-0042 asks your approval of the markup.\nMarkup: 12.5%\nSelling price: USD 1,234.50');
    expect(approvalWords(ask({ kind: 'protection_skip', markupPct: null, sell: null, currency: null, creditDays: null }))).toBe('RFQ RFQ-2026-0042 asks your approval of skipping the partner protection document.');
    expect(approvalView(ask({ currency: null })).sellingPrice).toBeNull();   // a price with no currency is not shown
  });
  it('every line of the words is one of the four fields (or the one line naming what is asked): no customer, partner, cost, route or name can appear', () => {
    for (const kind of ['markup', 'credit', 'protection_skip'] as const) {
      const lines = approvalWords(ask({ kind })).split('\n');
      expect(lines[0]).toMatch(/^RFQ RFQ-2026-0042 asks your approval of (the markup|the payment terms|skipping the partner protection document)\.$/);
      for (const l of lines.slice(1)) expect(l).toMatch(/^(Markup: [\d.]+%|Selling price: [A-Z]{3} [\d,]+\.\d{2}|Credit days: \d+)$/);
    }
  });
});
