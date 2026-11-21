import { describe, expect, it } from 'vitest';
import { iso6346CheckDigit, normaliseValue, type FieldType } from '@marsa/kernel';
import type { LayoutDoc } from '@marsa/kernel';
import { applyChecks, checkValue, CHECK_FAILED_CAP, CHECK_PREFIX, duplicatedAcrossFields } from '../src/extract/validators.ts';
import { triggersOf } from '../src/extract/escalate.ts';
import type { FieldCandidate } from '../src/extract/postprocess.ts';

const box = (first10: string) => `${first10}${iso6346CheckDigit(first10)}`;
const GOOD = box('MSKU123456');
const cand = (path: string, type: FieldType, raw: string, o: Partial<FieldCandidate> = {}): FieldCandidate => {
  const p = normaliseValue(type, raw, { dateOrder: 'DMY' });
  return { path, type, raw, norm: p.ok ? p.value : null, confidence: 0.99, reasons: [], page: 1, bbox: null, blockIds: ['b1'], critical: true, ...o };
};
const check = (path: string, type: FieldType, raw: string) => { const c = cand(path, type, raw); return checkValue(path, type, raw, c.norm); };

describe('format validators', () => {
  it('container: ISO 6346 check digit, shape and category letter', () => {
    expect(check('cargo.containers[0].number', 'container_no', GOOD)).toBeNull();
    const wrong = `MSKU12345${(Number(GOOD[10]) + 1) % 10 === 0 ? 0 : 0}`.slice(0, 10) + String((Number(GOOD[10]) + 1) % 10);
    expect(check('cargo.containers[0].number', 'container_no', wrong)).toMatch(/check digit should be/);
    expect(check('cargo.containers[0].number', 'container_no', 'MSKU12345')).toMatch(/not 4 letters and 7 digits/);
    expect(check('cargo.containers[0].number', 'container_no', 'MSKA1234565')).toMatch(/fourth letter/);
  });
  it('B/L and booking references: length, characters, a digit, not one repeated character', () => {
    expect(check('refs.bl_no', 'reference', 'MAEU 2405-1177')).toBeNull();
    expect(check('refs.bl_no', 'reference', 'AB1')).toMatch(/characters, expected/);
    expect(check('refs.bl_no', 'reference', 'ABCDEFGH')).toMatch(/no digit/);
    expect(check('refs.booking_no', 'reference', '00000000')).toMatch(/repeated/);
    expect(check('refs.bl_no', 'reference', 'MAEU24*5#1177')).toMatch(/characters a reference does not carry/);
    expect(check('refs.bl_no', 'reference', GOOD)).toMatch(/valid container number/);
    expect(check('refs.document_no', 'reference', GOOD)).toBeNull();
    expect(check('parties.shipper_ref', 'reference', 'x')).toBeNull(); // no check for other references
  });
  it('dates: must parse and sit in a plausible year', () => {
    expect(check('dates.issue_date', 'date', '12/03/2026')).toBeNull();
    expect(check('dates.issue_date', 'date', '12/03/1926')).toMatch(/year 1926/);
    expect(check('dates.issue_date', 'date', '31/02/2026')).toMatch(/cannot be read/);
    expect(check('dates.issue_date', 'date', '1O/03/2026')).toMatch(/cannot be read/);
  });
  it('weights, volumes, amounts, counts, currency', () => {
    expect(check('cargo.gross_weight_kg', 'weight_kg', '12,450.000 KGS')).toBeNull();
    expect(check('cargo.gross_weight_kg', 'weight_kg', '0 KG')).toMatch(/outside a plausible range/);
    expect(check('cargo.gross_weight_kg', 'weight_kg', '9,999,999,999 KG')).toMatch(/outside a plausible range/);
    expect(check('cargo.volume_cbm', 'volume_cbm', '2.141 CBM')).toBeNull();
    expect(check('charges.total_amount', 'money', '1,250.50')).toBeNull();
    expect(check('charges.total_amount', 'money', '12.3456')).toMatch(/decimal places/);
    expect(check('charges.total_amount', 'money', '-5')).toBeNull(); // a credit note may print a negative total; the parser decides
    expect(check('cargo.package_count', 'integer', '0')).toMatch(/plausible whole number/);
    expect(check('cargo.package_count', 'integer', '24')).toBeNull();
    expect(check('charges.currency', 'currency', 'USD')).toBeNull();
    expect(check('charges.currency', 'currency', 'USO')).toMatch(/one character from USD/);
    expect(check('charges.currency', 'currency', 'XOF')).toBeNull(); // an unlisted code is not rejected: the list is partial
  });
});

describe('the same value in two fields', () => {
  it('a container number in the B/L field, or a booking number copied into the B/L field, flags both fields', () => {
    const cs = [cand('refs.bl_no', 'reference', GOOD), cand('cargo.containers[0].number', 'container_no', GOOD), cand('refs.booking_no', 'reference', 'BKG998877')];
    expect([...duplicatedAcrossFields(cs).keys()].sort()).toEqual(['cargo.containers[0].number', 'refs.bl_no']);
    const cs2 = [cand('refs.bl_no', 'reference', 'BKG998877'), cand('refs.booking_no', 'reference', 'BKG-998877')];
    expect(duplicatedAcrossFields(cs2).size).toBe(2);
  });
  it('a document number equal to the B/L number, two containers, or two equal dates are not flagged', () => {
    expect(duplicatedAcrossFields([cand('refs.document_no', 'reference', 'MAEU24051177'), cand('refs.bl_no', 'reference', 'MAEU24051177')]).size).toBe(0);
    expect(duplicatedAcrossFields([cand('cargo.containers[0].number', 'container_no', GOOD), cand('cargo.containers[1].number', 'container_no', GOOD)]).size).toBe(0);
    expect(duplicatedAcrossFields([cand('dates.issue_date', 'date', '01/02/2026'), cand('dates.etd', 'date', '01/02/2026')]).size).toBe(0);
  });
});

describe('applyChecks and the failed_check trigger', () => {
  const layout = { source: 'ocr', provider: 'x', pageCount: 1, pages: [], needsOcr: false } as LayoutDoc;
  it('a failing field is capped, carries the reason and is a trigger even when certain; it is idempotent and released when the value is corrected', () => {
    const bad = cand('cargo.gross_weight_kg', 'weight_kg', '0 KG');
    const ok = cand('refs.bl_no', 'reference', 'MAEU24051177');
    const cs = [bad, ok];
    expect(applyChecks(cs)).toEqual(['cargo.gross_weight_kg']);
    applyChecks(cs);
    expect(bad.reasons.filter((r) => r.startsWith(CHECK_PREFIX))).toHaveLength(1);
    expect(bad.confidence).toBe(CHECK_FAILED_CAP);
    expect(ok.confidence).toBe(0.99);
    expect(triggersOf(bad, layout)).toContain('failed_check');
    expect(triggersOf(ok, layout)).toEqual([]);
    Object.assign(bad, cand('cargo.gross_weight_kg', 'weight_kg', '1,200 KG'), { reasons: bad.reasons, confidence: 0.96 });
    applyChecks(cs);
    expect(bad.reasons.some((r) => r.startsWith(CHECK_PREFIX))).toBe(false);
    expect(bad.confidence).toBe(0.96);
  });
  it('a value that would not even parse still triggers when a check names it', () => {
    const c = cand('dates.issue_date', 'date', '1O/03/2026', { confidence: 0 });
    applyChecks([c]);
    expect(triggersOf(c, layout)).toEqual(['failed_check']);
  });
});
