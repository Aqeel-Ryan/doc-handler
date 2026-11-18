import { describe, expect, it } from 'vitest';
import type { GenerateRequest, LayoutBlock, LayoutDoc, LlmProvider, LlmResult } from '@marsa/kernel';
import { unitFromContext, type FieldCandidate } from '../src/extract/postprocess.ts';
import { secondRead, secondReadable, SECOND_READ_CONFIDENCE } from '../src/extract/second-read.ts';

const block = (id: string, text: string, x0: number, y0: number, x1: number, line: number): LayoutBlock =>
  ({ id, page: 1, text, bbox: { x0, y0, x1, y1: y0 + 0.012 }, dir: 'ltr', line });

// A packing-list table: "Gross kg" heads a column of bare numbers (MRS-4448).
const table: LayoutDoc = {
  source: 'text_layer', provider: 'test', pageCount: 1, needsOcr: false,
  pages: [{ page: 1, width: 1, height: 1, blocks: [
    block('b1', 'Packages', 0.30, 0.20, 0.38, 1), block('b2', 'Gross kg', 0.45, 0.20, 0.52, 1), block('b3', 'Net kg', 0.60, 0.20, 0.66, 1), block('b4', 'CBM', 0.78, 0.20, 0.82, 1),
    block('b5', '640 Pallets', 0.30, 0.26, 0.40, 2), block('b6', '27,240.00', 0.50, 0.26, 0.57, 2), block('b7', '62.000', 0.78, 0.26, 0.83, 2),
    block('b8', 'Gross weight kg', 0.10, 0.40, 0.24, 3), block('b9', '24,680.00', 0.30, 0.40, 0.37, 3),
    block('b10', 'Total', 0.10, 0.60, 0.15, 4), block('b11', '1,234.00', 0.50, 0.60, 0.57, 4),
  ] }],
};
const b = (id: string) => table.pages[0]!.blocks.find((x) => x.id === id)!;

describe('a bare weight takes its unit from the page, never a guess (D-43)', () => {
  it('from the column heading above it', () => {
    expect(unitFromContext(table, [b('b6')], 'weight_kg')).toEqual({ unit: 'kg', where: 'column heading', text: 'Gross kg' });
    expect(unitFromContext(table, [b('b7')], 'volume_cbm')).toEqual({ unit: 'CBM', where: 'column heading', text: 'CBM' });
  });
  it('from the label to its left on the same line', () => {
    expect(unitFromContext(table, [b('b9')], 'weight_kg')).toEqual({ unit: 'kg', where: 'label', text: 'Gross weight kg' });
  });
  it('from a cited label: the model cited the heading with the value', () => {
    expect(unitFromContext(table, [b('b2'), b('b6')], 'weight_kg')).toEqual({ unit: 'kg', where: 'label', text: 'Gross kg' });
  });
  it('none when the page prints no unit for it', () => {
    const noHeading: LayoutDoc = { ...table, pages: [{ ...table.pages[0]!, blocks: [b('b10'), b('b11')] }] };
    expect(unitFromContext(noHeading, [b('b11')], 'weight_kg')).toBeNull();
  });
});

const held = (over: Partial<FieldCandidate> = {}): FieldCandidate => ({
  path: 'cargo.gross_weight_kg', type: 'weight_kg', raw: '27,240.00', norm: { t: 'number', v: 27240 } as FieldCandidate['norm'],
  confidence: 0.85, reasons: ['model: likely', 'unit from column heading "Gross kg"'], page: 1, bbox: null, blockIds: ['b6'], critical: true, ...over,
});

function stub(fields: Array<{ path: string; value: string; block_ids: string[] }>): LlmProvider & { calls: GenerateRequest<unknown>[] } {
  const calls: GenerateRequest<unknown>[] = [];
  return {
    id: 'stub', calls,
    structure: async () => { throw new Error('not used'); },
    classify: async () => { throw new Error('not used'); },
    generate: async <T>(req: GenerateRequest<T>): Promise<LlmResult<T>> => {
      calls.push(req as GenerateRequest<unknown>);
      const v = req.validate({ fields });
      return v.success ? { status: 'ok', output: v.data, meta: { provider: 'stub', model: req.model, promptVersion: req.promptVersion, repairAttempted: false, inputTokens: 100, outputTokens: 10 } }
        : { status: 'schema_failed', error: v.error, meta: { provider: 'stub', model: req.model, promptVersion: req.promptVersion, repairAttempted: false } };
    },
  };
}

describe('second read of held critical fields (D-43)', () => {
  it('accepts a held value only when an independent read agrees and is verbatim in its own cited blocks', async () => {
    const llm = stub([{ path: 'cargo.gross_weight_kg', value: '27,240.00', block_ids: ['b6'] }]);
    const r = await secondRead(llm, 'claude-opus-5-5', table, 'packing_list', [held()]);
    expect(r).toMatchObject({ asked: 1, accepted: 1 });
    expect(r.candidates[0]!.confidence).toBe(SECOND_READ_CONFIDENCE);
    expect(r.candidates[0]!.reasons.at(-1)).toBe('second read agrees (claude-opus-5-5)');
    expect(llm.calls[0]!.user).not.toContain('27,240.00 ='); // the first read's value is never given to the second
  });

  it('keeps the hold when the reads differ, when the value is not found, or not verbatim', async () => {
    const cases: Array<[Array<{ path: string; value: string; block_ids: string[] }>, RegExp]> = [
      [[{ path: 'cargo.gross_weight_kg', value: '1,234.00', block_ids: ['b11'] }], /second read disagrees/],
      [[{ path: 'cargo.gross_weight_kg', value: '', block_ids: [] }], /second read: not found/],
      [[{ path: 'cargo.gross_weight_kg', value: '27,240.00', block_ids: ['b9'] }], /not verbatim/],
    ];
    for (const [fields, reason] of cases) {
      const r = await secondRead(stub(fields), 'claude-opus-5-5', table, 'packing_list', [held()]);
      expect(r.accepted).toBe(0);
      expect(r.candidates[0]!.confidence).toBe(0.85);
      expect(r.candidates[0]!.reasons.at(-1)).toMatch(reason);
    }
  });

  it('only for holds caused by the model hedging: never a day/month order, a grounding failure or a parse failure', () => {
    expect(secondReadable(held())).toBe(true);
    expect(secondReadable(held({ reasons: ['day/month order not provable from this document'], confidence: 0.9 }))).toBe(false);
    expect(secondReadable(held({ reasons: ['model: likely', 'value not found verbatim in the cited blocks'], confidence: 0 }))).toBe(false);
    expect(secondReadable(held({ norm: null }))).toBe(false);
    expect(secondReadable(held({ critical: false }))).toBe(false);
  });

  it('asks nothing when nothing is held', async () => {
    const llm = stub([]);
    expect(await secondRead(llm, 'claude-opus-5-5', table, 'packing_list', [held({ confidence: 0.99, reasons: [] })])).toMatchObject({ asked: 0, accepted: 0 });
    expect(llm.calls).toHaveLength(0);
  });
});
