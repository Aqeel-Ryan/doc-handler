import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localizeReason, missingQuantityText, reasonLink, reasonText, REASON_CODES, WORDS_AS_STORED_CODES } from '../src/reasons.ts';

/** One sample of params per code: enough for the sentence to be complete. */
const SAMPLE: Record<string, { params: Record<string, string>; en: RegExp; ar: RegExp; has: string[] }> = {
  part_missing: { params: { component: 'destination', incoterm: 'CIF' }, en: /Nobody priced the destination charges, and under CIF it is ours to pay\. No tariff line matches/, ar: /لم يسعّر أحد رسوم الوجهة/, has: ['CIF'] },
  dest_charges_ask: { params: { dest: 'Hamad' }, en: /does not say whether destination charges at Hamad are included: say which when you choose it\./, ar: /رسوم الوجهة في Hamad/, has: ['Hamad'] },
  stop_charges_excluded: { params: { at: 'Jebel Ali' }, en: /The partner says the destination charges at Jebel Ali, where its rate stops, are not included\./, ar: /رسوم الوجهة في Jebel Ali/, has: ['Jebel Ali'] },
  dest_words_differ: { params: { component: 'destination' }, en: /The partner’s words on the destination charges differ/, ar: /تختلف عبارات الشريك عن رسوم الوجهة/, has: [] },
  no_rate: { params: { from: 'EUR', to: 'QAR', component: 'freight' }, en: /No exchange rate from EUR to QAR.*Add the rate on the Exchange rates page\./, ar: /لا يوجد سعر صرف من EUR إلى QAR.*صفحة أسعار الصرف/, has: ['EUR', 'QAR'] },
  freight_unpriced: { params: {}, en: /The freight cannot be priced/, ar: /لا يمكن تسعير الشحن/, has: [] },
  ask_what_to_price: { params: {}, en: /Under EXW/, ar: /EXW/, has: [] },
  stops_short: { params: { stops: 'Dammam', dest: 'Doha' }, en: /stops at Dammam, short of Doha/, ar: /ينتهي السعر عند Dammam، قبل Doha/, has: ['Dammam', 'Doha'] },
  expired: { params: { date: '2026-11-01' }, en: /expired on 2026-11-01/, ar: /2026-11-01/, has: ['2026-11-01'] },
  leaves_early: { params: { etd: '2026-11-01', ready: '2026-11-09' }, en: /leaves on 2026-11-01.*ready on 2026-11-09/, ar: /2026-11-01.*2026-11-09/, has: ['2026-11-01', '2026-11-09'] },
  arrives_late: { params: { arrival: '2026-12-10', needed: '2026-12-01' }, en: /arrives about 2026-12-10, after the 2026-12-01/, ar: /2026-12-10.*2026-12-01/, has: ['2026-12-10', '2026-12-01'] },
  via_hub_direct_only: { params: { port: 'Jebel Ali' }, en: /via Jebel Ali/, ar: /Jebel Ali/, has: ['Jebel Ali'] },
  routing_not_stated: { params: {}, en: /did not say whether it is direct/, ar: /لم يذكر الشريك/, has: [] },
  sender_warning: { params: { warning: 'subject to space' }, en: /Its sender warns about it \(“subject to space”\)/, ar: /subject to space/, has: ['subject to space'] },
  dearer: { params: { currency: 'USD', amount: '120.00' }, en: /Dearer by USD 120\.00\./, ar: /USD 120\.00/, has: ['120.00'] },
  longer_transit: { params: {}, en: /Lowest price option, with a longer or unstated transit/, ar: /أقل سعر.*مدة عبور/, has: [] },
  same_as_suggestion: { params: {}, en: /same price and transit time as the Lowest price option/, ar: /أقل سعر/, has: [] },
  qty_not_stated: { params: {}, en: /never marked Lowest price until the quantity is entered/, ar: /أقل سعر/, has: [] },
  no_suggestion: { params: {}, en: /No option is marked Lowest price/, ar: /أقل سعر/, has: [] },
  lowest_price: { params: {}, en: /^Lowest price$/, ar: /^أقل سعر$/, has: [] },
  lowest_price_unconfirmed: { params: {}, en: /^Lowest price, coverage not confirmed$/, ar: /^أقل سعر، التغطية غير مؤكدة$/, has: [] },
  coverage_not_stated: { params: {}, en: /Coverage not stated/, ar: /التغطية غير مذكورة/, has: [] },
  low_certainty: { params: {}, en: /low certainty/, ar: /ثقة منخفضة/, has: [] },
  fx_stale: { params: { pairs: 'USD>QAR', max_age_days: '7', age_days: '12', oldest_as_of: '2026-11-22' }, en: /Exchange rate USD to QAR is 12 days old \(limit 7\)/, ar: /من USD إلى QAR مضى عليه 12 يومًا/, has: ['USD', 'QAR'] },
  capped: { params: { max: '12', left: '3' }, en: /Only 12 partner quotes are compared.*3 older ones/, ar: /12.*3/, has: ['12', '3'] },
  no_quotes: { params: {}, en: /No partner has sent a price/, ar: /لم يرسل أي شريك/, has: [] },
  charge_qty_missing: { params: { label: 'THC', what: 'container_count' }, en: /THC: the RFQ has no container count, so this charge is not worked out: ask the customer or enter it\./, ar: /لا يذكر الطلب عدد الحاويات/, has: ['THC'] },
  join_fee_twice: { params: { fee: 'thc', at: 'Jebel Ali' }, en: /Both partners list “thc” at Jebel Ali, where the two lanes join: both are in the price, so check it is not billed twice\./, ar: /يذكر الشريكان كلاهما/, has: ['thc', 'Jebel Ali'] },
  lcl_minimum: { params: { label: 'CFS', wm: '0.4' }, en: /CFS: charged as 1 cbm, the LCL minimum \(the cargo is 0\.4 cbm W\/M\)\./, ar: /الحد الأدنى لشحن LCL/, has: ['CFS', '0.4'] },
  image_unconfirmed: { params: {}, en: /Read from an image: confirm the figures/, ar: /قُرئ من صورة/, has: [] },
  waiting_lane: { params: { n: '5' }, en: /^5 quotes wait for a lane assignment\.$/, ar: /5 عروض أسعار بانتظار تحديد المسار/, has: ['5'] },
  lane_not_priced: { params: { lane: '2' }, en: /Nobody has priced lane 2 yet/, ar: /لم يسعّر أحد المسار 2/, has: ['2'] },
  transfer_not_included: { params: {}, en: /^Transfer time between lanes is not included\.$/, ar: /مدة الانتقال بين المسارين غير مشمولة/, has: [] },
  transit_not_stated: { params: {}, en: /transit time is missing for one lane/, ar: /مدة العبور غير مذكورة لأحد المسارين/, has: [] },
  lanes_do_not_connect: { params: { arrives: '2026-12-20', departs: '2026-12-15' }, en: /Lane 2 leaves on 2026-12-15, before lane 1 arrives on 2026-12-20/, ar: /2026-12-15.*2026-12-20/, has: ['2026-12-15', '2026-12-20'] },
};

describe('reasons are written at display time from code and params', () => {
  it('every sentence code has a sample here (a new code needs its test)', () => { expect(Object.keys(SAMPLE).sort()).toEqual([...REASON_CODES].sort()); });
  it.each(Object.entries(SAMPLE))('%s: English and Arabic, params interpolated, no placeholder left', (code, s) => {
    const en = reasonText(code, s.params, 'en')!, ar = reasonText(code, s.params, 'ar')!;
    expect(en).toMatch(s.en);
    expect(ar).toMatch(s.ar);
    expect(ar).not.toBe(en);
    expect(ar).toMatch(/[؀-ۿ]/);
    for (const v of s.has) { expect(en).toContain(v); expect(ar).toContain(v); }
    for (const t of [en, ar]) expect(t).not.toMatch(/\{\w|undefined|NaN/);
  });
  it('two-lane sentences: a quote named by its lane, the capped note about options', () => {
    expect(reasonText('part_missing', { component: 'freight', leg: '2' }, 'en')).toMatch(/\(lane 2\)$/);
    expect(reasonText('part_missing', { component: 'freight', leg: '2' }, 'ar')).toMatch(/\(المسار 2\)$/);
    expect(reasonText('capped', { max: '12', left: '3', what: 'options' }, 'en')).toBe('Only 12 options are compared; 3 more were left out.');
    expect(reasonText('waiting_lane', { n: '1' }, 'en')).toBe('1 quote waits for a lane assignment.');
  });
  it('owner 2026-12-08: the missing-quantity sentence names what is missing (volume, weight, both) and says a W/M line needs both; the tariff lines in Arabic', () => {
    expect(reasonText('charge_qty_missing', { label: 'CFS', what: 'weight', basis: 'wm' }, 'en')).toBe('CFS: the RFQ has no weight, and a W/M charge needs both the volume and the weight, so this charge is not worked out: ask the customer or enter it.');
    expect(reasonText('charge_qty_missing', { label: 'CFS', what: 'volume', basis: 'wm' }, 'ar')).toContain('تحتاج إلى الحجم والوزن معاً');
    expect(reasonText('charge_qty_missing', { label: 'CFS', what: 'volume_and_weight' }, 'en')).toBe('CFS: the RFQ has no volume and no weight, so this charge is not worked out: ask the customer or enter it.');
    expect(reasonText('charge_qty_missing', { label: 'CFS', what: 'volume_and_weight' }, 'ar')).toContain('لا يذكر الطلب الحجم ولا الوزن');
    expect(reasonText('charge_qty_missing', { label: 'Fumigation', what: 'volume' }, 'en')).toBe('Fumigation: the RFQ has no volume, so this charge is not worked out: ask the customer or enter it.');
    expect(reasonText('charge_qty_missing', { label: 'Old', what: 'volume_or_weight' }, 'en')).toContain('no volume or weight');   // a note stored before the ruling still reads
    expect(reasonText('part_missing', { component: 'destination', incoterm: 'FOB', tariff: 'unpriced', lines: 'CFS (the RFQ has no weight)', lines_ar: 'CFS (لا يذكر الطلب الوزن)' }, 'ar')).toContain('CFS (لا يذكر الطلب الوزن)');
    expect(missingQuantityText('pallet_count', 'ar')).toBe('لا يذكر الطلب عدد المنصات');
  });
  it('fx_stale counts days with the Arabic number agreement and several pairs', () => {
    expect(reasonText('fx_stale', { pairs: 'USD>QAR', max_age_days: '7', age_days: '1' }, 'ar')).toContain('يوم واحد');
    expect(reasonText('fx_stale', { pairs: 'USD>QAR', max_age_days: '7', age_days: '3' }, 'ar')).toContain('3 أيام');
    expect(reasonText('fx_stale', { pairs: 'USD>QAR,EUR>USD', max_age_days: '7' }, 'en')).toBe('Exchange rates USD to QAR, EUR to USD are older than the limit of 7 days: check them.');
  });
  it('part_missing: tariff line cannot be worked out; origin and freight have no tariff sentence', () => {
    expect(reasonText('part_missing', { component: 'destination', incoterm: 'CIF', tariff: 'unpriced', lines: 'THC (no cbm)' }, 'en')).toContain('Our tariff has a line that cannot be worked out for this shipment: THC (no cbm).');
    expect(reasonText('part_missing', { component: 'origin', incoterm: 'EXW' }, 'en')).toBe('Nobody priced the origin charges, and under EXW it is ours to pay.');
  });
  it('no_rate says "Add the rate on the Exchange rates page" (never "in Settings") and links to /exchange-rates', () => {
    for (const l of ['en', 'ar'] as const) {
      const t = reasonText('no_rate', { from: 'EUR', to: 'QAR', component: 'freight' }, l)!;
      expect(t).not.toMatch(/Settings|الإعدادات/);
      const link = reasonLink('no_rate', l)!;
      expect(link.href).toBe('/exchange-rates');
      expect(t).toContain(link.label);
    }
    expect(reasonLink('dearer', 'en')).toBeNull();
  });
  it('an unknown code (an old row) falls back to the stored text; a known one wins over it', () => {
    expect(reasonText('made_up_code', {}, 'en')).toBeNull();
    expect(localizeReason({ code: 'made_up_code', text: 'Stored sentence.', params: {} }, 'ar').text).toBe('Stored sentence.');
    expect(localizeReason({ code: 'expired', text: 'The quote expired on 2026-11-01.', params: { date: '2026-11-01' } }, 'ar').text).toMatch(/2026-11-01/);
    expect(localizeReason({ code: 'sender_warning', text: 'subject to space', params: {} }, 'en').text).toBe('subject to space');
  });
  it('every code the compare, tariff, fx and quotation code stores is known here or is the partner’s own words', () => {
    const files = ['compare/build.ts', 'compare/components.ts', 'fx/convert.ts', 'service/compare.ts'];
    const found = new Set<string>();
    for (const f of files) for (const m of readFileSync(resolve(import.meta.dirname, '../src', f), 'utf8').matchAll(/\bcode: '([a-z_]+)'/g)) found.add(m[1]!);
    const known = new Set([...REASON_CODES, ...WORDS_AS_STORED_CODES]);
    expect([...found].filter((c) => !known.has(c))).toEqual([]);
  });
});
