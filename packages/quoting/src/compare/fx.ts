import type { Tx } from '@spot/db';

/** Latest rate per pair: rates.get('USD>QAR') = 3.64 */
export type FxRates = Map<string, number>;

/**
 * Converts an amount. A rate is never guessed: no rate, no number (null: the option is NOT RANKED, with a reason). Direct, then inverse, then through USD as the old system did
 * (both legs must be there). Same currency: unchanged.
 */
export function convert(amount: number, from: string, to: string, rates: FxRates): number | null {
  if (from === to) return amount;
  const direct = rates.get(`${from}>${to}`);
  if (direct) return amount * direct;
  const inverse = rates.get(`${to}>${from}`);
  if (inverse) return amount / inverse;
  const leg = (c: string): number | null => (c === 'USD' ? 1 : (rates.get(`${c}>USD`) ?? (rates.get(`USD>${c}`) ? 1 / rates.get(`USD>${c}`)! : null)));
  const a = leg(from);
  const b = to === 'USD' ? 1 : (rates.get(`USD>${to}`) ?? (rates.get(`${to}>USD`) ? 1 / rates.get(`${to}>USD`)! : null));
  return a != null && b != null ? amount * a * b : null;
}

/** The newest rate of each pair with valid_from on or before `today` (YYYY-MM-DD). */
export async function loadRates(tx: Tx, today: string): Promise<FxRates> {
  const rows = (await tx.query(
    `SELECT DISTINCT ON (base, quote) trim(base) AS base, trim(quote) AS quote, rate FROM ref_fx_rate WHERE valid_from <= $1::date ORDER BY base, quote, valid_from DESC`, [today])).rows;
  return new Map(rows.map((r) => [`${r.base}>${r.quote}`, Number(r.rate)]));
}
