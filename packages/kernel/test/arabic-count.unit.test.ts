import { describe, expect, it } from 'vitest';
import { AR_NOUNS, arCount, countText, enCount, type CountedNoun } from '../src/arabic-count.ts';

const NOUNS = Object.keys(AR_NOUNS) as CountedNoun[];
const EXPECT: Record<string, { one: string; dual: string; dualNom: string; plural: string; acc: string }> = {
  day: { one: 'يوم واحد', dual: 'يومين', dualNom: 'يومان', plural: 'أيام', acc: 'يومًا' },
  hour: { one: 'ساعة واحدة', dual: 'ساعتين', dualNom: 'ساعتان', plural: 'ساعات', acc: 'ساعةً' },
  container: { one: 'حاوية واحدة', dual: 'حاويتين', dualNom: 'حاويتان', plural: 'حاويات', acc: 'حاويةً' },
  piece: { one: 'قطعة واحدة', dual: 'قطعتين', dualNom: 'قطعتان', plural: 'قطع', acc: 'قطعةً' },
  pallet: { one: 'منصة واحدة', dual: 'منصتين', dualNom: 'منصتان', plural: 'منصات', acc: 'منصةً' },
  truck: { one: 'شاحنة واحدة', dual: 'شاحنتين', dualNom: 'شاحنتان', plural: 'شاحنات', acc: 'شاحنةً' },
  partner: { one: 'شريك واحد', dual: 'شريكين', dualNom: 'شريكان', plural: 'شركاء', acc: 'شريكًا' },
};

describe('arCount', () => {
  for (const [noun, e] of Object.entries(EXPECT)) {
    it(`${noun}: 0, 1, 2, 3, 5, 10, 11, 12, 28, 100`, () => {
      const n = noun as CountedNoun;
      expect(arCount(0, n)).toBe(`0 ${e.plural}`);
      expect(arCount(1, n)).toBe(e.one);
      expect(arCount(2, n)).toBe(e.dual);
      expect(arCount(2, n, { case: 'genitive' })).toBe(e.dual);
      expect(arCount(2, n, { case: 'accusative' })).toBe(e.dual);
      expect(arCount(2, n, { case: 'nominative' })).toBe(e.dualNom);
      for (const k of [3, 5, 10]) expect(arCount(k, n)).toBe(`${k} ${e.plural}`);
      for (const k of [11, 12, 28, 100]) expect(arCount(k, n)).toBe(`${k} ${e.acc}`);
    });
  }
  it('the owner’s example: 28 days is "28 يومًا", never "أيام"', () => {
    expect(arCount(28, 'day')).toBe('28 يومًا');
    for (let n = 11; n <= 99; n++) expect(arCount(n, 'day')).not.toContain('أيام');
  });
  it('week, month, working hour and row agree too', () => {
    expect(arCount(28, 'week')).toBe('28 أسبوعًا'); expect(arCount(5, 'month')).toBe('5 أشهر'); expect(arCount(2, 'week', { case: 'nominative' })).toBe('أسبوعان');
    expect(arCount(4, 'workhour')).toBe('4 ساعات عمل'); expect(arCount(12, 'workhour')).toBe('12 ساعةَ عمل'); expect(arCount(1, 'workhour')).toBe('ساعة عمل واحدة');
    expect(arCount(11, 'row')).toContain('صف'); expect(arCount(1, 'reminder')).toBe('تذكير واحد');
  });
  it('keeps the Western digits the product already writes', () => { expect(arCount(28, 'day')).toMatch(/^[0-9]+ /); expect(arCount(28, 'day')).not.toMatch(/[٠-٩]/); });
  it('negative, NaN, infinity and fractions return the number and the plural and never throw', () => {
    for (const noun of NOUNS) {
      expect(() => arCount(-3, noun)).not.toThrow();
      expect(arCount(-3, noun)).toBe(`-3 ${AR_NOUNS[noun].plural}`);
      expect(arCount(Number.NaN, noun)).toBe(`0 ${AR_NOUNS[noun].plural}`);
      expect(arCount(Number.POSITIVE_INFINITY, noun)).toBe(`0 ${AR_NOUNS[noun].plural}`);
      expect(arCount(1.5, noun)).toBe(`1.5 ${AR_NOUNS[noun].plural}`);
    }
    expect(arCount(3, 'nonsense' as never)).toBe('3');
  });
  it('every noun in the table has all its forms', () => {
    for (const noun of NOUNS) for (const v of [AR_NOUNS[noun].one, AR_NOUNS[noun].dualNom, AR_NOUNS[noun].dualGen, AR_NOUNS[noun].plural, AR_NOUNS[noun].acc]) expect(v).toMatch(/[ء-ي]/);
  });
});

describe('English side', () => {
  it('1 day, 2 days, 28 days; never "1 days"', () => {
    expect(enCount(1, 'day')).toBe('1 day'); expect(enCount(2, 'day')).toBe('2 days'); expect(enCount(28, 'day')).toBe('28 days'); expect(enCount(0, 'day')).toBe('0 days');
    expect(enCount(1, 'workhour')).toBe('1 working hour'); expect(enCount(1, 'reminder')).toBe('1 reminder');
    expect(countText(28, 'day', 'ar')).toBe('28 يومًا'); expect(countText(28, 'day', 'en')).toBe('28 days');
  });
});
