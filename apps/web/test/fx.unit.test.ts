import { describe, expect, it } from 'vitest';
import { dayWords, liveCheck, rateText } from '../lib/fx';
import { reasonText } from '../lib/compare';
import { translate } from '../lib/tr';

describe('exchange rate words', () => {
  it('the live check writes the rate out, and says nothing until it makes sense', () => {
    expect(liveCheck('USD', 'QAR', '3.64')).toBe('USD 1 = QAR 3.64');
    expect(liveCheck('USD', 'QAR', '3,64')).toBe('USD 1 = QAR 3.64');
    expect(liveCheck('QAR', 'USD', '0.275')).toBe('QAR 1 = USD 0.275');
    for (const [a, b, r] of [['USD', 'USD', '1'], ['USD', '', '3'], ['USD', 'QAR', ''], ['USD', 'QAR', '0'], ['USD', 'QAR', 'abc'], ['USD', 'QAR', '-2']] as const) expect(liveCheck(a, b, r)).toBeNull();
  });
  it('trims the rate and writes the day in either language', () => {
    expect(rateText(3.64000000)).toBe('3.64');
    expect(dayWords('2026-12-03', 'en')).toBe('3 Dec');
    expect(dayWords('2026-12-03', 'ar')).toMatch(/3/);
    expect(dayWords('nonsense', 'en')).toBe('nonsense');
  });
  it('the stale warning is worded from its code in both languages', () => {
    const w = { code: 'fx_stale', text: 'stored english', params: { pairs: 'USD>QAR', oldest_as_of: '2026-11-22', max_age_days: '7', age_days: '12' } };
    const en = (t: string, v?: Record<string, string | number | null | undefined>) => translate(t, 'en', v);
    const ar = (t: string, v?: Record<string, string | number | null | undefined>) => translate(t, 'ar', v);
    expect(reasonText(w, en, (t) => t)).toBe('Exchange rate USD to QAR is 12 days old (limit 7): check it.');
    expect(reasonText(w, ar, (t) => t)).toMatch(/USD.*QAR.*12/);
    expect(reasonText({ ...w, params: { ...w.params, pairs: 'USD>QAR,EUR>USD' } }, en, (t) => t)).toBe('Exchange rates USD to QAR, EUR to USD are older than the limit of 7 days: check them.');
  });
});
