import { describe, expect, it } from 'vitest';
import { computeCustoms, INCOTERM_INCLUDES, type ValueInput } from '../src/customs-value.ts';

const base = (o: Partial<ValueInput> = {}): ValueInput => ({
  incoterm: 'FOB', currency: 'USD', freight: 100, insurance: 20, other: null, customsCurrency: 'QAR', rate: { value: 3.64, source: 'Central bank bulletin', date: '2026-11-20' }, vatPercent: null, deemedInsurance: null, originCharges: null, inlandPlace: false, placeBeyondPort: false, postArrivalTransport: null, includedDutyVat: null, shownSeparately: false, separatelyEvidence: null,
  lines: [{ lineNo: 1, value: 1000, dutyPercent: 5 }, { lineNo: 2, value: 1000, dutyPercent: 10 }], ...o,
});

describe('specific duty is never counted as zero', () => {
  it('a specific-duty line is left out of the total, says so on the line, and the total says how many lines it excludes', () => {
    const r = computeCustoms(base({ lines: [{ lineNo: 1, value: 1000, dutyPercent: 5 }, { lineNo: 2, value: 1000, dutyPercent: null, specificDuty: true, specificText: 'QAR 2 per kg' }] }));
    expect(r.lines[1]).toMatchObject({ duty: null, notEstimated: 'Not estimated: specific duty (QAR 2 per kg)' });
    expect(r.excludedSpecific).toEqual([2]);
    expect(r.duty).toBe(192.92); // line 1 only
    expect(r.notes).toContain('Estimate excludes 1 line with specific duty.');
    expect(r.problems).toEqual([]);
  });
  it('when every line has a specific duty there is no total at all, not a zero', () => {
    const r = computeCustoms(base({ lines: [{ lineNo: 1, value: 1000, dutyPercent: null, specificDuty: true, specificText: 'x' }] }));
    expect(r.duty).toBeNull();
    expect(r.excludedSpecific).toEqual([1]);
    expect(r.notes.join(' ')).toMatch(/excludes 1 line/);
  });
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
  it('EXW adds the origin charges that are entered; without them the value is not estimated and the charges are named as missing', () => {
    const r = computeCustoms(base({ incoterm: 'EXW', originCharges: 150 }));
    expect(r.originAdded).toBe(150);
    expect(r.cifInvoiceCurrency).toBe(2270); // 2000 + 150 + 100 + 20
    const missing = computeCustoms(base({ incoterm: 'EXW' }));
    expect(missing.problems[0]).toMatch(/Origin charges .* are not entered, and EXW does not include them/);
    expect(computeCustoms(base({ incoterm: 'FCA', inlandPlace: false })).originAdded).toBe(0);
    expect(computeCustoms(base({ incoterm: 'FCA', inlandPlace: true })).problems[0]).toMatch(/FCA at an inland place/);
  });
  it('DDP with delivery and duty shown separately on the invoice: they are taken out, with the evidence named', () => {
    const r = computeCustoms(base({ incoterm: 'DDP', freight: null, insurance: null, postArrivalTransport: 200, includedDutyVat: 300, shownSeparately: true, separatelyEvidence: 'invoice page 2, lines 8 and 9' }));
    expect(r.deducted).toBe(500);
    expect(r.cifInvoiceCurrency).toBe(1500);
    expect(r.findings).toEqual([]);
    expect(r.notes.join(' ')).toMatch(/invoice page 2, lines 8 and 9/);
  });
  it('DDP not shown separately: nothing is deducted and a finding says so', () => {
    const r = computeCustoms(base({ incoterm: 'DDP', freight: null, insurance: null, postArrivalTransport: 200, includedDutyVat: 300, shownSeparately: false }));
    expect(r.deducted).toBe(0);
    expect(r.cifInvoiceCurrency).toBe(2000);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ ruleId: 'CUSTOMS.value.delivery_not_separate', severity: 'high' });
  });
  it('"shown separately" without saying where is not enough to deduct', () => {
    const r = computeCustoms(base({ incoterm: 'DAP', postArrivalTransport: 200, shownSeparately: true, separatelyEvidence: ' ' }));
    expect(r.deducted).toBe(0);
    expect(r.problems.join(' ')).toMatch(/Say where on the invoice/);
  });
  it('CPT/CIP deduct only when the named place is beyond the port of entry', () => {
    expect(computeCustoms(base({ incoterm: 'CIP', postArrivalTransport: 100, shownSeparately: true, separatelyEvidence: 'p1', placeBeyondPort: false })).deducted).toBe(0);
    expect(computeCustoms(base({ incoterm: 'CIP', postArrivalTransport: 100, shownSeparately: true, separatelyEvidence: 'p1', placeBeyondPort: true })).deducted).toBe(100);
  });
  it('FOB uninsured: with no deemed-insurance rule insurance is required; with a percentage it is applied; rule text is only shown', () => {
    expect(computeCustoms(base({ insurance: null })).problems).toContain('Insurance is not entered, and FOB does not include it.');
    const pct = computeCustoms(base({ insurance: null, deemedInsurance: { percent: 1 } }));
    expect(pct.insuranceAdded).toBe(20);
    expect(pct.notes.join(' ')).toMatch(/deemed insurance/);
    const text = computeCustoms(base({ insurance: null, deemedInsurance: { text: 'one percent of the goods value' } }));
    expect(text.problems).toContain('Insurance is not entered, and FOB does not include it.');
    expect(text.notes.join(' ')).toMatch(/one percent of the goods value/);
    expect(computeCustoms(base({ insurance: 35, deemedInsurance: { percent: 1 } })).insuranceAdded).toBe(35);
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
  it('the same currency needs no rate; a line without a rate or with a duty per unit is named and the total duty is not given', () => {
    const r = computeCustoms(base({ currency: 'QAR', rate: null, lines: [{ lineNo: 1, value: 1000, dutyPercent: null }, { lineNo: 2, value: 1000, dutyPercent: 10, specificDuty: true }] }));
    expect(r.cif).toBe(2120);
    expect(r.duty).toBeNull();
    expect(r.problems).toEqual(['Line 1 has no duty rate (its code is missing or not in the tariff).']);
    expect(r.lines[1]!.notEstimated).toBe('Not estimated: specific duty (rate per unit)');
  });
  it('no lines, an unknown Incoterm and a line with no value are problems', () => {
    expect(computeCustoms(base({ lines: [] })).problems).toEqual(['There are no goods lines.']);
    expect(computeCustoms(base({ incoterm: null })).problems[0]).toMatch(/Incoterm is not known/);
    expect(computeCustoms(base({ lines: [{ lineNo: 1, value: null, dutyPercent: 5 }] })).problems).toContain('Every line needs its value.');
  });
});

describe('the duty base is the country profile’s', () => {
  const lines = [{ lineNo: 1, value: 1000, dutyPercent: 10 }];
  it('CIF (the default) charges duty on goods plus freight and insurance; FOB on the goods alone, and says so', () => {
    const cif = computeCustoms(base({ lines, incoterm: 'FOB', freight: 100, insurance: 20, customsCurrency: 'USD', currency: 'USD' }));
    expect(cif.cif).toBe(1120); expect(cif.duty).toBe(112);
    const fob = computeCustoms(base({ lines, incoterm: 'FOB', freight: 100, insurance: 20, customsCurrency: 'USD', currency: 'USD', dutyBase: 'FOB' }));
    expect(fob.cif).toBe(1000); expect(fob.duty).toBe(100);
    expect(fob.notes.join(' ')).toMatch(/without freight and insurance \(FOB\)/);
  });
});
