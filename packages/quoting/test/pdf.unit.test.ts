import { describe, expect, it } from 'vitest';
import { extractText } from '@spot/filetext';
import { quoteHtml, type QuotePdfData } from '../src/pdf/html.ts';
import { chromePath, pdfEngineAvailable, renderQuotePdf, closePdfEngine } from '../src/pdf/render.ts';

// The data the PDF is made from has no field for cost, margin, partners or option internals. These strings are the ones a leak would show up as.
const SECRETS = ['COSTMARK-9871', 'MARGINMARK-12.75', 'Quetzalcoatl Shipping Partner', 'RATESHEET-X77'];
const data = (over: Partial<QuotePdfData> = {}): QuotePdfData => ({
  language: 'both', brand: { name: 'Gulf Forwarding Co', nameAr: 'الخليج للشحن', color: '#0b5d66', contact: 'Doha, Qatar', termsEn: null, termsAr: null, logo: null },
  reference: 'RFQ-2026-0042', version: 1, date: '2026-11-12', validUntil: '2026-11-19', currency: 'USD', total: 1120, customer: 'Zebrafinch Trading Company', exclusions: [],
  legs: [{ mode: 'FCL', origin: 'Shanghai', destination: 'Hamad Port', equipment: '2 x 40HC', routing: 'via_hub' }],
  cargo: { goods: 'ceramic tiles', weight: '24,000 kg', volume: '30 cbm', incoterm: 'FOB', readyDate: '2026-12-20', transitDays: 20 }, ...over,
});

describe('the quotation page', () => {
  it('shows the sell price, the customer, the lane, the cargo, the Incoterm, the validity and the reference, in every language', () => {
    for (const language of ['en', 'ar', 'both'] as const) {
      const h = quoteHtml(data({ language }));
      for (const s of ['USD 1,120.00', 'Zebrafinch Trading Company', 'Shanghai', 'Hamad Port', 'ceramic tiles', 'FOB', '2026-11-19', 'RFQ-2026-0042', '2 x 40HC']) expect(h, `${language} ${s}`).toContain(s);
      expect(h).toContain(language === 'ar' ? 'dir="rtl"' : 'dir="ltr"');
    }
    expect(quoteHtml(data({ language: 'ar' }))).toContain('عرض سعر');
  });
  it('routing shows only as Direct or Via transshipment, and only when ticked (the leg carries null when it is not)', () => {
    expect(quoteHtml(data())).toContain('Via transshipment');
    expect(quoteHtml(data({ legs: [{ mode: 'FCL', origin: 'A', destination: 'B', equipment: null, routing: 'direct' }] }))).toContain('>Direct<');
    expect(quoteHtml(data({ legs: [{ mode: 'FCL', origin: 'A', destination: 'B', equipment: null, routing: null }] }))).not.toMatch(/Direct|transshipment/);
  });
  it('a quotation of two legs is a list of legs (the layout is ready)', () => {
    const h = quoteHtml(data({ legs: [{ mode: 'FCL', origin: 'A', destination: 'B', equipment: null, routing: null }, { mode: 'FTL', origin: 'B', destination: 'C', equipment: null, routing: null }] }));
    expect(h).toContain('Service 1'); expect(h).toContain('Service 2');
  });
  it('holds nothing about cost, margin or partners, and nothing about payment terms or sanctions', () => {
    const h = quoteHtml(data()).replace(/<style>[\s\S]*<\/style>/, '');   // the CSS has its own 'margin'
    for (const s of SECRETS) expect(h).not.toContain(s);
    expect(h).not.toMatch(/sanction|screen|payment terms|margin|\bcost\b/i);
  });
});

const chrome = chromePath();
describe('the PDF file (needs Chromium: set PDF_CHROME_PATH, or install Chrome)', async () => {
  const available = chrome ? await pdfEngineAvailable() : false;
  const run = available ? it : it.skip;
  if (!available) it('skipped: no Chromium found (set PDF_CHROME_PATH to a Chrome or Chromium program)', () => undefined);
  for (const language of ['en', 'ar', 'both'] as const) {
    run(`${language}: renders a PDF whose text has the sell price and the facts, and none of the cost, margin or partner strings`, async () => {
      const bytes = await renderQuotePdf(data({ language }));
      expect(Buffer.from(bytes.subarray(0, 4)).toString()).toBe('%PDF');
      const t = await extractText({ filename: 'q.pdf', mime: 'application/pdf', bytes });
      const text = (t as { text?: string }).text ?? '';
      expect(text).toContain('1,120.00');
      expect(text).toContain('RFQ-2026-0042');
      expect(text).toContain('Trading Company');
      for (const s of SECRETS) expect(text).not.toContain(s);
      expect(text).not.toMatch(/sanction/i);
    }, 60_000);
  }
  run('closes the browser', async () => { await closePdfEngine(); });
});

describe('what the price does not include is stated, in each language, and nothing unpriced is claimed', () => {
  const dest = [{ en: 'Destination charges not included', ar: 'رسوم الوجهة غير مشمولة' }];
  const both = [{ en: 'Origin charges not included', ar: 'رسوم المنشأ غير مشمولة' }, ...dest];
  it('English, Arabic and both say the exclusion; a complete quotation has no exclusion section', () => {
    expect(quoteHtml(data({ language: 'en', exclusions: dest }))).toContain('Destination charges not included');
    expect(quoteHtml(data({ language: 'en', exclusions: dest }))).not.toContain('رسوم الوجهة');
    expect(quoteHtml(data({ language: 'ar', exclusions: dest }))).toContain('رسوم الوجهة غير مشمولة');
    expect(quoteHtml(data({ language: 'ar', exclusions: dest }))).not.toContain('Destination charges not included');
    const b = quoteHtml(data({ language: 'both', exclusions: both }));
    for (const t of ['Origin charges not included', 'Destination charges not included', 'رسوم المنشأ غير مشمولة', 'رسوم الوجهة غير مشمولة']) expect(b).toContain(t);
    expect(quoteHtml(data({ exclusions: [] }))).not.toContain('not included');
  });
  it('the page never says "included" about a component, whatever the exclusions (the words of the page, without markup and style)', () => {
    const words = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/not included/gi, ' ').replace(/غير مشمول[ةه]?/g, ' ');
    for (const ex of [[], dest, both]) for (const language of ['en', 'ar', 'both'] as const) expect(words(quoteHtml(data({ language, exclusions: ex })))).not.toMatch(/\bincluded\b|\bincludes\b|\bincluding\b|\binclusive\b|شامل|مشمول/);
  });
});
