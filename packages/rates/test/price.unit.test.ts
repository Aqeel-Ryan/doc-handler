import { describe, expect, it } from 'vitest';
import { applicableSurcharges, priceFromSheet, quantityOf } from '../src/price.ts';
import type { SheetLine, SheetSurcharge } from '../src/types.ts';

const line = (o: Partial<SheetLine> & { lineNo: number; basis: SheetLine['basis']; amount: number }): SheetLine => ({
  id: `L${o.lineNo}`, section: 'freight', originLocode: 'CNSHA', destLocode: 'QAHMD', equipmentKey: null, minCharge: null, breakFrom: null, breakTo: null, transitDays: null, label: 'Freight', carrier: null, routing: null, viaPort: null, scope: null, note: null, ...o,
});
const sur = (o: Partial<SheetSurcharge> & { lineNo: number; basis: SheetSurcharge['basis']; amount: number }): SheetSurcharge => ({
  id: `S${o.lineNo}`, kind: 'surcharge', section: 'freight', appliesTo: 'all', lineId: null, label: 'BAF', currency: 'USD', fromCountry: null, toCountry: null, originLocode: null, destLocode: null, equipmentKey: null, note: null, ...o,
});
const base = { currency: 'USD', extras: [] as SheetLine[], surcharges: [] as SheetSurcharge[] };

describe('priceFromSheet: hand-worked figures', () => {
  it('FCL per container by size: 2 x 40HC at 2,400 = 4,800; BAF 120 per container adds 240: freight 5,040', () => {
    const l = line({ lineNo: 2, basis: 'per_container', amount: 2400, equipmentKey: '40HC' });
    const r = priceFromSheet({ ...base, mode: 'FCL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment: { count: 2, container_type: '40HC' } }, surcharges: [sur({ lineNo: 5, basis: 'per_container', amount: 120 })] });
    expect(r).toMatchObject({ ok: true, unit: 'per_container', unitAmount: 2400, freight: 5040 });
    if (r.ok) expect(r.steps.map((s) => [s.kind, s.lineNo, s.qty, s.total])).toEqual([['rate', 2, 2, 4800], ['surcharge', 5, 2, 240]]);
  });
  it('FCL with no container count is not priced, and says what is missing', () => {
    const l = line({ lineNo: 2, basis: 'per_container', amount: 2400 });
    const r = priceFromSheet({ ...base, mode: 'FCL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment: {} } });
    expect(r).toMatchObject({ ok: false, code: 'no_containers' });
  });
  it('LCL weight or measure: 3 cbm, 4,200 kg is 4.2 revenue tons x 38 = 159.60; the 60 minimum does not apply', () => {
    const l = line({ lineNo: 2, basis: 'per_cbm', amount: 38, minCharge: 60 });
    const r = priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: 4200, volumeCbm: 3, equipment: {} } });
    expect(r).toMatchObject({ ok: true, freight: 159.6, revenueTons: 4.2 });
  });
  it('LCL under one tonne and one cbm is charged as 1: 0.4 cbm, 100 kg x 38 = 38 < minimum 60: freight 60', () => {
    const l = line({ lineNo: 2, basis: 'per_cbm', amount: 38, minCharge: 60 });
    const r = priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: 100, volumeCbm: 0.4, equipment: {} } });
    expect(r).toMatchObject({ ok: true, freight: 60 });
    if (r.ok) expect(r.steps.map((s) => s.kind)).toEqual(['rate', 'minimum']);
  });
  it('round 3.0: the W/M minimum of 1 cbm stays and its step carries the coded note lcl_minimum with the cargo\'s own figure (freight, extra and surcharge); none at 1 cbm or more', () => {
    const l = line({ lineNo: 2, basis: 'per_cbm', amount: 38 });
    const r = priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: 100, volumeCbm: 0.4, equipment: {} } });
    expect(r).toMatchObject({ ok: true, freight: 38 });
    if (r.ok) expect(r.steps[0]).toMatchObject({ kind: 'rate', qty: 1, noteCode: 'lcl_minimum', noteParams: { wm: 0.4 } });
    const big = priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: 4200, volumeCbm: 3, equipment: {} } });
    if (big.ok) expect(big.steps[0]!.noteCode).toBeUndefined();
    const x = line({ lineNo: 3, section: 'destination', basis: 'per_cbm', amount: 12, label: 'CFS' });
    const withExtra = priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], extras: [x], cargo: { weightKg: 300, volumeCbm: 0.5, equipment: {} } });
    if (withExtra.ok) expect(withExtra.steps.find((s) => s.kind === 'extra')).toMatchObject({ qty: 1, total: 12, noteCode: 'lcl_minimum', noteParams: { wm: 0.5 } });
  });
  it('LCL with a volume and no weight is not priced (nothing guessed)', () => {
    const l = line({ lineNo: 2, basis: 'per_cbm', amount: 38 });
    expect(priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: 3, equipment: {} } })).toMatchObject({ ok: false, code: 'no_weight' });
  });
  it('owner 2026-12-08: W/M (LCL per cbm) needs BOTH figures and names what is missing; a per-cbm line off LCL needs the volume; a per-kg line needs the weight', () => {
    const l = line({ lineNo: 2, basis: 'per_cbm', amount: 38 });
    expect(priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: 900, volumeCbm: null, equipment: {} } })).toMatchObject({ ok: false, code: 'no_volume', params: { what: 'volume' } });
    const none = priceFromSheet({ ...base, mode: 'LCL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment: {} } });
    expect(none).toMatchObject({ ok: false, code: 'no_volume_weight', params: { what: 'volume and weight' } });
    // an extra per-cbm line of an LCL lane with one figure: the quote is not made (the line is never worked out from one figure)
    const x = line({ lineNo: 3, section: 'destination', basis: 'per_cbm', amount: 12, label: 'CFS' });
    const f = line({ lineNo: 2, basis: 'per_shipment', amount: 300 });
    expect(priceFromSheet({ ...base, mode: 'LCL', line: f, group: [f], extras: [x], cargo: { weightKg: null, volumeCbm: 3, equipment: {} } })).toMatchObject({ ok: false, code: 'no_weight' });
    expect(quantityOf('per_cbm', 'FTL', { weightKg: null, volumeCbm: 30, equipment: {} })).toMatchObject({ ok: true, q: { qty: 30 } });
    expect(quantityOf('per_cbm', 'FTL', { weightKg: 9000, volumeCbm: null, equipment: {} })).toMatchObject({ ok: false, code: 'no_volume' });
    expect(quantityOf('per_kg', 'LTL', { weightKg: null, volumeCbm: 30, equipment: {} })).toMatchObject({ ok: false, code: 'no_weight' });
  });
  describe('air with weight breaks, chargeable weight and a minimum', () => {
    const rows = [[0, 6.8, 150], [45, 5.9, null], [100, 5.1, null], [300, 4.4, null], [500, 3.9, null], [1000, 3.5, null]].map(([f, r, m], i) => line({ lineNo: i + 2, basis: 'per_kg', amount: r as number, breakFrom: f as number, minCharge: m as number | null, originLocode: 'DEFRA', destLocode: 'QADOH' }));
    const air = (cargo: { weightKg: number | null; volumeCbm: number | null }, surcharges: SheetSurcharge[] = []) => priceFromSheet({ ...base, mode: 'AIR', line: rows[0]!, group: rows, cargo: { ...cargo, equipment: {} }, surcharges });
    it('600 kg and 4.32 cbm: chargeable 4.32 cbm / 6000 cm3 per kg = 720 kg, the 500 kg break (line 6): 720 x 3.90 = 2,808.00; fuel 0.85 per kg adds 612.00', () => {
      const r = air({ weightKg: 600, volumeCbm: 4.32 }, [sur({ lineNo: 9, basis: 'per_kg', amount: 0.85, label: 'Fuel' })]);
      expect(r).toMatchObject({ ok: true, unit: 'per_kg', unitAmount: 3.9, freight: 3420 });
      if (r.ok) {
        expect(r.chargeable).toMatchObject({ chargeableKg: 720, basis: 'volumetric' });
        expect(r.steps[0]).toMatchObject({ kind: 'rate', lineNo: 6, qty: 720, amount: 3.9, total: 2808, breakFromKg: 500 });
        expect(r.steps[1]).toMatchObject({ kind: 'surcharge', lineNo: 9, qty: 720, total: 612 });
      }
    });
    it('900 kg and 1 cbm: actual wins (166.667 kg volumetric): 900 x 3.90 = 3,510.00', () => {
      expect(air({ weightKg: 900, volumeCbm: 1 })).toMatchObject({ ok: true, freight: 3510 });
    });
    it('10 kg: 10 x 6.80 = 68 is under the 150 minimum of the lane: freight 150, and the minimum step says so', () => {
      const r = air({ weightKg: 10, volumeCbm: null });
      expect(r).toMatchObject({ ok: true, freight: 150 });
      if (r.ok) expect(r.steps.map((s) => s.kind)).toEqual(['rate', 'minimum']);
    });
    it('no weight and no volume is not priced', () => { expect(air({ weightKg: null, volumeCbm: null })).toMatchObject({ ok: false }); });
  });
  it('FTL per truck: 2 trucks x 3,400 = 6,800 and a border line of 250 per truck adds 500 (SA to QA only); within one state it adds nothing', () => {
    const l = line({ lineNo: 2, basis: 'per_truck', amount: 3400, originLocode: 'SADMM', destLocode: 'QADOH' });
    const border = sur({ lineNo: 3, kind: 'border', basis: 'per_truck', amount: 250, label: 'Salwa', fromCountry: 'SA', toCountry: 'QA' });
    const cross = { mode: 'FTL' as const, lineIds: new Set(['L2']), originLocode: 'SADMM', destLocode: 'QADOH', equipmentKey: null, originCountry: 'SA', destCountry: 'QA' };
    const r = priceFromSheet({ ...base, mode: 'FTL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment: { trucks: 2 } }, surcharges: applicableSurcharges([border], cross) });
    expect(r).toMatchObject({ ok: true, freight: 7300 });
    expect(applicableSurcharges([border], { ...cross, destCountry: 'SA' })).toEqual([]);
    expect(applicableSurcharges([border], { ...cross, destCountry: 'AE' })).toEqual([]);
    expect(applicableSurcharges([{ ...border, fromCountry: null, toCountry: null }], { ...cross, destCountry: 'AE' })).toHaveLength(1);
    expect(applicableSurcharges([border], { ...cross, mode: 'FCL' })).toEqual([]);
  });
  it('FTL with no truck count is NOT priced for one truck: the line is not priced and the note says to ask the customer or enter it', () => {
    const l = line({ lineNo: 2, basis: 'per_truck', amount: 3400 });
    for (const equipment of [{}, { trucks: 0 }, { trucks: null }]) {
      const r = priceFromSheet({ ...base, mode: 'FTL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment } });
      expect(r).toMatchObject({ ok: false, code: 'no_trucks' });
      expect(r.ok === false && r.why).toMatch(/The RFQ has no truck count: ask the customer or enter it\.$/);
    }
    expect(priceFromSheet({ ...base, mode: 'FTL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment: { trucks: 1 } } })).toMatchObject({ ok: true, freight: 3400 });
  });
  it('LTL per kg with a minimum: 1,800 kg x 0.42 = 756; 600 kg x 0.42 = 252 -> minimum 500', () => {
    const l = line({ lineNo: 2, basis: 'per_kg', amount: 0.42, minCharge: 500 });
    expect(priceFromSheet({ ...base, mode: 'LTL', line: l, group: [l], cargo: { weightKg: 1800, volumeCbm: null, equipment: {} } })).toMatchObject({ ok: true, freight: 756 });
    expect(priceFromSheet({ ...base, mode: 'LTL', line: l, group: [l], cargo: { weightKg: 600, volumeCbm: null, equipment: {} } })).toMatchObject({ ok: true, freight: 500 });
  });
  it('LTL per pallet 6 x 135 = 810 and per cbm 7.2 x 88.5 = 637.20; a percent surcharge of 5 is 40.50 of the pallet freight', () => {
    const p = line({ lineNo: 2, basis: 'per_pallet', amount: 135 });
    expect(priceFromSheet({ ...base, mode: 'LTL', line: p, group: [p], cargo: { weightKg: null, volumeCbm: null, equipment: { pallets: 6 } }, surcharges: [sur({ lineNo: 4, basis: 'percent_of_freight', amount: 5, currency: null })] })).toMatchObject({ ok: true, freight: 850.5 });
    const c = line({ lineNo: 3, basis: 'per_cbm', amount: 88.5 });
    expect(priceFromSheet({ ...base, mode: 'LTL', line: c, group: [c], cargo: { weightKg: null, volumeCbm: 7.2, equipment: {} } })).toMatchObject({ ok: true, freight: 637.2 });
  });
  it('a destination surcharge is a charge of its own, not part of the freight; a rate line of the origin part is too', () => {
    const l = line({ lineNo: 2, basis: 'per_container', amount: 1000 });
    const r = priceFromSheet({ ...base, mode: 'FCL', line: l, group: [l], cargo: { weightKg: null, volumeCbm: null, equipment: { count: 1 } }, surcharges: [sur({ lineNo: 5, basis: 'per_container', amount: 300, section: 'destination', label: 'THC' })], extras: [line({ lineNo: 3, section: 'origin', basis: 'per_shipment', amount: 45, label: 'Docs' })] });
    expect(r).toMatchObject({ ok: true, freight: 1000 });
    if (r.ok) expect(r.steps.filter((s) => s.section !== 'freight').map((s) => [s.section, s.lineNo, s.total])).toEqual([['origin', 3, 45], ['destination', 5, 300]]);
  });
  it('a surcharge that applies to one line only applies there', () => {
    const all = [sur({ lineNo: 5, basis: 'per_container', amount: 10, appliesTo: 'line', lineId: 'L2' })];
    const x = { mode: 'FCL' as const, originLocode: 'CNSHA', destLocode: 'QAHMD', equipmentKey: null, originCountry: 'CN', destCountry: 'QA' };
    expect(applicableSurcharges(all, { ...x, lineIds: new Set(['L2']) })).toHaveLength(1);
    expect(applicableSurcharges(all, { ...x, lineIds: new Set(['L3']) })).toHaveLength(0);
  });
});
