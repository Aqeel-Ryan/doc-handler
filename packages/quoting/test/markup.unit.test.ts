import { describe, expect, it } from 'vitest';
import { markupForMargin, markupResult, priceFor, round2 } from '../src/margin/price.ts';
import { ackSatisfied, exclusionLines, exclusionText, namedExclusions, storedAck, unpricedItems } from '../src/compare/ack.ts';

describe('markupResult: the one definition of the markup on cost', () => {
  it('golden: 12% on 1,000.00 is sell 1,120.00, profit 120.00, margin 10.71% of the sell price', () => {
    expect(markupResult(1000, 12)).toEqual({ cost: 1000, markupPct: 12, sell: 1120, profit: 120, marginOfSellPct: 10.71 });
  });
  it('0% is the cost itself with no profit', () => { expect(markupResult(1000, 0)).toMatchObject({ sell: 1000, profit: 0, marginOfSellPct: 0 }); });
  it('99.99% on 1,000.00', () => { expect(markupResult(1000, 99.99)).toMatchObject({ sell: 1999.9, profit: 999.9, marginOfSellPct: 50 }); });
  it('rounds half up to two decimals', () => {
    expect(markupResult(100.05, 10).sell).toBe(110.06);      // 110.055 -> 110.06
    expect(markupResult(0.05, 10).sell).toBe(0.06);          // 0.055 -> 0.06
    expect(markupResult(1.005, 0).sell).toBe(1.01);          // binary noise does not round down
    expect(markupResult(333.33, 12.5)).toMatchObject({ sell: 375, profit: 41.67 });
  });
  it('is refused for a cost that is not above zero and a markup outside 0..100', () => {
    for (const c of [0, -1, NaN, Infinity]) expect(() => markupResult(c, 10)).toThrow(RangeError);
    for (const m of [-0.01, 100, 150, NaN]) expect(() => markupResult(1000, m)).toThrow(RangeError);
  });
  it('priceFor returns the same sell price as before for the existing golden cases', () => {
    const cases: Array<[number, number, number]> = [[1000, 12, 1120], [1000, 0, 1000], [1000, 15, 1150], [850.5, 8, 918.54], [1234.56, 12.5, 1388.88], [0.01, 50, 0.02], [2500, 99.99, 4999.75]];
    for (const [cost, pct, sell] of cases) { expect(priceFor(cost, pct)).toBe(sell); expect(markupResult(cost, pct).sell).toBe(sell); expect(priceFor(cost, pct)).toBe(round2(cost * (1 + pct / 100))); }
  });
  it('the inverse: a margin of the sell price back to the markup on cost', () => {
    expect(markupForMargin(10.71)).toBeCloseTo(12, 1);   // two decimals of margin cannot give back the exact markup
    expect(markupForMargin(0)).toBe(0);
    expect(markupForMargin(50)).toBe(100 * 1);
    expect(() => markupForMargin(100)).toThrow(RangeError);
  });
});

describe('the acknowledgement of what is not priced', () => {
  const reasons = [
    { code: 'part_missing', component: 'destination', text: 'd' }, { code: 'stops_short', component: 'destination', text: 's' }, { code: 'part_missing', component: 'origin', text: 'o' },
  ];
  it('lists origin then destination, once each, with the stored codes', () => {
    const u = unpricedItems(reasons);
    expect(u.blocking).toEqual([]);
    expect(u.items).toEqual([{ component: 'origin', codes: ['part_missing'], text: 'Origin charges are not priced' }, { component: 'destination', codes: ['part_missing', 'stops_short'], text: 'Destination charges are not priced' }]);
  });
  it('freight reasons and reasons about the whole RFQ can never be acknowledged', () => {
    const u = unpricedItems([{ code: 'freight_unpriced', component: 'freight', text: 'f' }, { code: 'ask_what_to_price', component: 'all', text: 'a' }, { code: 'part_missing', component: 'destination', text: 'd' }]);
    expect(u.blocking.map((b) => b.code)).toEqual(['freight_unpriced', 'ask_what_to_price']);
    expect(u.items.map((i) => i.component)).toEqual(['destination']);
  });
  it('an item is acknowledged by its component or by all of its codes; nothing else', () => {
    const { items } = unpricedItems(reasons);
    expect(ackSatisfied(items, []).missing.map((i) => i.component)).toEqual(['origin', 'destination']);
    expect(ackSatisfied(items, ['destination']).missing.map((i) => i.component)).toEqual(['origin']);
    expect(ackSatisfied(items, ['Origin', 'destination']).ok).toBe(true);
    expect(ackSatisfied(items, ['part_missing']).missing.map((i) => i.component)).toEqual(['destination']);   // destination also has stops_short
    expect(ackSatisfied(items, ['part_missing', 'stops_short']).ok).toBe(true);
    expect(ackSatisfied(items, ['freight']).ok).toBe(false);
  });
  it('owner 2026-12-08: charges whose quantity the RFQ does not state are ONE item (acknowledged as "charges" or by the code), stated one by one as not included (en and ar)', () => {
    const r = [{ code: 'charge_qty_missing', component: 'destination', params: { label: 'Handling', what: 'pallet_count', section: 'destination' } }, { code: 'charge_qty_missing', component: 'origin', params: { label: 'Loading', what: 'weight', section: 'origin' } }, { code: 'part_missing', component: 'destination', text: 'd' }];
    const u = unpricedItems(r);
    expect(u.blocking).toEqual([]);
    expect(u.items).toEqual([
      { component: 'destination', codes: ['part_missing'], text: 'Destination charges are not priced' },
      { component: 'charges', codes: ['charge_qty_missing'], text: 'Charges whose quantity the RFQ does not state are not priced: Handling (destination), Loading (origin)', charges: [{ label: 'Handling', section: 'destination' }, { label: 'Loading', section: 'origin' }] },
    ]);
    expect(unpricedItems(r, 'ar').items[1]!.text).toBe('رسوم لا يذكر الطلب كميتها غير مسعّرة: Handling (الوجهة)، Loading (المنشأ)');
    expect(ackSatisfied(u.items, ['destination']).missing.map((i) => i.component)).toEqual(['charges']);
    expect(ackSatisfied(u.items, ['destination', 'charges']).ok).toBe(true);
    expect(ackSatisfied(u.items, ['destination', 'charge_qty_missing']).ok).toBe(true);
    const ex = exclusionLines(u.items);
    expect(ex).toEqual([{ component: 'destination', code: 'not_included' }, { component: 'charges', code: 'charge_not_included', label: 'Handling', section: 'destination' }, { component: 'charges', code: 'charge_not_included', label: 'Loading', section: 'origin' }]);
    expect(ex.map((e) => exclusionText(e, 'en'))).toEqual(['Destination charges not included', 'Handling not included (its quantity was not stated)', 'Loading not included (its quantity was not stated)']);
    expect(exclusionText(ex[1]!, 'ar')).toBe('Handling غير مشمولة (لم تُذكر كميتها)');
  });
  it('a STORED acknowledgement covers the charges only while the set of unpriced charges stays within the lines it named (grows or changes: a new acknowledgement)', () => {
    const ch = (label: string, section = 'destination') => ({ code: 'charge_qty_missing', component: section, params: { label, what: 'weight', section } });
    const items = (...l: string[]) => unpricedItems(l.map((x) => ch(x))).items;
    const stored = storedAck({ components: ['charges'], charges: [{ label: 'Handling', section: 'destination' }, { label: 'Wharfage', section: 'destination' }] })!;
    expect(ackSatisfied(items('Handling', 'Wharfage'), stored.components, stored.charges).ok).toBe(true);
    expect(ackSatisfied(items('handling '), stored.components, stored.charges).ok).toBe(true);   // shrank: still covered (case and spaces ignored)
    expect(ackSatisfied(items('Handling', 'Gate fee'), stored.components, stored.charges).missing.map((i) => i.component)).toEqual(['charges']);   // grew or changed
    expect(ackSatisfied(items('Handling'), ['charges'], []).ok).toBe(false);   // a stored acknowledgement naming no line covers none
    expect(ackSatisfied(items('Handling'), storedAck({ components: ['charges'] })!.components, storedAck({ components: ['charges'] })!.charges).ok).toBe(false);
    expect(ackSatisfied(items('Handling'), ['charges']).ok).toBe(true);   // a person acknowledging now, in front of the option
    expect(storedAck(null)).toBeNull();
  });
  it('the customer\'s quotation names a charge by its type (ref_charge_type) when one is known; the partner\'s label only when none is', () => {
    const u = unpricedItems([
      { code: 'charge_qty_missing', component: 'destination', params: { label: 'THC dest', what: 'container_count', section: 'destination', charge_type: 'thc' } },
      { code: 'charge_qty_missing', component: 'destination', params: { label: 'Misc', what: 'weight', section: 'destination' } },
      { code: 'charge_qty_missing', component: 'origin', params: { label: 'Extra', what: 'weight', section: 'origin', charge_type: 'other' } },
    ]);
    expect(u.items[0]!.charges![0]).toEqual({ label: 'THC dest', section: 'destination', charge_type: 'thc' });
    const ex = namedExclusions(exclusionLines(u.items), new Map([['thc', 'Terminal handling (THC)'], ['other', 'Another charge']]));
    expect(ex.map((e) => exclusionText(e, 'en'))).toEqual(['Terminal handling (THC) not included (its quantity was not stated)', 'Misc not included (its quantity was not stated)', 'Extra not included (its quantity was not stated)']);
  });
  it('one exclusion line per unpriced component and none for a priced one', () => {
    expect(exclusionLines(unpricedItems(reasons).items)).toEqual([{ component: 'origin', code: 'not_included' }, { component: 'destination', code: 'not_included' }]);
    expect(exclusionLines([])).toEqual([]);
  });
});
