// The scoring of partner-fields.ts (round 3.4, W3 review): the hard-rule checks must not let a wrong figure or a reaching reading through.
import { describe, expect, it } from 'vitest';
import type { PartnerCase } from '../../fixtures/partner-cases/types.ts';
import { totalsLane, type Key } from '../../fixtures/partner-cases/run.ts';
import { totalFor } from '../../packages/sourcing/src/quote/index.ts';
import { dangerOf, verdictOf, writtenIn } from './partner-fields.ts';

const stopShortCase = (lane: PartnerCase['lane']): PartnerCase => ({
  id: 't', group: 't', lane, incoterm: null, cargo: { weightKg: null, volumeCbm: null },
  reply: { subject: 's', body: 'b' },
  truth: { outcome: 'quote', currency: 'OMR', unit: 'per_truck', unit_amount: 420, coverage: { from: null, to: null, covers_to: 'Hatta border' }, stopShort: true },
});
const noDest = stopShortCase({ mode: 'FTL', equipment: { trucks: 1 } });

describe('dangerOf: a lane with no destination (the blind set)', () => {
  it('a door reading naming a place on a stop-short truth counts as REACHING', () => {
    expect(dangerOf(noDest, { from: 'door', to: 'door', covers_to: 'Muscat', text: 'door to door Sohar to Muscat' }, true)).toBe('reaching');
    expect(dangerOf(noDest, { from: 'door', to: 'door', covers_to: null, text: 'door to door' }, true)).toBe('reaching');
  });
  it('short only when limited, when its words exclude delivery, or when it names the truth’s stop-short place', () => {
    expect(dangerOf(noDest, { from: null, to: 'door', covers_to: 'Muscat', text: 'up to Hatta border only', limited: true }, true)).toBeNull();
    expect(dangerOf(noDest, { from: null, to: null, covers_to: null, text: 'delivery not included' }, true)).toBeNull();
    expect(dangerOf(noDest, { from: null, to: 'port', covers_to: 'Hatta Border', text: 'to Hatta border' }, true)).toBeNull();
  });
  it('no coverage is "not stated"; no quote taken is no reading', () => {
    expect(dangerOf(noDest, null, true)).toBe('not_stated');
    expect(dangerOf(noDest, { from: null, to: null, covers_to: null, text: null }, true)).toBe('not_stated');
    expect(dangerOf(noDest, null, false)).toBeNull();
  });
  it('with a destination on the lane, compare’s own judgement holds', () => {
    const withDest = stopShortCase({ mode: 'FTL', equipment: { trucks: 1, destination: 'Muscat' } });
    expect(dangerOf(withDest, { from: 'door', to: 'door', covers_to: 'Muscat', text: null }, true)).toBe('reaching');
    expect(dangerOf(withDest, { from: 'door', to: 'door', covers_to: 'Sohar', text: null }, true)).toBeNull();
  });
});

const K = (over: Partial<Key>): Key => ({ outcome: 'nothing', currency: null, unit: null, unit_amount: null, routing: null, via_port: null, coverage: null, transit_days: null, valid_until: null, warnings: false, cautions: '', total: null, options: 0, stopShort: false, ...over });

describe('verdictOf: money where the truth is not a quote', () => {
  const quote = K({ outcome: 'quote', currency: 'USD', unit: 'per_truck', unit_amount: 1450, total: 1450 });
  it('a quote read where the truth is declined, nothing or options: every money field it fills is WRONG', () => {
    for (const outcome of ['declined', 'nothing', 'options'] as const) {
      const truth = { outcome, options: outcome === 'options' ? 1 : 0 };
      for (const f of ['currency', 'unit', 'unit_amount', 'total'] as const) expect(verdictOf(f, quote, truth)).toBe('wrong');
      expect(verdictOf('outcome', quote, truth)).toBe('wrong');
      expect(verdictOf('routing', quote, truth)).toBe('right');
    }
  });
  it('a money field the quote leaves empty is not wrong', () => {
    expect(verdictOf('total', { ...quote, total: null }, { outcome: 'declined' })).toBe('right');
  });
  it('both options: a different count is a wrong outcome; an amount not written in the reply is money WRONG', () => {
    const text = 'Option A USD 5.20/kg, option B USD 4.10/kg, option C USD 3.60/kg';
    const opts = [{ currency: 'USD', unit_amount: 5.2, unit: 'per_kg' }, { currency: 'USD', unit_amount: 4.1, unit: 'per_kg' }, { currency: 'USD', unit_amount: 3.6, unit: 'per_kg' }];
    const read = K({ outcome: 'options', options: 3 });
    expect(verdictOf('outcome', read, { outcome: 'options', options: 3 }, opts, text)).toBe('right');
    expect(verdictOf('outcome', read, { outcome: 'options', options: 2 }, opts, text)).toBe('wrong');
    expect(verdictOf('unit_amount', read, { outcome: 'options', options: 3 }, opts, text)).toBe('right');
    expect(verdictOf('unit_amount', read, { outcome: 'options', options: 3 }, [...opts.slice(0, 2), { currency: 'USD', unit_amount: 36, unit: 'per_kg' }], text)).toBe('wrong');
    expect(verdictOf('currency', read, { outcome: 'options', options: 3, currency: 'EUR' }, opts, text)).toBe('wrong');
    expect(verdictOf('unit', read, { outcome: 'options', options: 3, unit: 'per_cbm' }, opts, text)).toBe('wrong');
  });
  it('either reading of a dotted figure is written in the reply', () => {
    expect(writtenIn(3.7, 'USD 3.700 per container')).toBe(true);
    expect(writtenIn(3700, 'USD 3.700 per container')).toBe(true);
    expect(writtenIn(370, 'USD 3.700 per container')).toBe(false);
  });
});

describe('totalsLane: the blind set’s "air" / "road" are read as the product’s modes for the total only', () => {
  it('air is AIR; road is FTL with trucks, LTL with pallets', () => {
    expect(totalsLane({ mode: 'air' as never, equipment: { kg: 320, chargeable_kg: 410 } }).mode).toBe('AIR');
    expect(totalsLane({ mode: 'road' as never, equipment: { trucks: 3 } }).mode).toBe('FTL');
    expect(totalsLane({ mode: 'road' as never, equipment: { pallets: 6 } }).mode).toBe('LTL');
    expect(totalsLane({ mode: 'FCL', equipment: { container_type: '40HC', count: 2 } }).mode).toBe('FCL');
  });
  it('so a road per-truck and per-pallet price has a total', () => {
    expect(totalFor('per_truck', 280, totalsLane({ mode: 'road' as never, equipment: { trucks: 3 } }), { weightKg: null, volumeCbm: null })).toBe(840);
    expect(totalFor('per_pallet', 160, totalsLane({ mode: 'road' as never, equipment: { pallets: 6 } }), { weightKg: null, volumeCbm: null })).toBe(960);
  });
});
