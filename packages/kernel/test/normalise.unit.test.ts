import { describe, expect, it } from 'vitest';
import {
  asciiDigits, compareText, findingFingerprint, inferDateOrder, normaliseCommercial, parseDate, parseDateTime,
  parseInteger, parseNumber, parseVolumeCbm, parseWeightKg, parseHsCode, parseContainerNo,
} from '../src/index.ts';

describe('commercial profile', () => {
  it.each([
    ['ARGUS MIDDLE EAST W.L.L', 'ARGUS MIDDLE EAST WLL'],
    ['ARGUS MIDDLE EAST W.L.L.', 'Argus Middle East WLL'],
    ['ARGUS MIDDLE EAST W L L', 'ARGUS MIDDLE EAST WLL'],
    ['ARGUS MIDDLE EAST ذ.م.م', 'ARGUS MIDDLE EAST W.L.L'],
    ['ARGUS MIDDLE EAST With Limited Liability', 'ARGUS MIDDLE EAST WLL'],
    ['GULF TRADING L.L.C.', 'Gulf Trading LLC'],
    ['KAPAS CO., LTD.', 'KAPAS CO LTD'],
    ['KAPAS COMPANY LIMITED', 'KAPAS CO., LTD.'],
    ['Al Futtaim & Sons', 'AL FUTTAIM AND SONS'],
    ['  KAPAS   CO.,LTD ', 'KAPAS CO LTD'],
  ])('%s == %s', (a, b) => {
    expect(compareText('commercial', a, b).equal).toBe(true);
  });

  it.each([
    ['ARGUS MIDDLE EAST WLL', 'ARGUS MIDDLE EAST TRADING WLL'],
    ['ARGUS MIDDLE EAST WLL', 'ARGUS MIDDLE EAST LLC'],
    ['KAPAS CO LTD', 'KAPAS INC'],
    ['ARGOS MIDDLE EAST WLL', 'ARGUS MIDDLE EAST WLL'],
  ])('%s != %s', (a, b) => {
    expect(compareText('commercial', a, b).equal).toBe(false);
  });

  it('strict keeps punctuation differences', () => {
    expect(compareText('strict', 'ARGUS MIDDLE EAST W.L.L', 'ARGUS MIDDLE EAST WLL').equal).toBe(false);
    expect(compareText('strict', 'ARGUS  MIDDLE EAST W.L.L', 'ARGUS MIDDLE EAST W.L.L').equal).toBe(true);
  });

  it('normalises to a stable form', () => {
    expect(normaliseCommercial('ARGUS MIDDLE EAST W.L.L')).toBe('ARGUS MIDDLE EAST WLL');
  });
});

describe('cross_script', () => {
  it('never claims equality across scripts without a confirmed alias', () => {
    const r = compareText('cross_script', 'ARGUS MIDDLE EAST W.L.L', 'أرغوس الشرق الأوسط');
    expect(r.equal).toBe(false);
    expect(r.confidence).toBe(0); // -> suppressed by the engine, never a finding
  });
  it('uses confirmed aliases', () => {
    // the resolver receives normalised text, where alef-hamza (أ) is folded to alef (ا)
    const aliases = { partiesFor: (n: string) => (n.includes('ARGUS') || n.includes('ارغوس') ? ['p1'] : []) };
    expect(compareText('cross_script', 'ARGUS MIDDLE EAST W.L.L', 'أرغوس الشرق الأوسط', { aliases }).equal).toBe(true);
  });
});

describe('numbers', () => {
  it('Arabic-Indic numerals', () => {
    expect(asciiDigits('١٧١٫٠٠٠')).toBe('171.000');
    expect(parseNumber('١٧١٫٠٠٠')).toEqual({ ok: true, value: 171 });
    expect(parseWeightKg('١٧١٫٠٠٠ KGS')).toEqual({ ok: true, value: 171 });
  });
  it.each([
    ['18,240.00', 18240], ['18.240,00', 18240], ['171.000', 171], ['2.141', 2.141], ['1,234', 1234], ['12,5', 12.5],
    ['1.234.567', 1234567], ['USD 4,850.00', 4850],
  ])('%s -> %d', (raw, v) => expect(parseNumber(raw)).toEqual({ ok: true, value: v }));

  it('weights and volumes need units', () => {
    expect(parseWeightKg('171.000 KGS')).toEqual({ ok: true, value: 171 });
    expect(parseWeightKg('GROSS 176.500 KGS')).toEqual({ ok: true, value: 176.5 });
    expect(parseWeightKg('20 MT')).toEqual({ ok: true, value: 20000 });
    expect(parseWeightKg('100 LBS')).toEqual({ ok: true, value: 45.359 });
    expect(parseWeightKg('171.000').ok).toBe(false);
    expect(parseVolumeCbm('2.141 CBM')).toEqual({ ok: true, value: 2.141 });
    expect(parseVolumeCbm('Measurement: 2.410 CBM')).toEqual({ ok: true, value: 2.41 });
  });
  it('a unit written straight after the digits still counts', () => {
    expect(parseWeightKg('44,200.00kg')).toEqual({ ok: true, value: 44200 });
    expect(parseWeightKg('44200KGS')).toEqual({ ok: true, value: 44200 });
    expect(parseWeightKg('12.5MT')).toEqual({ ok: true, value: 12500 });
    expect(parseWeightKg('100lbs')).toEqual({ ok: true, value: 45.359 });
    expect(parseVolumeCbm('58.5CBM')).toEqual({ ok: true, value: 58.5 });
    expect(parseVolumeCbm('58.5m3')).toEqual({ ok: true, value: 58.5 });
    // a unit inside a word is not a unit
    expect(parseWeightKg('171 SMT').ok).toBe(false);
    expect(parseVolumeCbm('2.4 XCBM').ok).toBe(false);
  });
  it('integers', () => {
    expect(parseInteger('1 PALLET')).toEqual({ ok: true, value: 1 });
    expect(parseInteger('SAY: ONE (1) PALLET ONLY')).toEqual({ ok: true, value: 1 });
    expect(parseInteger('1,460 CARTONS')).toEqual({ ok: true, value: 1460 });
  });
  it('codes', () => {
    expect(parseHsCode('8708.99')).toEqual({ ok: true, value: '870899' });
    expect(parseHsCode('HS CODE:8708.99')).toEqual({ ok: true, value: '870899' });
    expect(parseContainerNo('KOCU 490569-4')).toEqual({ ok: true, value: 'KOCU4905694' });
    expect(parseContainerNo('KOCU490569').ok).toBe(false);
  });
});

describe('dates', () => {
  it('infers day/month order from the document', () => {
    expect(inferDateOrder(['05/01/2026', '17/01/2026'])).toEqual({ order: 'DMY', proven: true });
    expect(inferDateOrder(['01/17/2026'])).toEqual({ order: 'MDY', proven: true });
    expect(inferDateOrder(['05/01/2026'], 'DMY')).toEqual({ order: 'DMY', proven: false });
  });
  it.each([
    ['11/10/2026', 'DMY', '2026-10-11'],
    ['11/10/2026', 'MDY', '2026-11-10'],
    ['11-Oct-2026', 'MDY', '2026-10-11'],
    ['2026-10-11', 'MDY', '2026-10-11'],
    ['Oct 11, 2026', 'DMY', '2026-10-11'],
    ['17/01/2026', 'DMY', '2026-01-17'],
  ] as const)('%s (%s) -> %s', (raw, order, iso) => expect(parseDate(raw, order)).toEqual({ ok: true, value: iso }));
  it('rejects impossible dates', () => {
    expect(parseDate('31/02/2026', 'DMY').ok).toBe(false);
  });
  it('datetimes', () => {
    expect(parseDateTime('15/01/2026 12:00', 'DMY')).toEqual({ ok: true, value: { date: '2026-01-15', time: '12:00' } });
    expect(parseDateTime('15-Jan-2026 2:30 PM', 'DMY')).toEqual({ ok: true, value: { date: '2026-01-15', time: '14:30' } });
    expect(parseDateTime('15/01/2026', 'DMY')).toEqual({ ok: true, value: { date: '2026-01-15', time: null } });
    // OCR ran date and time together
    expect(parseDateTime('2026-11-0612:00', 'DMY')).toEqual({ ok: true, value: { date: '2026-11-06', time: '12:00' } });
    expect(parseDateTime('2026-11-0806:00', 'DMY')).toEqual({ ok: true, value: { date: '2026-11-08', time: '06:00' } });
    expect(parseDate('2026-11-0618:00', 'DMY')).toEqual({ ok: true, value: '2026-11-06' });
  });
});

describe('fingerprint', () => {
  const base = { ruleId: 'R6.gross_weight', fieldPaths: ['cargo.gross_weight_kg'], values: [176.5, 171], subject: 'packing_list' };
  it('is stable and order-independent', () => {
    expect(findingFingerprint(base)).toBe(findingFingerprint({ ...base, values: [171, 176.5] }));
    expect(findingFingerprint(base)).toMatch(/^[0-9a-f]{64}$/);
  });
  it('changes when the compared values change', () => {
    expect(findingFingerprint(base)).not.toBe(findingFingerprint({ ...base, values: [175, 171] }));
  });
  it('is pinned (changing it reopens every finding in production)', () => {
    expect(findingFingerprint(base)).toBe(findingFingerprint({ ruleId: 'R6.gross_weight', fieldPaths: ['cargo.gross_weight_kg'], values: ['176.5', '171'], subject: 'packing_list' }));
  });
});
