import { describe, expect, it } from 'vitest';
import { normaliseValue, type LlmCallMeta, type NormalisedValue, type VisionReadOutput } from '@marsa/kernel';
import { corroboration, liftable } from '../src/extract/corroborate.ts';
import { applyDualRead, DUAL_READ_AGREES, ocrMisread } from '../src/extract/dual-read.ts';
import type { FieldCandidate } from '../src/extract/postprocess.ts';

const parsed = (type: 'text' | 'container_no', s: string): NormalisedValue => {
  const r = normaliseValue(type, s, { dateOrder: 'DMY' });
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const text = (s: string) => parsed('text', s);
const code = (s: string) => parsed('container_no', s);
const num = (v: number): NormalisedValue => ({ t: 'number', v });

describe('the dual read forgives OCR misreads of names', () => {
  it('look-alike glyphs and a stray letter', () => {
    const truth = text('Al Masah Building Supplies Co.');
    for (const ocr of ['AI Masah Building Supplies Co.', 'A Masah Building Supplies Co.', 'Al Masah Bullding Supplies Co.', 'AL MASAH BUILDING SUPPLIES CO'])
      expect(ocrMisread(text(ocr), truth), ocr).toBe(true);
  });
  it('a different company, or too many differences, is still a disagreement', () => {
    expect(ocrMisread(text('Hajar Ceramics Trading LLC'), text('Al Masah Building Supplies Co.'))).toBe(false);
    expect(ocrMisread(text('Al Masah Trading'), text('Al Mesah Tradeng'))).toBe(false); // 2 edits in 16 chars
    expect(ocrMisread(text('ABC Co'), text('ABD Co'))).toBe(false); // short names: glyph folding only
  });
  it('codes stay exact', () => {
    expect(ocrMisread(code('CMAU4476010'), code('CMAU4476016'))).toBe(false); // one digit apart, still different
  });

  const meta = {} as LlmCallMeta;
  const cand = (raw: string, confidence = 0.99): FieldCandidate => ({
    path: 'parties.consignee_name', type: 'text', raw, norm: text(raw), confidence, reasons: [], page: 1, bbox: null, blockIds: ['b1'], critical: true,
  });
  const read = (v: string) => ({ status: 'ok' as const, output: { 'parties.consignee_name': v } as unknown as VisionReadOutput, meta });

  it('a misread keeps its confidence and takes the vision spelling', () => {
    const c = cand('AI Masah Building Supplies Co.');
    applyDualRead('packing_list', [c], read('Al Masah Building Supplies Co.'));
    expect(c.confidence).toBe(0.99);
    expect(c.raw).toBe('Al Masah Building Supplies Co.');
    expect(c.reasons[0]).toMatch(/^OCR read "AI Masah Building Supplies Co\."; corrected/);
  });
  it('a vision weight without a unit next to it is still a disagreement, as before', () => {
    const c: FieldCandidate = {
      path: 'cargo.gross_weight_kg', type: 'weight_kg', raw: '44,200.00 kg', norm: num(44200), confidence: 0.99, reasons: [], page: 1, bbox: null, blockIds: ['b1'], critical: true,
    };
    applyDualRead('packing_list', [c], { status: 'ok' as const, output: { 'cargo.gross_weight_kg': '44,200.00' } as unknown as VisionReadOutput, meta });
    expect(c.confidence).toBe(0);
  });
  it('agreement is recorded; a real disagreement still zeroes the field', () => {
    const same = cand('Al Masah Building Supplies Co.', 0.85);
    applyDualRead('packing_list', [same], read('Al Masah Building Supplies Co.'));
    expect(same.reasons).toContain(DUAL_READ_AGREES);
    const other = cand('Hajar Ceramics Trading LLC');
    applyDualRead('packing_list', [other], read('Al Masah Building Supplies Co.'));
    expect(other.confidence).toBe(0);
  });
});

describe('model-rated fields are raised only on independent evidence', () => {
  type Row = Parameters<typeof corroboration>[0];
  let n = 0;
  const row = (documentId: string, path: string, norm: NormalisedValue, confidence: number, reasons: string[] = [], source = 'llm'): Row =>
    ({ id: `f${n++}`, documentId, path, norm, confidence, reasons, source });
  const likelyWeight = row('d1', 'cargo.gross_weight_kg', num(44200), 0.85, ['model: likely']);

  it('two other documents at auto-apply confidence with the same value', () => {
    const others = [row('d2', 'cargo.gross_weight_kg', num(44200), 0.99), row('d3', 'cargo.gross_weight_kg', num(44200), 0.99)];
    expect(corroboration(likelyWeight, [likelyWeight, ...others])).toBe('corroborated by 2 other documents on the shipment');
  });
  it('one document is not enough', () => {
    expect(corroboration(likelyWeight, [row('d2', 'cargo.gross_weight_kg', num(44200), 0.99)])).toBeNull();
  });
  it('a confident document that says otherwise blocks it', () => {
    const others = [row('d2', 'cargo.gross_weight_kg', num(44200), 0.99), row('d3', 'cargo.gross_weight_kg', num(44200), 0.99), row('d4', 'cargo.gross_weight_kg', num(41200), 0.99)];
    expect(corroboration(likelyWeight, others)).toBeNull();
  });
  it('low-confidence copies of the same mistake do not vouch for each other', () => {
    const hajar = (d: string) => row(d, 'parties.consignee_name', text('Hajar Ceramics Trading LLC'), 0.85, ['model: likely']);
    const rows = [hajar('d1'), hajar('d2'), hajar('d3'), row('d4', 'parties.consignee_name', text('Al Masah Building Supplies Co.'), 0.99)];
    for (const r of rows.slice(0, 3)) expect(corroboration(r, rows)).toBeNull();
  });
  it('a person-confirmed value counts as evidence', () => {
    const others = [row('d2', 'cargo.gross_weight_kg', num(44200), 1, [], 'human'), row('d3', 'cargo.gross_weight_kg', num(44200), 0.99)];
    expect(corroboration(likelyWeight, others)).not.toBeNull();
  });
  it('the dual read agreeing is enough on its own', () => {
    const r = row('d1', 'cargo.gross_weight_kg', num(44200), 0.85, ['model: likely', DUAL_READ_AGREES]);
    expect(corroboration(r, [])).toBe('corroborated by the dual read');
  });
  it('list items match across positions; another item is not a contradiction', () => {
    const c = row('d1', 'cargo.containers[0].number', code('CMAU4476010'), 0.5, ['model: unsure']);
    const others = [
      row('d2', 'cargo.containers[1].number', code('CMAU4476010'), 0.99), row('d2', 'cargo.containers[0].number', code('TCLU8029478'), 0.99),
      row('d3', 'cargo.containers[0].number', code('CMAU4476010'), 0.99),
    ];
    expect(corroboration(c, others)).toBe('corroborated by 2 other documents on the shipment');
  });
  it('anything other than the model rating keeps the field down', () => {
    expect(liftable({ confidence: 0, reasons: ['model: likely', 'parse: no weight unit in "44,200.00"'], source: 'llm' })).toBe(false);
    expect(liftable({ confidence: 0.85, reasons: ['model: likely', 'OCR confidence 0.62 on the source text'], source: 'llm' })).toBe(false);
    expect(liftable({ confidence: 0.99, reasons: [], source: 'llm' })).toBe(false);
    expect(liftable({ confidence: 0.85, reasons: ['model: likely', 'OCR read "AI Masah"; corrected to the dual read "Al Masah"'], source: 'llm' })).toBe(true);
  });
});
