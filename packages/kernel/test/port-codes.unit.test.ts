import { describe, expect, it } from 'vitest';
import { canonicalPortCode, SEA_CODE_ALIASES, samePortCode } from '../src/port-codes.ts';
import { PortResolver } from '../src/port-resolver.ts';
import { PortIndex } from '../src/port-index.ts';
import { buildReferenceData } from '../src/reference-data/index.ts';

/** The table as the seed and UNECE leave it: CNSGH the seaport, CNSHA the airport. */
const rows = [
  { code: 'CNSGH', country: 'CN', name: 'SHANGHAI', source: 'seed', functions: '12345---' },
  { code: 'CNSHA', country: 'CN', name: 'SHANGHAI HONGQIAO INTERNATIONAL APT', source: 'unlocode', functions: '---4----' },
  { code: 'CNSHG', country: 'CN', name: 'SHANGHAI PT', source: 'unlocode', functions: '1-------' },
  { code: 'CNNBO', country: 'CN', name: 'NINGBO', source: 'seed', functions: '12-4----' },
  { code: 'QAUMS', country: 'QA', name: 'MESAIEED|UMM SAID', source: 'seed', functions: '1-3-----' },
];
const r = new PortResolver(rows, new Map());

describe('port codes with two spellings', () => {
  it('on a sea leg CNSHA, CNSHG and CNSGH are one place and compare equal; on an air leg CNSHA is not CNSGH', () => {
    for (const a of ['CNSHA', 'CNSHG', 'CNSGH']) for (const b of ['CNSHA', 'CNSHG', 'CNSGH']) expect(samePortCode(a, b)).toBe(true);
    expect(samePortCode('CNSHA', 'CNSGH', 'air')).toBe(false);
    expect(samePortCode('cnsha', ' CNSGH ')).toBe(true);
    expect(samePortCode(null, 'CNSGH')).toBe(false);
    expect(samePortCode('CNSHA', 'CNNBO')).toBe(false);
    expect(canonicalPortCode('CNSHA', 'sea')).toBe('CNSGH');
    expect(canonicalPortCode('CNSHA', 'air')).toBe('CNSHA');
  });
  it('the name "Shanghai" resolves to CNSGH', () => {
    expect(r.resolve('Shanghai')).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(r.resolve('Shanghai, CN')).toMatchObject({ status: 'known', code: 'CNSGH' });
  });
  it('a booking that says CNSHA and a B/L that says CNSGH resolve to the same stored code, so there is nothing to disagree about', () => {
    const booking = r.resolve('CNSHA'), bl = r.resolve('CNSGH');
    expect(booking).toMatchObject({ status: 'known', code: 'CNSGH', via: 'code' });
    expect(bl).toMatchObject({ status: 'known', code: 'CNSGH' });
    expect(r.resolve('CNSHG')).toMatchObject({ status: 'known', code: 'CNSGH' });
  });
  it('an air leg keeps CNSHA: Shanghai Hongqiao Airport', () => {
    expect(r.resolve('CNSHA', null, 'air')).toMatchObject({ status: 'known', code: 'CNSHA', name: 'Shanghai Hongqiao International Apt' });
    expect(r.resolve('CNSGH', null, 'air')).toMatchObject({ code: 'CNSGH' });
  });
  it('a company alias that points at an old code is read as the canonical one on sea legs', () => {
    const a = new PortResolver(rows, new Map([['shanghai harbour', 'CNSHA']]));
    expect(a.resolve('Shanghai harbour')).toMatchObject({ status: 'known', code: 'CNSGH', via: 'alias' });
  });
  it('a code that is an alias but whose canonical row is not loaded still resolves (nothing is lost on the small table)', () => {
    expect(new PortResolver([], new Map()).resolve('QAMES')).toMatchObject({ status: 'known', code: 'QAUMS' });
  });
  it('the other seed fixes: Ningbo and Mesaieed', () => {
    expect(r.resolve('CNNGB')).toMatchObject({ code: 'CNNBO' });
    expect(r.resolve('Ningbo')).toMatchObject({ code: 'CNNBO' });
    expect(r.resolve('QAMES')).toMatchObject({ code: 'QAUMS' });
    expect(r.resolve('Mesaieed')).toMatchObject({ code: 'QAUMS' });
  });
  it('the port index (enquiries, file match) and the reference data (extraction) agree', () => {
    const idx = new PortIndex(rows);
    expect(idx.resolve('CNSHA')?.code).toBe('CNSGH');
    expect(idx.resolve('Shanghai')?.code).toBe('CNSGH');
    const ref = buildReferenceData({ unlocode: rows.map((x) => ({ code: x.code, country: x.country, timezone: null, names: x.name.split('|') })), scac: [], currency: [], fx: [], complete: { unlocode: false, scac: false, currency: false } });
    expect(ref.placeByName('Shanghai')?.code).toBe('CNSGH');
  });
  it('every alias points at a different code and no alias is itself a canonical code', () => {
    for (const [a, c] of Object.entries(SEA_CODE_ALIASES)) { expect(a).not.toBe(c); expect(SEA_CODE_ALIASES[c]).toBeUndefined(); }
  });
});
