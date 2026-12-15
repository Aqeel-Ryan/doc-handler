import { describe, expect, it } from 'vitest';
import { comparedAcrossLanes, lanesOfQuote, planOptions, scheduleOf, type LaneQuote } from '../src/compare/lanes.ts';
import { comparedPrice, neededComponents, type PricedInput, type TariffOffer } from '../src/compare/components.ts';

// Hand-worked numbers. Company currency USD. Lane 1 quote (Han River): freight 1,200, origin charges 150, it also lists destination charges 80 (charged at the lane join).
// Lane 2 quote (Gulf Haulage): freight 400, destination charges 90, it also lists origin charges 60 (charged at the lane join).
const same = (a: number, c: string) => (c === 'USD' ? a : null);
const eur = (a: number, c: string) => (c === 'USD' ? a : c === 'EUR' ? a * 1.1 : null);
const lane1: PricedInput = { freight: { amount: 1200, currency: 'USD' }, sections: [{ section: 'origin', currency: 'USD', total: 150 }, { section: 'destination', currency: 'USD', total: 80 }], chargeNotes: [] };
// round 5.0: a stated port end (row E of DESTINATION-CHARGES.md) with a person's "Not included" answer (E1 is asked), so a destination gap is settled by the words, not asked
const lane2: PricedInput = { freight: { amount: 400, currency: 'USD' }, sections: [{ section: 'origin', currency: 'USD', total: 60 }, { section: 'destination', currency: 'USD', total: 90 }], chargeNotes: [], reach: 'stated', destAnswer: 'not_included' };
const need = (term: string, role: 'buyer' | 'seller') => neededComponents(term, role, { mode: 'FCL' });

describe('the Incoterm across two lanes: origin from lane 1, destination from the last lane, freight from both plus the join charges, nothing counted twice', () => {
  it('EXW buyer: origin 150 + freight 1,200 + 400 + join 80 + 60 + destination 90 = 1,980', () => {
    const c = comparedAcrossLanes(need('EXW', 'buyer'), [lane1, lane2], same, 'USD');
    expect(c.price).toBe(1980);
    expect(c.components.origin).toMatchObject({ state: 'priced', amount: 150 });
    expect(c.components.freight).toMatchObject({ state: 'priced', amount: 1740, join: 140 });
    expect(c.components.destination).toMatchObject({ state: 'priced', amount: 90 });
    expect(c.reasons).toEqual([]);
    expect(c.legs.map((l) => l.price)).toEqual([1430, 550]);
  });
  it('FOB buyer: the origin is the seller\'s: 1,200 + 400 + join 140 + 90 = 1,830', () => {
    const c = comparedAcrossLanes(need('FOB', 'buyer'), [lane1, lane2], same, 'USD');
    expect(c.price).toBe(1830);
    expect(c.components.origin.state).toBe('not_needed');
  });
  it('CIF buyer: freight is the seller\'s, only the destination is ours: the last lane\'s 90', () => {
    const c = comparedAcrossLanes(need('CIF', 'buyer'), [lane1, lane2], same, 'USD');
    expect(c.price).toBe(90);
    expect(c.components.freight.state).toBe('not_needed');
  });
  it('CIF seller: origin 150 + freight 1,740 = 1,890; the destination is not ours', () => {
    const c = comparedAcrossLanes(need('CIF', 'seller'), [lane1, lane2], same, 'USD');
    expect(c.price).toBe(1890);
    expect(c.components.destination.state).toBe('not_needed');
  });
  it('FOB seller: the origin only, 150', () => {
    expect(comparedAcrossLanes(need('FOB', 'seller'), [lane1, lane2], same, 'USD').price).toBe(150);
  });
  it('one quote (a through quote) is exactly the one-lane price', () => {
    const through: PricedInput = { freight: { amount: 1500, currency: 'USD' }, sections: [{ section: 'origin', currency: 'USD', total: 150 }, { section: 'destination', currency: 'USD', total: 90 }], chargeNotes: [] };
    const a = comparedAcrossLanes(need('EXW', 'buyer'), [through], same, 'USD'), b = comparedPrice(need('EXW', 'buyer'), through, same, 'USD');
    expect(a.price).toBe(1740);
    expect({ price: a.price, components: a.components, reasons: a.reasons }).toEqual(b);
  });
  it('the destination tariff fills the gap at the FINAL destination only, once, and says so', () => {
    const noDest1: PricedInput = { ...lane1, sections: [{ section: 'origin', currency: 'USD', total: 150 }] };
    const noDest2: PricedInput = { ...lane2, sections: [] };
    const tariff: TariffOffer = { found: true, totals: [{ currency: 'USD', total: 70 }], unpriced: [] };
    const c = comparedAcrossLanes(need('FOB', 'buyer'), [noDest1, noDest2], same, 'USD', tariff);
    expect(c.price).toBe(1670);   // 1,200 + 400 + 70
    expect(c.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 70 });
    expect(c.reasons).toEqual([]);
  });
  it('a destination nobody priced and no tariff line: INCOMPLETE (reason names lane 2), never cheaper; the sum is only partial', () => {
    const noDest2: PricedInput = { ...lane2, sections: [] };
    const c = comparedAcrossLanes(need('FOB', 'buyer'), [lane1, noDest2], same, 'USD', null);
    expect(c.reasons).toEqual([expect.objectContaining({ code: 'part_missing', component: 'destination', params: expect.objectContaining({ leg: '2' }) })]);
    expect(c.price).toBe(1680);
  });
  it('an origin nobody priced on lane 1 (EXW buyer): INCOMPLETE; the lane-2 origin charges do not fill it', () => {
    const noOrigin1: PricedInput = { ...lane1, sections: [] };
    const c = comparedAcrossLanes(need('EXW', 'buyer'), [noOrigin1, lane2], same, 'USD');
    expect(c.reasons.map((r) => [r.code, r.component, r.params.leg])).toEqual([['part_missing', 'origin', '1']]);
    expect(c.components.origin.state).toBe('missing');
  });
  it('sum with conversion: lane 2 in EUR 400 at 1.10 = USD 440; EXW buyer 150 + 1,200 + 440 + join 140 + 90 = 2,020', () => {
    const l2: PricedInput = { ...lane2, freight: { amount: 400, currency: 'EUR' } };
    expect(comparedAcrossLanes(need('EXW', 'buyer'), [lane1, l2], eur, 'USD').price).toBe(2020);
  });
  it('no exchange rate on one part: that quote\'s freight is unpriced (no_rate, lane 2), the option is not complete', () => {
    const l2: PricedInput = { ...lane2, freight: { amount: 400, currency: 'GBP' } };
    const c = comparedAcrossLanes(need('FOB', 'buyer'), [lane1, l2], eur, 'USD');
    expect(c.reasons).toEqual([expect.objectContaining({ code: 'no_rate', component: 'freight', params: expect.objectContaining({ from: 'GBP', leg: '2' }) })]);
    expect(c.components.freight.state).toBe('missing');
  });
  it('a freight that cannot be worked out on lane 2 is a freight_unpriced reason (never acknowledgeable)', () => {
    const l2: PricedInput = { ...lane2, freight: { amount: null, currency: 'USD' } };
    const c = comparedAcrossLanes(need('FOB', 'buyer'), [lane1, l2], same, 'USD');
    expect(c.reasons.map((r) => [r.code, r.component, r.params.leg])).toEqual([['freight_unpriced', 'freight', '2']]);
  });
});

describe('which quotes make which options', () => {
  const L1 = 'lane-1', L2 = 'lane-2';
  const q = (id: string, partner: string | null, lanes: string[] | null, extra: Partial<LaneQuote> = {}): LaneQuote => ({ id, partner_id: partner, lane_id: lanes?.[0] ?? null, lane_ids: lanes, needs_lane: false, ...extra });
  const ids = (p: LaneQuote[][]) => p.map((o) => o.map((x) => x.id));

  it('a through quote is an option; every lane-1 quote with every lane-2 quote is an option', () => {
    const plan = planOptions([q('t', 'p1', [L1, L2]), q('a', 'p2', [L1]), q('b', 'p3', [L1]), q('x', 'p4', [L2]), q('y', 'p5', [L2])], [L1, L2]);
    expect(ids(plan.candidates)).toEqual([['t'], ['a', 'x'], ['a', 'y'], ['b', 'x'], ['b', 'y']]);
    expect(plan.waiting).toEqual([]);
  });
  it('one quote per partner per lane (the newest); the same partner may quote both lanes', () => {
    const plan = planOptions([q('new', 'p1', [L1]), q('old', 'p1', [L1]), q('two', 'p1', [L2])], [L1, L2]);
    expect(ids(plan.candidates)).toEqual([['new', 'two']]);
  });
  it('an option with a lane missing is not built; the unpriced lane is named', () => {
    const plan = planOptions([q('a', 'p1', [L1]), q('b', 'p2', [L1])], [L1, L2]);
    expect(plan.candidates).toEqual([]);
    expect(plan.unpricedLanes).toEqual([2]);
  });
  it('a quote waiting for a lane (needs_lane, or no lane at all) is excluded and counted', () => {
    const plan = planOptions([q('w1', 'p1', [L1], { needs_lane: true }), q('w2', 'p2', null), q('a', 'p3', [L1]), q('x', 'p4', [L2])], [L1, L2]);
    expect(ids(plan.candidates)).toEqual([['a', 'x']]);
    expect(plan.waiting.map((x) => x.id)).toEqual(['w1', 'w2']);
  });
  it('one-lane RFQs: the latest quote of each partner, a quote with no lane belongs to the lane (unchanged)', () => {
    const plan = planOptions([q('a', 'p1', null, { lane_id: null }), q('b', 'p1', null, { lane_id: null }), q('c', 'p2', null, { lane_id: L1 }), q('d', 'p3', null, { lane_id: 'other' }), q('s1', null, null), q('s2', null, null)], [L1]);
    expect(ids(plan.candidates)).toEqual([['a'], ['c'], ['s1'], ['s2']]);
    expect(lanesOfQuote(q('a', 'p', null, { lane_id: null }), [L1])).toEqual([L1]);
  });
});

describe('timing of an option', () => {
  const leg = (etd: string | null, transit: number | null, valid: string | null) => ({ etd, transit_days: transit, valid_until: valid });
  it('validity is the EARLIEST of the quotes (a missing validity is left out)', () => {
    expect(scheduleOf([leg(null, 10, '2027-02-10'), leg(null, 5, '2027-01-20')]).validUntil).toBe('2027-01-20');
    expect(scheduleOf([leg(null, 10, null), leg(null, 5, '2027-01-20')]).validUntil).toBe('2027-01-20');
    expect(scheduleOf([leg(null, 10, null), leg(null, 5, null)]).validUntil).toBeNull();
  });
  it('transit is the SUM when both are stated: 21 + 6 = 27; missing on one lane: null and flagged', () => {
    expect(scheduleOf([leg(null, 21, null), leg(null, 6, null)])).toMatchObject({ transitDays: 27, transitMissing: false });
    expect(scheduleOf([leg(null, 21, null), leg(null, null, null)])).toMatchObject({ transitDays: null, transitMissing: true });
    expect(scheduleOf([leg(null, 21, null)])).toMatchObject({ transitDays: 21, transitMissing: false });
  });
  it('lane 2 leaving before lane 1 arrives does not connect: lane 1 leaves 2027-01-01 + 21 days arrives 2027-01-22; lane 2 leaves 2027-01-20', () => {
    const s = scheduleOf([leg('2027-01-01', 21, null), leg('2027-01-20', 6, null)]);
    expect(s.connects).toEqual({ ok: false, arrives: '2027-01-22', departs: '2027-01-20' });
  });
  it('on or after the arrival it connects; the arrival of the whole is lane 2\'s etd + its transit', () => {
    const s = scheduleOf([leg('2027-01-01', 21, null), leg('2027-01-22', 6, null)]);
    expect(s.connects).toEqual({ ok: true });
    expect(s.arrival).toBe('2027-01-28');
  });
  it('unknown dates are never judged', () => {
    expect(scheduleOf([leg('2027-01-01', 21, null), leg(null, 6, null)]).connects).toEqual({ ok: true });
    expect(scheduleOf([leg('2027-01-01', null, null), leg('2027-01-05', 6, null)]).connects).toEqual({ ok: true });
  });
});
