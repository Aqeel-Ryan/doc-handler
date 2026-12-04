import { describe, expect, it } from 'vitest';
import { countText } from '@spot/kernel';
import { quoteHtml, type QuotePdfData } from '../src/pdf/html.ts';
import { daysBetweenIso } from '../src/quotation/price-format.ts';
import { reasonText } from '../src/reasons.ts';
import { renderTemplate } from '../src/quotation/templates.ts';

const data = (transitDays: number, language: 'en' | 'ar' | 'both' = 'ar'): QuotePdfData => ({
  language, brand: { name: 'Gulf Forwarding Co', nameAr: 'الخليج للشحن', color: '#0b5d66', contact: null, termsEn: null, termsAr: null, logo: null },
  reference: 'RFQ-1', version: 1, date: '2026-12-03', validUntil: '2026-12-10', currency: 'USD', total: 1120, customer: 'Zebrafinch Trading', exclusions: [],
  legs: [{ mode: 'LTL', origin: 'A', destination: 'B', equipment: '5 pallets', equipmentAr: '5 منصات', routing: null }],
  cargo: { goods: 'tiles', weight: null, volume: null, incoterm: 'FOB', readyDate: null, transitDays },
});
const FORMS: Array<[number, string, string]> = [[1, 'يوم واحد', '1 day'], [2, 'يومين', '2 days'], [5, '5 أيام', '5 days'], [11, '11 يومًا', '11 days'], [28, '28 يومًا', '28 days']];

describe('the Arabic quotation page agrees the transit time with its noun', () => {
  for (const [n, ar, en] of FORMS) {
    it(`${n} day(s)`, () => {
      const h = quoteHtml(data(n, 'ar'));
      expect(h).toContain(ar);
      if (n >= 11) expect(h).not.toContain(`${n} أيام`);
      expect(h).not.toMatch(new RegExp(`${n} (?:يوم|يومان)\\b`));
      expect(quoteHtml(data(n, 'en'))).toContain(`>${en}<`);
      const both = quoteHtml(data(n, 'both')); expect(both).toContain(ar); expect(both).toContain(en);
    });
  }
  it('the equipment line is written in Arabic when it differs, with its own agreement', () => { expect(quoteHtml(data(5, 'ar'))).toContain('5 منصات'); });
});

describe('the default quotation email states the validity in days, in the right form', () => {
  const vars = (days: number, l: 'en' | 'ar') => ({ customer_name: 'X', reference: 'RFQ-1', route: 'A → B', price: 'USD 1,120.00', valid_until: '10 Dec 2026', valid_days: countText(days, 'day', l), signature: 'S', company_name: 'C', exclusions: '' });
  for (const [n, ar, en] of FORMS) {
    it(`${n} day(s)`, () => {
      const a = renderTemplate('quotation', 'ar', vars(n, 'ar')).body, e = renderTemplate('quotation', 'en', vars(n, 'en')).body;
      expect(a).toContain(`ساري حتى: 10 Dec 2026 (${ar})`);
      expect(e).toContain(`Valid until: 10 Dec 2026 (${en})`);
      if (n >= 11) expect(a).not.toContain('أيام');
    });
  }
  it('days between two dates', () => { expect(daysBetweenIso('2026-12-03', '2026-12-10')).toBe(7); expect(daysBetweenIso('2026-12-10', '2026-12-03')).toBe(0); });
});

describe('quotes and options are counted with their own noun (the capped and waiting notes)', () => {
  // n, quote (nominative / genitive), option (nominative / genitive)
  const NOUNS: Array<[number, string, string, string, string]> = [
    [1, 'عرض سعر واحد', 'عرض سعر واحد', 'خيار واحد', 'خيار واحد'],
    [2, 'عرضا سعر', 'عرضَي سعر', 'خياران', 'خيارين'],
    [5, '5 عروض أسعار', '5 عروض أسعار', '5 خيارات', '5 خيارات'],
    [11, '11 عرضَ سعر', '11 عرضَ سعر', '11 خيارًا', '11 خيارًا'],
    [28, '28 عرضَ سعر', '28 عرضَ سعر', '28 خيارًا', '28 خيارًا'],
  ];
  it.each(NOUNS)('%i', (n, qNom, qGen, oNom, oGen) => {
    expect(countText(n, 'quote', 'ar', { case: 'nominative' })).toBe(qNom);
    expect(countText(n, 'quote', 'ar')).toBe(qGen);
    expect(countText(n, 'option', 'ar', { case: 'nominative' })).toBe(oNom);
    expect(countText(n, 'option', 'ar')).toBe(oGen);
    expect(countText(n, 'quote', 'en')).toBe(`${n} ${n === 1 ? 'quote' : 'quotes'}`);
    expect(countText(n, 'option', 'en')).toBe(`${n} ${n === 1 ? 'option' : 'options'}`);
    expect(reasonText('waiting_lane', { n: String(n) }, 'ar')).toBe(`${qNom} بانتظار تحديد المسار.`);
    expect(reasonText('capped', { max: '28', left: String(n), what: 'options' }, 'ar')).toBe(`تقتصر المقارنة على 28 خيارًا؛ واستُبعد ${oNom}.`);
    expect(reasonText('capped', { max: '28', left: String(n) }, 'ar')).toBe(`تقتصر المقارنة على 28 عرضَ سعر من الشركاء (الأحدث)، واستُبعد من الأقدم ${qNom}.`);
  });
});
