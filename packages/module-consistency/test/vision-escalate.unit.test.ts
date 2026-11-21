import { describe, expect, it } from 'vitest';
import { normaliseValue, type FieldType, type GenerateRequest, type LlmProvider, type LlmResult } from '@marsa/kernel';
import type { VisionRender } from '@marsa/platform';
import { prioritised, regionsFor, visionEscalate } from '../src/extract/vision-escalate.ts';
import { applyChecks } from '../src/extract/validators.ts';
import type { FieldCandidate } from '../src/extract/postprocess.ts';

const cand = (path: string, type: FieldType, raw: string, o: Partial<FieldCandidate> = {}): FieldCandidate => {
  const p = normaliseValue(type, raw, { dateOrder: 'DMY' });
  return { path, type, raw, norm: p.ok ? p.value : null, confidence: 0.85, reasons: ['model: likely'], page: 1, bbox: { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.12 }, blockIds: ['b1'], critical: true, ...o };
};
const render = (crops: string[]): VisionRender => ({
  pages: new Map([[1, { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' as const }]]),
  crops: new Map(crops.map((id) => [id, { bytes: new Uint8Array([2]), mimeType: 'image/png' as const }])),
});
const llm = (fields: Array<{ path: string; value: string }>, seen: GenerateRequest<unknown>[] = []): LlmProvider => ({
  id: 'fake',
  async generate<T>(req: GenerateRequest<T>): Promise<LlmResult<T>> {
    seen.push(req as GenerateRequest<unknown>);
    return { status: 'ok', output: { fields } as T, meta: { provider: 'fake', model: 'claude-sonnet-5-5', promptVersion: req.promptVersion, repairAttempted: false, inputTokens: 10, outputTokens: 5 } };
  },
} as unknown as LlmProvider);
const because = (...p: string[]) => new Map(p.map((x) => [x, ['low_confidence']]));

describe('vision escalation', () => {
  it('sends the page and one close-up per flagged field, as images with labels, never the OCR text', async () => {
    const seen: GenerateRequest<unknown>[] = [];
    const c = cand('cargo.gross_weight_kg', 'weight_kg', '1,200 KG');
    await visionEscalate(llm([{ path: c.path, value: '1,200 KG' }], seen), 'claude-sonnet-5-5', render([c.path]), 'commercial_invoice', [c], because(c.path), new Map());
    const req = seen[0]!;
    expect(req.images?.map((i) => i.label)).toEqual(['Full page 1:', 'Close-up where "cargo.gross_weight_kg" is printed:']);
    expect(req.user).not.toContain('1,200');
  });
  it('agreement confirms; a different value that parses replaces and is held; unreadable and invalid stay held', async () => {
    const a = cand('cargo.gross_weight_kg', 'weight_kg', '1,200 KG');
    const b = cand('cargo.volume_cbm', 'volume_cbm', '2.141 CBM');
    const d = cand('charges.total_amount', 'money', '1,250.50');
    const e = cand('dates.issue_date', 'date', '12/03/2026');
    const r = await visionEscalate(llm([{ path: a.path, value: '1,200 KGS' }, { path: b.path, value: '2.147 CBM' }, { path: d.path, value: '' }, { path: e.path, value: 'twelfth' }]),
      'claude-sonnet-5-5', render([]), 'commercial_invoice', [a, b, d, e], because(a.path, b.path, d.path, e.path), new Map());
    const [ra, rb, rd, re] = r.candidates;
    expect(ra!.confidence).toBeGreaterThanOrEqual(0.95);
    expect(ra!.readModel).toBe('claude-sonnet-5-5');
    expect(rb!.raw).toBe('2.147 CBM');
    expect(rb!.confidence).toBeLessThan(0.95);
    expect(rb!.reasons.at(-1)).toMatch(/2\.141 CBM.*2\.147 CBM.*page image.*person confirms/);
    expect(rd!.reasons.at(-1)).toBe('vision escalation: could not read it');
    expect(rd!.confidence).toBe(0.85);
    expect(re!.reasons.at(-1)).toMatch(/not a valid date/);
    expect(r.accepted).toBe(2);
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 5, model: 'claude-sonnet-5-5' });
  });
  it('a field the first read left empty is added, held for a person, with no box', async () => {
    const r = await visionEscalate(llm([{ path: 'refs.bl_no', value: 'MAEU24051177' }]), 'claude-sonnet-5-5', render([]), 'bill_of_lading', [], new Map(), because('refs.bl_no'));
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]).toMatchObject({ path: 'refs.bl_no', confidence: 0.9, page: null, bbox: null });
  });
  it('agreement on a value that still fails its format check is not auto-applied', async () => {
    const c = cand('cargo.gross_weight_kg', 'weight_kg', '0 KG', { confidence: 0.99, reasons: [] });
    applyChecks([c]);
    const r = await visionEscalate(llm([{ path: c.path, value: '0 KG' }]), 'claude-sonnet-5-5', render([]), 'commercial_invoice', [c], because(c.path), new Map());
    applyChecks(r.candidates);
    expect(r.candidates[0]!.confidence).toBeLessThan(0.95);
  });
  it('regionsFor takes only flagged fields that have a page and a box', () => {
    const cs = [cand('a', 'text', 'x'), cand('b', 'text', 'x', { bbox: null }), cand('c', 'text', 'x')];
    expect(regionsFor(cs, new Set(['a', 'b'])).map((r) => r.id)).toEqual(['a']);
  });
  it('with more flagged fields than it can ask, a failed check and a vision disagreement come before hedged lines', () => {
    const many = Array.from({ length: 25 }, (_, i) => cand(`invoice.lines[${i}].description`, 'text', 'x', { critical: false }));
    const bl = cand('refs.bl_no', 'reference', 'MSKU1234565', { reasons: ['check failed: x'] });
    const conflict = cand('refs.job_reference', 'reference', 'J1', { reasons: ['dual read disagrees: vision read "J2"'] });
    const picked = prioritised([...many, conflict, bl], new Set([...many.map((c) => c.path), bl.path, conflict.path])).map((c) => c.path);
    expect(picked).toHaveLength(20);
    expect(picked.slice(0, 2)).toEqual(['refs.bl_no', 'refs.job_reference']);
  });
});
