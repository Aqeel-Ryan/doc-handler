import { describe, expect, it } from 'vitest';
import { ageDays, anyStale, convertWithSources, isStale, oldestAsOf, staleWarning, usedRate, type RateBook } from '../src/index.ts';

const TODAY = '2026-12-04';
const row = (base: string, quote: string, rate: number, asOf: string) => usedRate({ base, quote, rate, asOf, enteredBy: 'Sara' }, TODAY, 7);
const book = (...rows: ReturnType<typeof row>[]): RateBook => new Map(rows.map((r) => [`${r.base}>${r.quote}`, r]));

describe('convertWithSources', () => {
  const b = book(row('USD', 'QAR', 3.64, '2026-12-03'), row('EUR', 'USD', 1.1, '2026-12-01'));
  it('same currency uses no rate', () => expect(convertWithSources(100, 'USD', 'USD', b)).toEqual({ amount: 100, usedRates: [] }));
  it('direct: names the row it used', () => {
    const c = convertWithSources(100, 'USD', 'QAR', b)!;
    expect(c.amount).toBeCloseTo(364, 6);
    expect(c.usedRates).toEqual([{ base: 'USD', quote: 'QAR', rate: 3.64, as_of: '2026-12-03', entered_by: 'Sara', age_days: 1, stale: false }]);
  });
  it('inverse: 1 / rate, and the row is the stored one', () => {
    const c = convertWithSources(364, 'QAR', 'USD', b)!;
    expect(c.amount).toBeCloseTo(100, 6);
    expect(c.usedRates.map((r) => `${r.base}>${r.quote}`)).toEqual(['USD>QAR']);
  });
  it('through USD uses both legs', () => {
    const c = convertWithSources(100, 'EUR', 'QAR', b)!;
    expect(c.amount).toBeCloseTo(400.4, 6);
    expect(c.usedRates.map((r) => `${r.base}>${r.quote}`)).toEqual(['EUR>USD', 'USD>QAR']);
  });
  it('no rate: null, never a guess', () => {
    expect(convertWithSources(100, 'GBP', 'QAR', b)).toBeNull();
    expect(convertWithSources(100, 'EUR', 'GBP', b)).toBeNull();
    expect(convertWithSources(100, 'GBP', 'USD', new Map())).toBeNull();
  });
});

describe('staleness', () => {
  it('exactly the limit is fine, one day more is stale', () => {
    expect(ageDays('2026-11-27', TODAY)).toBe(7);
    expect(isStale(7, 7)).toBe(false);
    expect(isStale(8, 7)).toBe(true);
    expect(row('USD', 'QAR', 3.64, '2026-11-27').stale).toBe(false);
    expect(row('USD', 'QAR', 3.64, '2026-11-26').stale).toBe(true);
  });
  it('a conversion that used ANY stale rate is stale; the oldest as_of is reported', () => {
    const b = book(row('EUR', 'USD', 1.1, '2026-11-20'), row('USD', 'QAR', 3.64, '2026-12-03'));
    const c = convertWithSources(100, 'EUR', 'QAR', b)!;
    expect(anyStale(c.usedRates)).toBe(true);
    expect(oldestAsOf(c.usedRates)).toBe('2026-11-20');
    const w = staleWarning(c.usedRates, 7)!;
    expect(w).toMatchObject({ code: 'fx_stale', from: 'compare', params: { pairs: 'EUR>USD', oldest_as_of: '2026-11-20', max_age_days: '7', age_days: '14' } });
    expect(w.text).toBe('Exchange rate EUR to USD is 14 days old (limit 7): check it.');
  });
  it('no warning when every rate is fresh or none was used', () => {
    expect(staleWarning([row('USD', 'QAR', 3.64, '2026-12-03')], 7)).toBeNull();
    expect(staleWarning([], 7)).toBeNull();
    expect(oldestAsOf([])).toBeNull();
  });
});
