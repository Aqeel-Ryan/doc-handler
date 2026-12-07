import { describe, expect, it } from 'vitest';
import { isWm } from '../src/wm.ts';

describe('the ONE W/M rule (charge reader, totalFor, tariff, rate sheets)', () => {
  it('W/M on LCL, on an unknown mode, and when the partner wrote W/M or R/T; otherwise on the volume', () => {
    expect(isWm('LCL')).toBe(true);
    expect(isWm(null)).toBe(true);
    expect(isWm(undefined)).toBe(true);
    expect(isWm('FCL')).toBe(false);
    expect(isWm('AIR')).toBe(false);
    expect(isWm('FTL', '')).toBe(false);
    expect(isWm('FCL', 'W/M')).toBe(true);
    expect(isWm('AIR', 'r/t')).toBe(true);
    expect(isWm('FCL', 'cbm')).toBe(false);
  });
});
