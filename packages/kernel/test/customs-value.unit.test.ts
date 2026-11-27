import { describe, expect, it } from 'vitest';
import { computeCustoms, INCOTERM_INCLUDES, type ValueInput } from '../src/customs-value.ts';

const base = (o: Partial<ValueInput> = {}): ValueInput => ({
  incoterm: 'FOB', currency: 'USD', freight: 100, insurance: 20, other: null, customsCurrency: 'QAR', rate: { value: 3.64, source: 'Central bank bulletin', date: '2026-11-20' }, vatPercent: null, insurancePercent: null,
  lines: [{ lineNo: 1, value: 1000, dutyPercent: 5 }, { lineNo: 2, value: 1000, dutyPercent: 10 }], ...o,
});

describe('customs value', () => {
  it('FOB: freight and insurance are added, converted at the entered rate, allocated to lines by value, and the duty follows each line', () => {
    const r = computeCustoms(base());
    expect(r.goodsValue).toBe(2000);
    expect(r.cifInvoiceCurrency).toBe(2120);
    expect(r.cif).toBe(7716.8);
    expect(r.lines.map((l) => [l.cif, l.duty])).toEqual([[3858.4, 192.92], [3858.4, 385.84]]);
    expect(r.duty).toBe(578.76);
    expect(r.problems).toEqual([]);
  });
  it('import VAT is on the customs value plus duty, and only when a rate is configured', () => {
    expect(computeCustoms(base()).vat).toBeNull();
    expect(computeCustoms(base()).notes.join(' ')).toMatch(/No import VAT rate is configured/);
    const r = computeCustoms(base({ vatPercent: 5 }));
    expect(r.vatBase).toBe(8295.56);
    expect(r.vat).toBe(414.78);
  });
  it('CIF terms add nothing; CFR adds only insurance; the entered freight is ignored when the price already has it', () => {
    expect(computeCustoms(base({ incoterm: 'CIF' })).cifInvoiceCurrency).toBe(2000);
    expect(computeCustoms(base({ incoterm: 'CFR' })).cifInvoiceCurrency).toBe(2020);
    expect(Object.keys(INCOTERM_INCLUDES)).toHaveLength(11);
  });
  it('a delivered term says charges after arrival may need to come out', () => {
    expect(computeCustoms(base({ incoterm: 'DAP' })).notes.join(' ')).toMatch(/delivered term/);
  });
  it('missing freight, insurance or exchange rate are named, never defaulted, and the CIF and duty are not estimated', () => {
    const noFreight = computeCustoms(base({ freight: null }));
    expect(noFreight.problems).toContain('Freight is not entered, and FOB does not include it.');
    const noRate = computeCustoms(base({ rate: null }));
    expect(noRate.cif).toBeNull();
    expect(noRate.duty).toBeNull();
    expect(noRate.problems[0]).toMatch(/No exchange rate from USD to QAR/);
    expect(computeCustoms(base({ insurance: null })).problems).toContain('Insurance is not entered, and FOB does not include it.');
  });
  it('a configured insurance rate stands in for an insurance that was not entered, and says so', () => {
    const r = computeCustoms(base({ insurance: null, insurancePercent: 1 }));
    expect(r.insuranceAdded).toBe(20);
    expect(r.notes.join(' ')).toMatch(/configured 1%/);
  });
  it('the same currency needs no rate; a line without a rate or with a duty per unit is named and the total duty is not given', () => {
    const r = computeCustoms(base({ currency: 'QAR', rate: null, lines: [{ lineNo: 1, value: 1000, dutyPercent: null }, { lineNo: 2, value: 1000, dutyPercent: 10, specificDuty: true }] }));
    expect(r.cif).toBe(2120);
    expect(r.duty).toBeNull();
    expect(r.problems).toEqual(expect.arrayContaining(['Line 1 has no duty rate (its code is missing or not in the tariff).', 'Line 2 has a duty per unit, which is not estimated here.']));
  });
  it('no lines, an unknown Incoterm and a line with no value are problems', () => {
    expect(computeCustoms(base({ lines: [] })).problems).toEqual(['There are no goods lines.']);
    expect(computeCustoms(base({ incoterm: null })).problems[0]).toMatch(/Incoterm is not known/);
    expect(computeCustoms(base({ lines: [{ lineNo: 1, value: null, dutyPercent: 5 }] })).problems).toContain('Every line needs its value.');
  });
});
