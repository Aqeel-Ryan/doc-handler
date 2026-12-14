// Owner, 14 Dec 2026 (decision 82): the shipment table and the coordinator's own words are on the quotation page, escaped, and absent when not set.
import { describe, expect, it } from 'vitest';
import { quoteHtml, type QuotePdfData } from '../src/pdf/html.ts';

const base: QuotePdfData = {
  language: 'en', brand: { name: 'Co', nameAr: null, color: null, contact: null, termsEn: null, termsAr: null, logo: null }, reference: 'RFQ-1', version: 1, date: '2026-12-14', validUntil: '2026-12-28', currency: 'QAR', total: 1000,
  customer: 'Customer', exclusions: [], legs: [{ mode: 'LCL', origin: 'Busan', destination: 'Hamad', equipment: null, routing: null }],
  cargo: { goods: 'tiles', weight: '171 kg', volume: '2.14 cbm', incoterm: 'FOB', readyDate: null, transitDays: null },
};

describe('the quotation page (decision 82)', () => {
  it('shows the countries, the port of loading, the chargeable figure, stackability and the words', () => {
    const html = quoteHtml({ ...base, shipment: { fromCountry: 'South Korea', toCountry: 'Qatar', chargeable: '2.14 cbm', stackable: false }, words: { priceNote: 'Including <DO>', conditions: 'Overlength applies.', excluded: 'Insurance.', note: 'Rate may differ.', closing: 'We await you.' } });
    for (const s of ['South Korea', 'Port of loading', 'Busan', 'Hamad, Qatar', 'Chargeable', 'Non-stackable', 'Including &lt;DO&gt;', 'Overlength applies.', 'Insurance.', 'Rate may differ.', 'We await you.']) expect(html, s).toContain(s);
  });
  it('shows none of it when nothing is known or written', () => {
    const html = quoteHtml(base);
    for (const s of ['Port of loading', 'Chargeable', 'Stackable', 'data-testid="conditions"']) expect(html, s).not.toContain(s);
  });
});
