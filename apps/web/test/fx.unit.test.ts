import { describe, expect, it } from 'vitest';
import { dayWords, liveCheck, rateText } from '../lib/fx';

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
});
