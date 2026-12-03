import { describe, expect, it } from 'vitest';
import { equipmentLine } from '../src/service/request-text.ts';

describe('the equipment line in Arabic agrees its counted nouns', () => {
  it('pallets and pieces', () => {
    const p = (n: number) => equipmentLine('LTL', { pallets: n }, 'ar');
    expect(p(1)).toBe('منصة واحدة'); expect(p(2)).toBe('منصتين'); expect(p(5)).toBe('5 منصات'); expect(p(11)).toBe('11 منصةً'); expect(p(28)).toBe('28 منصةً');
    const q = (n: number) => equipmentLine('AIR', { pieces: n }, 'ar');
    expect(q(1)).toBe('قطعة واحدة'); expect(q(5)).toBe('5 قطع'); expect(q(12)).toBe('12 قطعةً');
  });
  it('English is unchanged', () => { expect(equipmentLine('LTL', { pallets: 5 })).toBe('5 pallets'); });
});
