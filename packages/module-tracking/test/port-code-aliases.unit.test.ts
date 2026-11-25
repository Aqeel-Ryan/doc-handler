import { describe, expect, it } from 'vitest';
import { PortResolver } from '@marsa/kernel';
import { portCodeOf } from '../src/legs.ts';

const resolver = new PortResolver([
  { code: 'CNSGH', country: 'CN', name: 'SHANGHAI', source: 'seed', functions: '12345---' },
  { code: 'CNSHA', country: 'CN', name: 'SHANGHAI HONGQIAO INTERNATIONAL APT', source: 'unlocode', functions: '---4----' },
], new Map());

describe('the code saved on a leg', () => {
  it('a sea leg: "Shanghai", "CNSHA" and "CNSGH" are all saved as CNSGH', () => {
    for (const t of ['Shanghai', 'CNSHA', 'CNSGH', 'Shanghai (CNSHA)', 'SHANGHAI CNSHA']) expect(portCodeOf(resolver, t, 'sea')).toBe('CNSGH');
  });
  it('an air leg: CNSHA stays Shanghai Hongqiao Airport', () => {
    expect(portCodeOf(resolver, 'CNSHA', 'air')).toBe('CNSHA');
    expect(portCodeOf(resolver, 'Shanghai Hongqiao International Apt', 'air')).toBe('CNSHA');
  });
});
