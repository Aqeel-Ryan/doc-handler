// The Arabic vocabulary of the check (docs/records/ARABIC-GROUNDING.md): kept when the sentence states it, dropped when it does not.
import { describe, expect, it } from 'vitest';
import { arabicContainerTypes, arabicDaysStated, arabicModeStated, countWordsIn, datesIn, groundModel, type ModelEnquiry } from '../src/index.ts';

const today = new Date('2026-12-01T00:00:00Z');
const BASE = { is_enquiry: true, customer_name: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0, weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'unsure', unsure_fields: [] } as ModelEnquiry;
const g = (o: Partial<ModelEnquiry>, text: string) => groundModel({ ...BASE, ...o }, text, today);

describe('modes', () => {
  it.each([
    ['FCL', 'أحتاج حاويتين من شنغهاي'], ['FCL', 'كونتينر واحد'], ['AIR', 'الشحنة بالجو'], ['AIR', 'نريد شحنها جوًا'], ['LCL', 'خدمة تجميع'], ['LTL', 'خدمة تجميع'],
    ['FTL', 'نحتاج تريلا'], ['FTL', 'برادة من الرياض'], ['LTL', '4 طبليات'], ['LTL', 'منصتين'],
  ] as const)('%s is stated by "%s"', (mode, text) => { expect(g({ mode }, text).mode).toBe(mode); });
  it.each([
    ['FCL', 'شحن بحري'], ['LCL', 'نشحن بحرا'], ['FTL', 'شحن بري'], ['LTL', 'نقل بري'], ['AIR', 'جواز السفر'], ['AIR', 'جواب سريع'], ['FTL', 'برادة حديد'], ['FCL', 'شحنة من شنغهاي'],
  ] as const)('%s is not stated by "%s"', (mode, text) => { expect(arabicModeStated(mode, text)).toBe(false); });
});

describe('equipment', () => {
  it.each([
    ['40HC', 'حاويتين 40 هاي كيوب'], ['40HC', 'حاوية ٤٠ قدم هاي كيوب'], ['40RF', 'حاوية مبردة 40 قدم'], ['20RF', 'حاوية 20 قدم مبردة'], ['20GP', 'حاوية 20 قدم ستاندرد'], ['40OT', 'حاوية 40 قدم مفتوحة السقف'],
  ])('%s is stated by "%s"', (type, text) => { expect([...arabicContainerTypes(text)]).toContain(type); expect(g({ container_type: type }, text).containerType).toBe(type); });
  it.each(['حاوية 40 قدم', 'حاوية مبردة', 'هاي كيوب', 'بضاعة 40 طن مبردة', 'حاوية 400 هاي كيوب'])('no type is stated by "%s"', (text) => { expect(arabicContainerTypes(text).size).toBe(0); });
});

describe('counts', () => {
  it('a dual states two of its own noun', () => {
    expect(g({ container_count: 2 }, 'حاويتين').containerCount).toBe(2);
    expect(g({ container_count: 2 }, 'وحاويتان').containerCount).toBe(2);
    expect(g({ trucks: 2 }, 'شاحنتين').trucks).toBe(2);
    expect(g({ pallets: 2 }, 'طبليتين').pallets).toBe(2);
    expect(g({ trucks: 2 }, 'حاويتين').trucks).toBeUndefined();
  });
  it.each([['ثلاث حاويات', 3], ['اربع حاويات', 4], ['حاويتين اثنتين', 2], ['ثماني حاويات', 8], ['احد عشر حاوية', 11], ['اثنا عشر حاوية', 12]] as const)('"%s" states %i', (text, n) => { expect([...countWordsIn(text)]).toContain(n); });
  it.each(['حاويات', 'يوم الاثنين', 'الأربعاء', 'خمسين طن', 'خمسة وعشرين', 'ثلاثمائة'])('"%s" states no number', (text) => { expect(countWordsIn(text).size).toBe(0); });
  it('a teen is not its parts', () => { expect([...countWordsIn('خمسة عشر')]).toEqual([]); });
  it('days', () => { expect([...arabicDaysStated('مدة الوصول يومان')]).toEqual([2]); expect([...arabicDaysStated('خلال خمسة أيام')]).toEqual([5]); expect(arabicDaysStated('خلال أسبوعين').size).toBe(0); expect(arabicDaysStated('خلال أيام').size).toBe(0); });
});

describe('dates', () => {
  it.each([
    ['جاهزة 20 ديسمبر', '2026-12-20'], ['جاهزة ٢٠ كانون الأول', '2026-12-20'], ['في 5 كانون الثاني', '2027-01-05'], ['1 شباط 2027', '2027-02-01'], ['١٥ آذار', '2027-03-15'], ['10 نيسان', '2027-04-10'],
    ['3 أيار', '2027-05-03'], ['7 حزيران', '2027-06-07'], ['7 تموز', '2027-07-07'], ['9 آب', '2027-08-09'], ['9 أيلول', '2027-09-09'], ['2 تشرين الأول', '2027-10-02'], ['2 تشرين الثاني', '2027-11-02'],
    ['31 من شهر أغسطس 2027', '2027-08-31'], ['نهاية شهر ديسمبر', '2026-12-31'],
  ])('"%s" is %s', (text, iso) => { expect([...datesIn(text, today)]).toContain(iso); });
  it.each(['جاهزة في ديسمبر', 'خلال 20 يوما', '20 كانون', 'مارس العمل', '40 اب', 'تشرين الأول'])('"%s" states no date', (text) => { expect(datesIn(text, today).size).toBe(0); });
});
