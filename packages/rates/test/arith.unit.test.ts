import { describe, expect, it } from 'vitest';
import { airFreight, chargeableWeight, normaliseBreaks, revenueTons, roadFreight, surchargeTotal } from '../src/arith.ts';

/** Golden figures for air and road pricing, worked by hand (ported from the old air-road tests, with their numbers). Every rate here is made up for the test. */
describe('chargeable weight (the kernel function, re-exported)', () => {
  it('is the greater of actual and volumetric: 600 kg actual, 4.32 cbm at divisor 6000 = 720 kg volumetric', () => {
    expect(chargeableWeight({ actualKg: 600, volumeCbm: 4.32, divisor: 6000 })).toMatchObject({ chargeableKg: 720, basis: 'volumetric', volumetricKg: 720, actualKg: 600 });
  });
  it('1 cbm is 166.667 kg at divisor 6000', () => {
    expect(chargeableWeight({ actualKg: null, volumeCbm: 1, divisor: 6000 })).toMatchObject({ chargeableKg: 166.667, volumetricKg: 166.667, basis: 'volumetric' });
  });
  it('actual wins when it is heavier: 900 kg actual, 4.32 cbm', () => {
    expect(chargeableWeight({ actualKg: 900, volumeCbm: 4.32, divisor: 6000 })).toMatchObject({ chargeableKg: 900, basis: 'actual' });
  });
  it('a different divisor: 5000 gives 864 kg for the same volume', () => {
    expect(chargeableWeight({ actualKg: 600, volumeCbm: 4.32, divisor: 5000 })!.chargeableKg).toBe(864);
  });
  it('only one of the two is enough; neither is null', () => {
    expect(chargeableWeight({ actualKg: 250.3, volumeCbm: null, divisor: 6000 })!.chargeableKg).toBe(250.3);
    expect(chargeableWeight({ actualKg: null, volumeCbm: 1.2, divisor: 6000 })).toMatchObject({ chargeableKg: 200, basis: 'volumetric' });
    expect(chargeableWeight({ actualKg: null, volumeCbm: null, divisor: 6000 })).toBeNull();
    expect(() => chargeableWeight({ actualKg: 1, volumeCbm: 1, divisor: 0 })).toThrow(/divisor/);
  });
});

describe('LCL weight or measure', () => {
  it('is the greater of the cbm and the tonnes, never under 1: 4 cbm 2,500 kg is 4; 2 cbm 3,200 kg is 3.2; 0.4 cbm 100 kg is 1', () => {
    expect(revenueTons(4, 2500)).toBe(4);
    expect(revenueTons(2, 3200)).toBe(3.2);
    expect(revenueTons(0.4, 100)).toBe(1);
  });
});

describe('air weight breaks', () => {
  // made-up lane: 0 kg 6.80, 45 kg 5.90, 100 kg 5.10, 300 kg 4.40, 500 kg 3.90, 1000 kg 3.50 per kg, minimum 150
  const breaks = [{ fromKg: 0, ratePerKg: 6.8 }, { fromKg: 45, ratePerKg: 5.9 }, { fromKg: 100, ratePerKg: 5.1 }, { fromKg: 300, ratePerKg: 4.4 }, { fromKg: 500, ratePerKg: 3.9 }, { fromKg: 1000, ratePerKg: 3.5 }];
  it('720 kg falls in the 500 kg break: 720 x 3.90 = 2808.00', () => {
    expect(airFreight({ breaks, chargeableKg: 720, minimum: 150 })).toMatchObject({ charge: 2808, ratePerKg: 3.9, breakFromKg: 500, minimumApplied: false });
  });
  it('the break is the highest one at or below the weight: 100 kg is the 100 kg break, 99.9 kg the 45 kg break', () => {
    expect(airFreight({ breaks, chargeableKg: 100 })).toMatchObject({ breakFromKg: 100, charge: 510 });
    expect(airFreight({ breaks, chargeableKg: 99.9 })).toMatchObject({ breakFromKg: 45, charge: 589.41 });
  });
  it('the minimum charge applies below it: 10 kg x 6.80 = 68 < 150', () => {
    const r = airFreight({ breaks, chargeableKg: 10, minimum: 150 });
    expect(r).toMatchObject({ charge: 150, minimumApplied: true });
    expect(r.notes[0]).toMatch(/minimum charge \(150\)/);
  });
  it('the higher-break comparison is off unless asked; on, 950 kg (950 x 3.90 = 3705) is charged as 1000 kg x 3.50 = 3500 and says so', () => {
    expect(airFreight({ breaks, chargeableKg: 950 }).charge).toBe(3705);
    const r = airFreight({ breaks, chargeableKg: 950, considerHigherBreak: true });
    expect(r).toMatchObject({ charge: 3500, breakFromKg: 1000, chargedKg: 1000 });
    expect(r.notes[0]).toMatch(/1000 kg break.*costs less/);
    expect(airFreight({ breaks, chargeableKg: 720, considerHigherBreak: true }).charge).toBe(2808);
  });
  it('the sheet\'s own breaks: two work, unsorted input is sorted, bad input is refused', () => {
    expect(airFreight({ breaks: [{ fromKg: 100, ratePerKg: 2 }, { fromKg: 0, ratePerKg: 3 }], chargeableKg: 150 }).charge).toBe(300);
    expect(() => normaliseBreaks([])).toThrow(/at least one/);
    expect(() => normaliseBreaks([{ fromKg: 0, ratePerKg: 1 }, { fromKg: 0, ratePerKg: 2 }])).toThrow(/Two breaks/);
    expect(() => normaliseBreaks([{ fromKg: 0, ratePerKg: 0 }])).toThrow(/above zero/);
  });
  it('per-kg fuel and security surcharges are charged on the chargeable weight: 720 x 0.85 + 720 x 0.12 = 698.40', () => {
    const a = surchargeTotal({ basis: 'per_kg', amount: 0.85, qtyKg: 720, freight: 2808 })!, b = surchargeTotal({ basis: 'per_kg', amount: 0.12, qtyKg: 720, freight: 2808 })!;
    expect(a.total).toBe(612); expect(b.total).toBe(86.4); expect(a.total + b.total).toBeCloseTo(698.4, 2);
  });
});

describe('road', () => {
  it('FTL: 2 trucks x 3,400 = 6,800; no truck count is NOT one truck: it throws, like a missing pallet count', () => {
    expect(roadFreight({ basis: 'per_truck', rate: 3400, trucks: 2 })).toMatchObject({ charge: 6800, qty: 2, unit: 'truck' });
    expect(() => roadFreight({ basis: 'per_truck', rate: 3400 })).toThrow(/no truck count/);
    expect(() => roadFreight({ basis: 'per_truck', rate: 3400, trucks: 0 })).toThrow(/no truck count/);
  });
  it('LTL per kg, per pallet, per cbm, each with a minimum', () => {
    expect(roadFreight({ basis: 'per_kg', rate: 0.42, weightKg: 1800, minimum: 500 })).toMatchObject({ charge: 756, minimumApplied: false });
    expect(roadFreight({ basis: 'per_kg', rate: 0.42, weightKg: 600, minimum: 500 })).toMatchObject({ charge: 500, minimumApplied: true });
    expect(roadFreight({ basis: 'per_pallet', rate: 135, pallets: 6 }).charge).toBe(810);
    expect(roadFreight({ basis: 'per_cbm', rate: 88.5, volumeCbm: 7.2 }).charge).toBe(637.2);
  });
  it('a quantity the rate is charged on that the job lacks is an error, never a guess', () => {
    expect(() => roadFreight({ basis: 'per_pallet', rate: 135 })).toThrow(/no pallet count/);
    expect(() => roadFreight({ basis: 'per_kg', rate: 1, weightKg: 0 })).toThrow(/no weight/);
  });
  it('GCC border-crossing lines: per truck x trucks, per kg, per pallet, per shipment, percent of freight', () => {
    expect(surchargeTotal({ basis: 'per_truck', amount: 250, trucks: 2, freight: 0 })!.total).toBe(500);
    expect(surchargeTotal({ basis: 'per_kg', amount: 0.02, qtyKg: 1800, freight: 0 })!.total).toBe(36);
    expect(surchargeTotal({ basis: 'per_pallet', amount: 15, pallets: 6, freight: 0 })!.total).toBe(90);
    expect(surchargeTotal({ basis: 'per_shipment', amount: 120, freight: 0 })!.total).toBe(120);
    expect(surchargeTotal({ basis: 'percent_of_freight', amount: 5, freight: 810 })!.total).toBe(40.5);
    expect(surchargeTotal({ basis: 'per_pallet', amount: 15, freight: 0 })).toBeNull();
    expect(surchargeTotal({ basis: 'per_truck', amount: 250, freight: 0 })).toBeNull();   // no truck count is not one truck
    expect(surchargeTotal({ basis: 'per_truck', amount: 250, trucks: null, freight: 0 })).toBeNull();
  });
});
