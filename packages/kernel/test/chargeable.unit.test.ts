import { describe, expect, it } from 'vitest';
import { chargeableWeight, DEFAULT_VOLUMETRIC_DIVISOR } from '../src/index.ts';

describe('the chargeable weight (one function, the company divisor)', () => {
  it('the default divisor is 6000', () => { expect(DEFAULT_VOLUMETRIC_DIVISOR).toBe(6000); });
  it('divisor 6000: 1 cbm is 166.667 kg', () => {
    expect(chargeableWeight({ actualKg: null, volumeCbm: 1, divisor: 6000 })).toMatchObject({ chargeableKg: 166.667, volumetricKg: 166.667, basis: 'volumetric', divisor: 6000 });
  });
  it('divisor 5000: 1 cbm is 200 kg; divisor 7000: 1 cbm is 142.857 kg', () => {
    expect(chargeableWeight({ actualKg: null, volumeCbm: 1, divisor: 5000 })!.chargeableKg).toBe(200);
    expect(chargeableWeight({ actualKg: null, volumeCbm: 1, divisor: 7000 })!.chargeableKg).toBe(142.857);
  });
  it('the actual weight wins when it is heavier', () => {
    expect(chargeableWeight({ actualKg: 300, volumeCbm: 1, divisor: 6000 })).toMatchObject({ chargeableKg: 300, basis: 'actual', volumetricKg: 166.667 });
  });
  it('the volume wins when it is heavier', () => {
    expect(chargeableWeight({ actualKg: 100, volumeCbm: 1, divisor: 6000 })).toMatchObject({ chargeableKg: 166.667, basis: 'volumetric', actualKg: 100 });
  });
  it('neither a weight nor a volume gives null', () => {
    expect(chargeableWeight({ actualKg: null, volumeCbm: null, divisor: 6000 })).toBeNull();
    expect(chargeableWeight({ actualKg: 0, volumeCbm: 0, divisor: 6000 })).toBeNull();
  });
  it('a divisor that is not above zero throws', () => {
    for (const divisor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => chargeableWeight({ actualKg: 1, volumeCbm: 1, divisor })).toThrow(/divisor/);
  });
});
