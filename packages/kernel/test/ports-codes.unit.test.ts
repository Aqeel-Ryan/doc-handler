import { describe, expect, it } from 'vitest';
import { canonicalPortCode, portModeOfLane, SEA_CODE_ALIASES, samePortCode } from '../src/ports/index.ts';
import { PortResolver } from '../src/ports/index.ts';

/** The table as UNECE 2025-1 has it: CNSGH the seaport, CNSHA the airport. */
const rows = [
  { code: 'CNSGH', country: 'CN', name: 'Shanghai', functions: '12345---' },
  { code: 'CNSHA', country: 'CN', name: 'Shanghai Hongqiao International Apt', functions: '---4----' },
  { code: 'CNSHG', country: 'CN', name: 'Shanghai Pt', functions: '1-------' },
  { code: 'CNNBO', country: 'CN', name: 'Ningbo', functions: '12-4----' },
  { code: 'CNNGB', country: 'CN', name: 'Ningbo Lishe International Apt', functions: '---4----' },
  { code: 'QAUMS', country: 'QA', name: "Umm Sa'id (Mesaieed)", functions: '1-3-----' },
];
const r = new PortResolver(rows);

describe('port codes with two spellings', () => {
  it('on a sea leg CNSHA, CNSHG and CNSGH are one place; on an air leg CNSHA is not CNSGH', () => {
    for (const a of ['CNSHA', 'CNSHG', 'CNSGH']) for (const b of ['CNSHA', 'CNSHG', 'CNSGH']) expect(samePortCode(a, b)).toBe(true);
    expect(samePortCode('CNSHA', 'CNSGH', 'air')).toBe(false);
    expect(samePortCode('cnsha', ' CNSGH ')).toBe(true);
    expect(samePortCode(null, 'CNSGH')).toBe(false);
    expect(samePortCode('CNSHA', 'CNNBO')).toBe(false);
    expect(canonicalPortCode('CNSHA', 'sea')).toBe('CNSGH');
    expect(canonicalPortCode('CNSHA', 'road')).toBe('CNSGH');
    expect(canonicalPortCode('CNSHA', 'air')).toBe('CNSHA');
  });
  it('a booking that says CNSHA and a B/L that says CNSGH resolve to the same code on a sea leg', () => {
    expect(r.resolve('CNSHA')).toMatchObject({ status: 'known', code: 'CNSGH', via: 'code' });
    expect(r.resolve('CNSGH')).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(r.resolve('CNSHG')).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(r.resolve('CNNGB')).toMatchObject({ code: 'CNNBO' });
  });
  it('uses an explicit country to resolve a locality and ignores legacy bare-country aliases', () => {
    const ports = r.withAliases(new Map([['cn', 'CNNBO'], ['cn shanghai', 'QADOH']]));
    expect(ports.resolve('CN')).toMatchObject({ status: 'uncertain', suggestions: [] });
    expect(ports.resolve('CN, Ningbo')).toMatchObject({ status: 'known', code: 'CNNBO' });
    expect(ports.resolve('Shanghai, CN')).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(ports.resolve('CN, Shanghai')).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(ports.suggest('CN, Ningbo', null)[0]?.code).toBe('CNNBO');
  });
  it('an air leg keeps CNSHA: Shanghai Hongqiao Airport', () => {
    expect(r.resolve('CNSHA', null, 'air')).toMatchObject({ status: 'known', code: 'CNSHA', name: 'Shanghai Hongqiao International Apt' });
  });
  it('a company alias that points at an old code is read as the canonical one on sea legs', () => {
    expect(new PortResolver(rows, new Map([['shanghai harbour', 'CNSHA']])).resolve('Shanghai harbour')).toMatchObject({ status: 'known', code: 'CNSGH', via: 'alias' });
  });
  it('QAMES is not in the table: a code that is only an alias still resolves', () => {
    expect(new PortResolver([]).resolve('QAMES')).toMatchObject({ status: 'known', code: 'QAUMS' });
  });
  it('every alias points at a different code and no alias is itself a canonical code', () => {
    for (const [a, c] of Object.entries(SEA_CODE_ALIASES)) { expect(a).not.toBe(c); expect(SEA_CODE_ALIASES[c]).toBeUndefined(); }
  });
  it('lane modes map to place modes', () => {
    expect(['FCL', 'LCL', 'AIR', 'FTL', 'LTL'].map((m) => portModeOfLane(m as 'FCL'))).toEqual(['sea', 'sea', 'air', 'road', 'road']);
  });
});

import { plainPlaceName } from '../src/ports/port-codes.ts';
describe('plainPlaceName (round 5.4, P3)', () => {
  it('drops the UNECE gazetteer label and writes capitals in title case; a plain name stays', () => {
    expect(plainPlaceName('BGN/PCGN1956 - HAMAD')).toBe('Hamad');
    expect(plainPlaceName('BGN/PCGN1956 - JEBEL ALI')).toBe('Jebel Ali');
    expect(plainPlaceName('Doha')).toBe('Doha');
    expect(plainPlaceName('São Paulo')).toBe('São Paulo');
  });
});
