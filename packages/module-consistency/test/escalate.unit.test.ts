import { describe, expect, it } from 'vitest';
import type { LayoutDoc } from '@marsa/kernel';
import type { Trigger } from '@marsa/platform';
import { planEscalation, taskFor, triggersOf } from '../src/extract/escalate.ts';
import type { FieldCandidate } from '../src/extract/postprocess.ts';

const E = (o: Record<string, string> = {}) => o as NodeJS.ProcessEnv;
const layout = (source: 'ocr' | 'text_layer', noisyPages?: number[]): LayoutDoc => ({ source, provider: 'x', pageCount: 1, pages: [], needsOcr: false, ...(noisyPages ? { noisyPages } : {}) });
const cand = (o: Partial<FieldCandidate> = {}): FieldCandidate => ({ path: 'cargo.gross_weight_kg', type: 'weight_kg', raw: '1,200 KG', norm: { t: 'number', v: 1200 } as never, confidence: 0.85, reasons: ['model: likely'], page: 1, bbox: null, blockIds: ['b1'], critical: true, ...o });

describe('completeness check on a scan', () => {
  it('a critical single-value field the first read left empty is asked for by name, on a scan only', () => {
    const plan = planEscalation('commercial_invoice', layout('ocr'), [cand({ path: 'cargo.gross_weight_kg', confidence: 0.99, reasons: [] })], E());
    expect(plan?.absent.size).toBeGreaterThan(0);
    expect(plan?.absent.has('cargo.gross_weight_kg')).toBe(false);
    expect(planEscalation('commercial_invoice', layout('text_layer'), [], E())).toBeNull();
  });
});

describe('per-field escalation', () => {
  const ocr = layout('ocr');
  it('task by document: digital, scan, supplier-invoice scan', () => {
    expect(taskFor('commercial_invoice', layout('text_layer'))).toBe('structure-digital');
    expect(taskFor('commercial_invoice', ocr)).toBe('structure-scan');
    expect(taskFor('supplier_invoice', ocr)).toBe('supplier-invoice-scan');
  });
  it('a hedged field and a vision disagreement are triggers; a certain, clean field is not', () => {
    expect(triggersOf(cand(), ocr)).toEqual(['low_confidence']);
    expect(triggersOf(cand({ confidence: 0, reasons: ['dual read disagrees: vision read "1,250 KG"'] }), ocr)).toEqual(['ocr_vision_conflict']);
    expect(triggersOf(cand({ confidence: 0.99, reasons: [] }), ocr)).toEqual([]);
    expect(triggersOf(cand({ critical: false }), ocr)).toEqual(['low_confidence']); // a hedged reference or line description is as wrong as a weight
    expect(triggersOf(cand({ critical: false, confidence: 0.99, reasons: [] }), ocr)).toEqual([]);
    expect(triggersOf(cand({ norm: null, confidence: 0, reasons: ['parse: x'] }), ocr)).toEqual([]);
  });
  it('a noisy page adds noisy_scan only to a field that already has another trigger', () => {
    const noisy = layout('ocr', [1]);
    expect(triggersOf(cand(), noisy).sort()).toEqual(['low_confidence', 'noisy_scan']);
    expect(triggersOf(cand({ confidence: 0.99, reasons: [] }), noisy)).toEqual([]);
  });
  it('only the affected fields are planned; a digital document and a clean scan plan nothing', () => {
    const plan = planEscalation('commercial_invoice', ocr, [cand(), cand({ path: 'cargo.package_count', confidence: 0.99, reasons: [] })], E());
    expect(plan?.model).toBe('claude-sonnet-5-5');
    expect([...plan!.paths.keys()]).toEqual(['cargo.gross_weight_kg']);
    expect(planEscalation('commercial_invoice', layout('text_layer'), [cand()], E())).toBeNull();
    // a clean scan: no field is doubted (critical fields it never returned are asked for by name, which is the completeness check, tested below)
    expect(planEscalation('commercial_invoice', ocr, [cand({ confidence: 0.99, reasons: [] })], E())?.paths.size ?? 0).toBe(0);
  });
  it('an arabic_handwriting hint from a caller is honoured; nothing detects it by itself', () => {
    const t: Trigger[] = ['arabic_handwriting'];
    expect(triggersOf(cand({ confidence: 0.9, reasons: ['model: likely'] }), ocr, t).sort()).toEqual(['arabic_handwriting', 'low_confidence']);
    expect(triggersOf(cand({ confidence: 0.9, reasons: [] }), ocr)).toEqual([]);
  });
});
