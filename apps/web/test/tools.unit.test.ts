import { describe, expect, it } from 'vitest';
import { asText, blank, check, FIELDS, REQUIRED } from '../lib/tools/consignment';
import { computeDnD, countDays } from '../lib/tools/demurrage';
import { INCOTERMS, sellerDuties } from '../lib/tools/incoterms';
import { computeRoi, EXAMPLE, fromQuery, toQuery } from '../lib/tools/roi';

describe('Incoterms 2020 reference', () => {
  const by = (c: string) => INCOTERMS.find((i) => i.code === c)!;
  it('has the eleven rules of 2020, each with both languages and a note', () => {
    expect(INCOTERMS.map((i) => i.code)).toEqual(['EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP', 'FAS', 'FOB', 'CFR', 'CIF']);
    for (const i of INCOTERMS) {
      for (const s of [i.en, i.ar, i.risk.en, i.risk.ar, i.note.en, i.note.ar]) expect(s.length, i.code).toBeGreaterThan(5);
      expect(i.ar, i.code).toMatch(/[؀-ۿ]/); expect(i.risk.ar, i.code).toMatch(/[؀-ۿ]/); expect(i.note.ar, i.code).toMatch(/[؀-ۿ]/);
    }
  });
  it('the four sea-only rules are FAS, FOB, CFR and CIF; the other seven suit any mode', () => {
    expect(INCOTERMS.filter((i) => i.modes === 'sea').map((i) => i.code)).toEqual(['FAS', 'FOB', 'CFR', 'CIF']);
    expect(INCOTERMS.filter((i) => i.modes === 'any')).toHaveLength(7);
  });
  it('the allocation follows the rules: the seller clears export in every rule but EXW; the buyer clears import in every rule but DDP; only CIF and CIP carry insurance; only DPU has the seller unload', () => {
    expect(INCOTERMS.filter((i) => i.exportClearance === 'buyer').map((i) => i.code)).toEqual(['EXW']);
    expect(INCOTERMS.filter((i) => i.importClearance === 'seller').map((i) => i.code)).toEqual(['DDP']);
    expect(INCOTERMS.filter((i) => i.insurance === 'seller_minimum').map((i) => i.code)).toEqual(['CIP', 'CIF']);
    expect(INCOTERMS.filter((i) => i.unloadingAtDestination === 'seller').map((i) => i.code)).toEqual(['DPU']);
    expect(INCOTERMS.filter((i) => i.mainCarriage === 'seller').map((i) => i.code)).toEqual(['CPT', 'CIP', 'DAP', 'DPU', 'DDP', 'CFR', 'CIF']);
  });
  it('the seller asks least under EXW and most under DDP, and DPU asks more than DAP', () => {
    expect(sellerDuties(by('EXW'))).toBe(0);
    expect(sellerDuties(by('DDP'))).toBe(Math.max(...INCOTERMS.map(sellerDuties)));
    expect(sellerDuties(by('DPU'))).toBeGreaterThan(sellerDuties(by('DAP')));
    expect(sellerDuties(by('CIF'))).toBeGreaterThan(sellerDuties(by('CFR')));
  });
});

describe('demurrage and detention calculator', () => {
  const base = { start: '2026-11-01', end: '2026-11-10', freeDays: 3, countDays: 'calendar' as const, containers: 2, tiers: [{ fromDay: 1, toDay: 3, ratePerDay: 50 }, { fromDay: 4, toDay: null, ratePerDay: 100 }], currency: 'usd' };
  it('counts the start day and the end day, takes off the free days, and prices each tier', () => {
    const r = computeDnD(base);
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.result.daysUsed).toBe(10);
    expect(r.result.chargeableDays).toBe(7);
    expect(r.result.breakdown).toEqual([{ fromDay: 1, toDay: 3, days: 3, ratePerDay: 50, amount: 150 }, { fromDay: 4, toDay: 7, days: 4, ratePerDay: 100, amount: 400 }]);
    expect(r.result.perContainer).toBe(550);
    expect(r.result.total).toBe(1100);
    expect(r.result.currency).toBe('USD');
  });
  it('inside the free time nothing is charged', () => {
    const r = computeDnD({ ...base, end: '2026-11-03' });
    expect(r.ok && r.result.chargeableDays).toBe(0);
    expect(r.ok && r.result.total).toBe(0);
    expect(r.ok && r.result.breakdown).toEqual([]);
  });
  it('working days skip the weekend you name (Friday and Saturday, or Saturday and Sunday)', () => {
    // 2026-11-06 is a Friday, 2026-11-07 a Saturday, 2026-11-08 a Sunday
    expect(countDays(new Date('2026-11-05T00:00:00Z'), new Date('2026-11-11T00:00:00Z'), 'calendar')).toBe(7);
    expect(countDays(new Date('2026-11-05T00:00:00Z'), new Date('2026-11-11T00:00:00Z'), 'working', [5, 6])).toBe(5);
    expect(countDays(new Date('2026-11-05T00:00:00Z'), new Date('2026-11-11T00:00:00Z'), 'working', [6, 0])).toBe(5);
    expect(countDays(new Date('2026-11-11T00:00:00Z'), new Date('2026-11-05T00:00:00Z'), 'calendar')).toBe(0);
  });
  it('rejects what cannot be calculated: bad dates, an end before the start, a bad free time, no tiers, overlapping or unordered tiers, no containers', () => {
    const err = (o: object) => { const r = computeDnD({ ...base, ...o } as never); return r.ok ? 'ok' : r.error; };
    expect(err({ start: '2026-13-01' })).toBe('dates');
    expect(err({ end: '2026-10-01' })).toBe('order');
    expect(err({ freeDays: -1 })).toBe('free');
    expect(err({ freeDays: 1.5 })).toBe('free');
    expect(err({ tiers: [] })).toBe('tiers');
    expect(err({ tiers: [{ fromDay: 1, toDay: 5, ratePerDay: 10 }, { fromDay: 4, toDay: null, ratePerDay: 20 }] })).toBe('overlap');
    expect(err({ tiers: [{ fromDay: 1, toDay: null, ratePerDay: 10 }, { fromDay: 5, toDay: null, ratePerDay: 20 }] })).toBe('overlap');
    expect(err({ tiers: [{ fromDay: 0, toDay: null, ratePerDay: 10 }] })).toBe('tier');
    expect(err({ tiers: [{ fromDay: 1, toDay: null, ratePerDay: -1 }] })).toBe('tier');
    expect(err({ containers: 0 })).toBe('containers');
  });
  it('warns when the tiers leave chargeable days unpriced or do not start at day 1, instead of guessing a rate', () => {
    const gap = computeDnD({ ...base, tiers: [{ fromDay: 1, toDay: 3, ratePerDay: 50 }] });
    expect(gap.ok && gap.result.warnings).toContain('uncovered_days');
    expect(gap.ok && gap.result.perContainer).toBe(150);
    const late = computeDnD({ ...base, tiers: [{ fromDay: 2, toDay: null, ratePerDay: 80 }] });
    expect(late.ok && late.result.warnings).toContain('first_tier_not_1');
  });
  it('money is rounded to cents', () => {
    const r = computeDnD({ ...base, freeDays: 0, end: '2026-11-03', containers: 3, tiers: [{ fromDay: 1, toDay: null, ratePerDay: 33.333 }] });
    expect(r.ok && r.result.perContainer).toBe(100);
    expect(r.ok && r.result.total).toBe(300);
  });
});

describe('ROI calculator', () => {
  it('value is time saved times what the time costs, plus the errors avoided; cost is what they pay; ROI and payback follow', () => {
    const r = computeRoi({ requestsPerMonth: 600, minutesSavedPerRequest: 5, hourlyCost: 20, errorsPerMonth: 2, costPerError: 500, errorsAvoidedPct: 50, monthlyCost: 400, currency: 'qar' });
    expect(r).toEqual({ hoursSavedPerMonth: 50, timeValue: 1000, errorValue: 500, monthlyValue: 1500, monthlyCost: 400, monthlyNet: 1100, roiPct: 275, paybackMonths: 0.36, yearlyNet: 13200, currency: 'QAR' });
  });
  it('with no cost there is no ROI percentage, and with no net gain no payback', () => {
    expect(computeRoi({ ...EXAMPLE, monthlyCost: 0 })).toMatchObject({ roiPct: null, paybackMonths: null });
    const loss = computeRoi({ ...EXAMPLE, requestsPerMonth: 1, errorsPerMonth: 0, monthlyCost: 10_000 });
    expect(loss.monthlyNet).toBeLessThan(0);
    expect(loss.paybackMonths).toBeNull();
    expect(loss.roiPct).toBeLessThan(0);
  });
  it('nonsense is clamped, never NaN: negatives, huge numbers, a percentage over 100', () => {
    const r = computeRoi({ requestsPerMonth: -5, minutesSavedPerRequest: Number.NaN, hourlyCost: 25, errorsPerMonth: 1, costPerError: 100, errorsAvoidedPct: 500, monthlyCost: 1, currency: 'usd' });
    expect(r.hoursSavedPerMonth).toBe(0);
    expect(r.errorValue).toBe(100);
    expect(Object.values(r).every((v) => typeof v === 'string' || v === null || Number.isFinite(v))).toBe(true);
  });
  it('the address carries the inputs and round-trips; a bad or missing value falls back to the default, and nothing is evaluated', () => {
    const i = { requestsPerMonth: 123, minutesSavedPerRequest: 4.5, hourlyCost: 31, errorsPerMonth: 3, costPerError: 250, errorsAvoidedPct: 40, monthlyCost: 777, currency: 'AED' };
    expect(fromQuery(toQuery(i), EXAMPLE)).toEqual(i);
    expect(fromQuery('r=abc&m=&h=1e9&u=toolong&k=-3', EXAMPLE)).toEqual({ ...EXAMPLE, monthlyCost: -3 });
    expect(fromQuery('r=<script>alert(1)</script>&u=US<', EXAMPLE)).toEqual(EXAMPLE);
    expect(fromQuery('', EXAMPLE)).toEqual(EXAMPLE);
    expect(toQuery(EXAMPLE)).toBe('r=400&m=6&h=25&e=4&c=300&p=50&k=500&u=USD');
  });
});

describe('consignment note template', () => {
  it('needs the consignor, consignee, places and goods, checks numbers and the date, and cuts nothing short', () => {
    const d = blank();
    expect(check(d).map((p) => p.field).sort()).toEqual([...REQUIRED].sort());
    Object.assign(d, { consignorName: 'A', consigneeName: 'B', takingOverPlace: 'Dammam', deliveryPlace: 'Doha', goods: 'Auto parts', packages: '50 cartons', grossWeightKg: '600', takingOverDate: '2026-02-30' });
    expect(check(d)).toEqual([{ field: 'packages', code: 'number' }, { field: 'takingOverDate', code: 'date' }]);
    d.packages = '50'; d.takingOverDate = '2026-12-01';
    expect(check(d)).toEqual([]);
    d.goods = 'x'.repeat(2001);
    expect(check(d)).toEqual([{ field: 'goods', code: 'long' }]);
  });
  it('the text lists only the boxes that are filled, in order', () => {
    const labels = Object.fromEntries(FIELDS.map((f) => [f, f.toUpperCase()])) as never;
    const d = blank(); d.consignorName = 'Nova Gear'; d.goods = 'Parts'; d.reference = '  R-1 ';
    expect(asText(d, labels)).toBe('CONSIGNORNAME: Nova Gear\nGOODS: Parts\nREFERENCE: R-1');
  });
});
