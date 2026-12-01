import { describe, expect, it } from 'vitest';
import { withoutMargins } from '../src/common/margin.ts';

describe('withoutMargins', () => {
  const view = {
    margin: { pct: 12, default_pct: 10 }, settings: { default_margin_pct: 10, quote_currency: 'USD' },
    customer_quote: { id: 'q', sell_amount: 1120, cost_amount: 1000, margin_pct: 12, cost_basis: 'x', currency: 'USD' },
  };
  it('removes the margin, the cost and the default margin, keeps the sell price', () => {
    const r = withoutMargins(view);
    expect(r.margin).toBeNull();
    expect(r.settings).toEqual({ quote_currency: 'USD' });
    expect(r.customer_quote).toEqual({ id: 'q', sell_amount: 1120, currency: 'USD' });
    expect(JSON.stringify(r)).not.toMatch(/margin_pct|cost_amount|default_margin/);
  });
  it('copes with no customer quote', () => expect(withoutMargins({ ...view, customer_quote: null }).customer_quote).toBeNull());
});
