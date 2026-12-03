/**
 * Money arithmetic for the quotation. Two decimals, half up.
 *
 * MARGIN IS A MARKUP ON COST, exactly as the old system did it (old customer.ts: `sell = round2(cost * (1 + margin / 100))`): a 12% margin on a cost of 1,000.00 sells at
 * 1,120.00 (the profit is 12% OF THE COST, 10.71% of the sell price). It is NOT a margin on the sell price (that would be cost / (1 - m/100) = 1,136.36).
 */
export function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  const sign = n < 0 ? -1 : 1;
  // toPrecision strips binary noise (1.005 * 100 = 100.49999999999999) before the half-up rounding.
  return (sign * Math.round(Number((Math.abs(n) * 100).toPrecision(12)))) / 100;
}

/** The selling price: cost plus `marginPct` percent OF THE COST (see above), rounded to 2 decimals half up. Throws for a cost that is not above zero or a margin outside 0..100 (exclusive). */
export function priceFor(cost: number, marginPct: number): number {
  if (!Number.isFinite(cost) || cost <= 0) throw new RangeError('The cost must be above zero.');
  if (!Number.isFinite(marginPct) || marginPct < 0 || marginPct >= 100) throw new RangeError('The margin must be from 0 up to (not including) 100 percent.');
  return round2(cost * (1 + marginPct / 100));
}
