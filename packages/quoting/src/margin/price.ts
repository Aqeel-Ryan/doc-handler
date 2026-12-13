/**
 * Money arithmetic for the quotation. Two decimals, half up.
 *
 * THE NUMBER IS A MARKUP ON COST, exactly as the old system did it (old customer.ts: `sell = round2(cost * (1 + markup / 100))`): a 12% markup on a cost of 1,000.00 sells at
 * 1,120.00 (the profit is 12% OF THE COST, 10.71% of the sell price). It is NOT a margin on the sell price (that would be cost / (1 - m/100) = 1,136.36). The column is still `margin_pct`.
 */
export function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  const sign = n < 0 ? -1 : 1;
  // toPrecision strips binary noise (1.005 * 100 = 100.49999999999999) before the half-up rounding.
  return (sign * Math.round(Number((Math.abs(n) * 100).toPrecision(12)))) / 100;
}

export interface MarkupResult {
  cost: number; markupPct: number;
  /** cost plus the markup, two decimals half up. */
  sell: number;
  /** sell minus cost. */
  profit: number;
  /** the profit as a percent OF THE SELL PRICE (the "margin" in the accountant's sense), two decimals half up. */
  marginOfSellPct: number;
}

/**
 * THE ONE DEFINITION. The product's number is a MARKUP ON COST: sell = cost * (1 + markup/100), profit = sell - cost, and the margin of the sell price = profit / sell.
 * 12% on 1,000.00 -> sell 1,120.00, profit 120.00, margin 10.71% of the sell price. The API, the quotation and the tests all use this function; the web only shows what the API sends.
 * Throws for a cost that is not above zero or a markup outside 0..100 (exclusive).
 */
export function markupResult(cost: number, markupPct: number): MarkupResult {
  if (!Number.isFinite(cost) || cost <= 0) throw new RangeError('The cost must be above zero.');
  if (!Number.isFinite(markupPct) || markupPct < 0 || markupPct >= 100) throw new RangeError('The margin on cost must be from 0 up to (not including) 100 percent.');
  const sell = round2(cost * (1 + markupPct / 100));
  const profit = round2(sell - cost);
  return { cost, markupPct, sell, profit, marginOfSellPct: sell > 0 ? round2((profit / sell) * 100) : 0 };
}

/** The inverse: the markup on cost that gives `marginOfSellPct` percent of the sell price (10.71% of the sell price is a 12% markup). 0 up to (not including) 100. */
export function markupForMargin(marginOfSellPct: number): number {
  if (!Number.isFinite(marginOfSellPct) || marginOfSellPct < 0 || marginOfSellPct >= 100) throw new RangeError('The profit as a share of the selling price must be from 0 up to (not including) 100 percent.');
  return round2((marginOfSellPct / (100 - marginOfSellPct)) * 100);
}

/** The selling price: cost plus `markupPct` percent OF THE COST (see markupResult), rounded to 2 decimals half up. */
export function priceFor(cost: number, markupPct: number): number {
  return markupResult(cost, markupPct).sell;
}
