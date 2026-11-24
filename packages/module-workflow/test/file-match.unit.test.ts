import { describe, expect, it } from 'vitest';
import { jobFileMismatches, mismatchLines, PortIndex } from '../src/index.ts';
import type { FileSignalsLike } from '../src/ops.ts';

const ports = new PortIndex([
  { code: 'AEJEA', country: 'AE', name: 'Jebel Ali' }, { code: 'QAHMD', country: 'QA', name: 'Hamad Port|Hamad' }, { code: 'CNNGB', country: 'CN', name: 'Ningbo' }, { code: 'QADOH', country: 'QA', name: 'Doha' },
]);
const job = { origin_port: 'Ningbo', origin_country: 'CN', destination_port: 'Hamad', destination_country: 'QA', weight_kg: 52000 as never, container_count: 2, commodity: 'Porcelain floor tiles 600 x 600 mm, polished, packed on wooden pallets', incoterm: 'FOB' };
const sig = (facts: Record<string, string | null>, containers: string[] = []): FileSignalsLike => ({ requiredKnown: true, received: 4, total: 4, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [], facts, containers });

describe('the documents are checked against the job', () => {
  it('raises a different destination, goods and weight: documents for another consignment', () => {
    const m = jobFileMismatches(job, sig({ 'routing.pod': 'Jebel Ali AEJEA', 'routing.pol': 'Ningbo CNNGB', 'cargo.goods_description': 'Galvanised steel scaffolding couplers', 'cargo.gross_weight_kg': '27,800.00 kg', 'commercial.incoterm': 'FOB' }, ['COSU7120441', 'CSNU4448014']), ports);
    expect(m.map((x) => x.field)).toEqual(['destination', 'weight', 'goods']);
    expect(mismatchLines(m)[0]).toBe('Destination: the documents say Jebel Ali AEJEA, the job says Hamad, QA');
  });
  it('says nothing when the documents agree, or when a value is missing or a port is unknown', () => {
    expect(jobFileMismatches(job, sig({ 'routing.pod': 'Hamad Port QAHMD', 'routing.pol': 'Ningbo', 'cargo.goods_description': 'Polished porcelain tiles 60x60', 'cargo.gross_weight_kg': '50,400 kg', 'commercial.incoterm': 'FOB' }, ['A', 'B']), ports)).toEqual([]);
    expect(jobFileMismatches(job, sig({}), ports)).toEqual([]);
    expect(jobFileMismatches(job, sig({ 'routing.pod': 'Somewhere Nobody Knows' }), ports)).toEqual([]);
    expect(jobFileMismatches(job, null, ports)).toEqual([]);
    expect(jobFileMismatches(job, sig({ 'routing.pod': 'Jebel Ali' }), null)).toEqual([]);
  });
  it('a customer\'s weight estimate within a fifth is not a difference; the container count is', () => {
    expect(jobFileMismatches(job, sig({ 'cargo.gross_weight_kg': '44000' }), ports)).toEqual([]);
    expect(jobFileMismatches(job, sig({}, ['ONE']), ports).map((x) => x.field)).toEqual(['containers']);
  });
});
