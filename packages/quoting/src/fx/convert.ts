/**
 * Exchange rates the company entered, and the conversion that says WHICH rates it used. Pure: no database.
 * A rate is never guessed and never fetched: no rate, no number (null). Direct, then inverse (1/rate), then through USD (both legs must be there), as convert() in ../compare/fx.ts.
 */
export interface RateRow {
  base: string; quote: string; rate: number; asOf: string; enteredBy: string | null; enteredAt: string | null;
}
/** One rate a conversion rested on (the shape stored on the compare option and shown on the screen). */
export interface UsedRate { base: string; quote: string; rate: number; as_of: string; entered_by: string | null; age_days: number; stale: boolean }
/** The newest rate of each pair as of a day: key 'USD>QAR'. */
export type RateBook = Map<string, UsedRate>;
export interface Converted { amount: number; usedRates: UsedRate[] }

const DAY = 86_400_000;
/** Whole days from `asOf` to `today` (both YYYY-MM-DD). Never negative. */
export function ageDays(asOf: string, today: string): number {
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / DAY));
}
/** Older than the limit is stale: a rate exactly `maxAgeDays` old is still fine. */
export const isStale = (age: number, maxAgeDays: number): boolean => age > maxAgeDays;

export function usedRate(r: { base: string; quote: string; rate: number; asOf: string; enteredBy: string | null }, today: string, maxAgeDays: number): UsedRate {
  const age = ageDays(r.asOf, today);
  return { base: r.base, quote: r.quote, rate: r.rate, as_of: r.asOf, entered_by: r.enteredBy, age_days: age, stale: isStale(age, maxAgeDays) };
}

/** A step between two currencies: the rate to multiply by and the row it came from (direct, else inverse). */
function step(book: RateBook, a: string, b: string): { factor: number; row: UsedRate } | null {
  const d = book.get(`${a}>${b}`);
  if (d) return { factor: d.rate, row: d };
  const i = book.get(`${b}>${a}`);
  return i ? { factor: 1 / i.rate, row: i } : null;
}

/** Converts an amount and returns the rows used (empty when the currency is the same); null when there is no rate. */
export function convertWithSources(amount: number, from: string, to: string, book: RateBook): Converted | null {
  if (from === to) return { amount, usedRates: [] };
  const one = step(book, from, to);
  if (one) return { amount: amount * one.factor, usedRates: [one.row] };
  if (from === 'USD' || to === 'USD') return null;
  const a = step(book, from, 'USD'), b = step(book, 'USD', to);
  return a && b ? { amount: amount * a.factor * b.factor, usedRates: [a.row, b.row] } : null;
}

/** The oldest as_of among the rates; null when none. */
export const oldestAsOf = (used: UsedRate[]): string | null => used.reduce<string | null>((m, r) => (m == null || r.as_of < m ? r.as_of : m), null);
/** A conversion that used ANY stale rate is stale. */
export const anyStale = (used: UsedRate[]): boolean => used.some((r) => r.stale);

/** The distinct rows (by pair and day) of several conversions. */
export function distinctRates(used: UsedRate[]): UsedRate[] {
  const m = new Map<string, UsedRate>();
  for (const r of used) m.set(`${r.base}>${r.quote}@${r.as_of}`, r);
  return [...m.values()];
}

/** What a stale warning says (English; the web re-words it from the code and params). */
export function staleWarning(used: UsedRate[], maxAgeDays: number): { code: 'fx_stale'; text: string; from: 'compare'; params: { pairs: string; oldest_as_of: string; max_age_days: string; age_days: string } } | null {
  const stale = distinctRates(used).filter((r) => r.stale);
  if (!stale.length) return null;
  const first = stale.reduce((a, b) => (b.as_of < a.as_of ? b : a));
  const text = stale.length === 1
    ? `Exchange rate ${first.base} to ${first.quote} is ${first.age_days} ${first.age_days === 1 ? 'day' : 'days'} old (limit ${maxAgeDays}): check it.`
    : `Exchange rates ${stale.map((r) => `${r.base} to ${r.quote} (${r.age_days} days)`).join(', ')} are older than the limit of ${maxAgeDays} days: check them.`;
  return { code: 'fx_stale', text, from: 'compare', params: { pairs: stale.map((r) => `${r.base}>${r.quote}`).join(','), oldest_as_of: first.as_of, max_age_days: String(maxAgeDays), age_days: String(first.age_days) } };
}
