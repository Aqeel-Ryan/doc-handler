import { describe, expect, it } from 'vitest';
import { evidenceItem, parseEvidence } from '../src/evidence.ts';

describe('problem evidence has one shape', () => {
  it('accepts the shape the document checks write, and the empty list', () => {
    expect(parseEvidence([])).toEqual([]);
    const e = evidenceItem({ documentId: 'd1', docType: 'packing_list', path: 'cargo.gross_weight_kg', raw: '1000 KGS', confidence: 0.9, page: 2, bbox: [0, 0, 1, 1] });
    expect(parseEvidence([e])).toEqual([e]);
  });
  it('refuses anything else, and says where', () => {
    expect(() => parseEvidence({ grade: 'high', seen: {} })).toThrow(/not in the shared shape/);
    expect(() => parseEvidence([{ documentId: 'd', docType: 'x' }])).toThrow(/role/);
    expect(() => parseEvidence([evidenceItem({ documentId: 'd', docType: 'x', confidence: 3 })])).toThrow(/confidence/);
    expect(() => parseEvidence([{ ...evidenceItem({ documentId: 'd', docType: 'x' }), extra: 1 }])).toThrow();
  });
});
