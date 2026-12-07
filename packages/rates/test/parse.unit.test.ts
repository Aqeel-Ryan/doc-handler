import { describe, expect, it } from 'vitest';
import { PortResolver } from '@spot/kernel';
import { containerSize, parseSheetCsv, readNumber, templateCsv, SHEET_MODES } from '../src/index.ts';

const rows = [
  { code: 'CNSGH', country: 'CN', name: 'Shanghai', functions: '1-------' }, { code: 'QAHMD', country: 'QA', name: 'BGN/PCGN1956 - HAMAD', functions: '1-------' },
  { code: 'DEFRA', country: 'DE', name: 'Frankfurt', functions: '1--45---', iata: 'FRA' }, { code: 'QADOH', country: 'QA', name: 'Doha', functions: '1--45---', iata: 'DOH' },
  { code: 'SADMM', country: 'SA', name: 'Dammam', functions: '1-3-----' },
];
const resolver = new PortResolver(rows);

describe('numbers and sizes', () => {
  it('reads a rate the way a person writes it', () => {
    expect(readNumber('2,400')).toBe(2400);
    expect(readNumber('2,400.50')).toBe(2400.5);
    expect(readNumber('1.250,75')).toBe(1250.75);
    expect(readNumber('USD 3.7')).toBe(3.7);
    expect(readNumber('0,42')).toBe(0.42);
    expect(readNumber('abc')).toBeNull();
    expect(readNumber('-5')).toBeNull();
  });
  it('a container size is the same size however it is written', () => {
    expect(['40 HC', "40'HC", '40hq', '40HC'].map(containerSize)).toEqual(['40HC', '40HC', '40HC', '40HC']);
    expect(['20ft', '20DC', "20'"].map(containerSize)).toEqual(['20GP', '20GP', '20GP']);
    expect(containerSize('45XX')).toBeNull();
  });
});

describe('the templates', () => {
  it('each mode\'s template reads without a problem through the same place rules as an RFQ', () => {
    for (const mode of SHEET_MODES) {
      const p = parseSheetCsv(templateCsv(mode), { mode, currency: 'USD', resolver });
      const bad = p.problems.filter((x) => !/^(origin|destination)_/.test(x.code));   // the example towns are not all in this tiny table; everything else must be clean
      expect(bad, mode).toEqual([]);
    }
  });
  it('air template: the airport codes read, the weight breaks are rows of one lane', () => {
    const p = parseSheetCsv(templateCsv('AIR').replace('Frankfurt', 'FRA'), { mode: 'AIR', currency: 'USD', resolver });
    expect(p.problems).toEqual([]);
    expect(p.lines.map((l) => [l.originLocode, l.destLocode, l.breakFrom, l.breakTo, l.amount])).toEqual([['DEFRA', 'QADOH', 0, 45, 6.8], ['DEFRA', 'QADOH', 45, 100, 5.9], ['DEFRA', 'QADOH', 100, null, 5.1]]);
    expect(p.lines[0]!.minCharge).toBe(150);
    expect(p.surcharges.map((s) => [s.label, s.basis, s.amount])).toEqual([['Fuel surcharge', 'per_kg', 0.85], ['Security surcharge', 'per_kg', 0.12]]);
  });
  it('a border line names the GCC crossing; a surcharge can apply to a later line; a percent is a percent', () => {
    const csv = ['type,origin,destination,basis,rate,label,from_country,to_country,applies_to', 'surcharge,,,%,5,Fuel,,,3', 'rate,SADMM,QADOH,per truck,3400,Road,,,', 'border,,,per truck,250,Salwa,SA,QA,'].join('\n');
    const p = parseSheetCsv(csv, { mode: 'FTL', currency: 'SAR', resolver });
    expect(p.problems).toEqual([]);
    expect(p.surcharges.map((s) => [s.kind, s.basis, s.appliesLineNo, s.fromCountry, s.toCountry])).toEqual([['surcharge', 'percent_of_freight', 3, null, null], ['border', 'per_truck', null, 'SA', 'QA']]);
    expect(parseSheetCsv(csv.replace('SA,QA', 'TR,QA'), { mode: 'FTL', currency: 'SAR', resolver }).problems.map((x) => x.code)).toEqual(['country_bad']);
  });
});

describe('currency written as an unambiguous name (the one table in the kernel)', () => {
  const rowsOf = (cur: string) => ['type,origin,destination,equipment,basis,rate,currency', `rate,CNSGH,QAHMD,40HC,per container,5200,${cur}`].join('\n');
  it('RMB in a row is CNY, so it is the sheet\'s own currency; "$" and "dollar" are another currency than CNY and are a problem, as before', () => {
    expect(parseSheetCsv(rowsOf('RMB'), { mode: 'FCL', currency: 'CNY', resolver }).problems).toEqual([]);
    expect(parseSheetCsv(rowsOf('rmb'), { mode: 'FCL', currency: 'RMB', resolver }).problems).toEqual([]);   // the sheet's currency is read the same way
    for (const bad of ['$', 'dollar']) expect(parseSheetCsv(rowsOf(bad), { mode: 'FCL', currency: 'CNY', resolver }).problems.map((x) => x.code), bad).toEqual(['currency_other']);
  });
});
