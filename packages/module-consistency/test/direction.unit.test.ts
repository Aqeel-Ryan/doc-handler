import { describe, expect, it } from 'vitest';
import type { LayoutDoc } from '@marsa/kernel';
import { decideDirection, findSellerVat, normaliseVat } from '../src/extract/direction.ts';

const layoutOf = (lines: string[]): LayoutDoc => ({ pages: [{ page: 1, width: 1, height: 1, blocks: lines.map((text, i) => ({ id: `b${i}`, page: 1, text, bbox: { x0: 0, y0: i / 100, x1: 1, y1: i / 100 + 0.005 } })) }], pageCount: 1, source: 'pdf-text', provider: 'test' } as unknown as LayoutDoc);
const OWN = [normaliseVat('311111111111113')];

describe('the seller’s VAT number', () => {
  it('is the first one printed outside the buyer’s part', () => {
    expect(findSellerVat(layoutOf(['TAX INVOICE', 'GULF CLEARANCE SERVICES CO', 'VAT No 300000000000003', 'Bill to', 'DEMO FORWARDER CO', 'Customer VAT No', '311111111111113']), null)).toMatchObject({ vat: '300000000000003', from: 'text' });
  });
  it('is not the buyer’s, even when the buyer’s comes first or the label and the number are in two blocks', () => {
    expect(findSellerVat(layoutOf(['Bill to DEMO FORWARDER CO VAT No 311111111111113', 'Issued by', 'OTHER CO', 'VAT No', '300000000000003']), null).vat).toBe('300000000000003');
    expect(findSellerVat(layoutOf(['Bill to', 'DEMO FORWARDER CO', 'Customer VAT No', '311111111111113']), null).vat).toBeNull();
  });
  it('reads Arabic labels and Arabic-Indic digits, a spaced number and a country prefix', () => {
    expect(findSellerVat(layoutOf(['الرقم الضريبي ٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣']), null).vat).toBe('300000000000003');
    expect(findSellerVat(layoutOf(['VAT Reg: AE 1002 3456 7890 003']), null).vat).toBe('AE100234567890003');
    expect(findSellerVat(layoutOf(['Invoice No 12345678901', 'Phone 0097444123456']), null).vat).toBeNull();
  });
  it('is the QR’s when the page has one, whatever the text says', () => {
    expect(findSellerVat(layoutOf(['VAT No 399999999999993']), '300000000000003')).toMatchObject({ vat: '300000000000003', from: 'qr' });
  });
});

describe('the direction', () => {
  const s = (vat: string | null) => ({ vat, from: vat ? 'text' as const : null, shown: vat, found: vat ? 1 : 0 });
  it('own number: our own invoice; another number: a supplier’s; the reason is in words', () => {
    expect(decideDirection(s('311111111111113'), OWN)).toMatchObject({ outcome: 'own', reason: expect.stringMatching(/one of the company.s own/) });
    expect(decideDirection(s('300000000000003'), OWN)).toMatchObject({ outcome: 'supplier', reason: expect.stringMatching(/not one of the company.s own/) });
  });
  it('no number, or no own numbers to compare with: unconfirmed, never a guess', () => {
    expect(decideDirection(s(null), OWN).outcome).toBe('unconfirmed');
    expect(decideDirection(s('300000000000003'), []).outcome).toBe('unconfirmed');
  });
});
