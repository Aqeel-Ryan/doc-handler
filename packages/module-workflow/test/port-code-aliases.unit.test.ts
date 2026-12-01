import { describe, expect, it } from 'vitest';
import { jobFileMismatches, PortIndex } from '../src/index.ts';
import type { FileSignalsLike } from '../src/ops.ts';

/** Shanghai on a booking is CNSHA and on a B/L CNSGH: the same sea port, so a document is never said to differ from the job (or from the other document) because of the code. */
const ports = new PortIndex([
  { code: 'CNSGH', country: 'CN', name: 'Shanghai', source: 'seed', functions: '12345---' },
  { code: 'CNSHA', country: 'CN', name: 'Shanghai Hongqiao International Apt', source: 'unlocode', functions: '---4----' },
  { code: 'CNNBO', country: 'CN', name: 'Ningbo', source: 'seed', functions: '12-4----' },
  { code: 'QAHMD', country: 'QA', name: 'Hamad Port|Hamad', source: 'seed', functions: '1-------' },
]);
const job = { origin_port: 'Shanghai', origin_country: 'CN', destination_port: 'Hamad', destination_country: 'QA', weight_kg: null, container_count: null, commodity: null, incoterm: null } as never;
const sig = (pol: string): FileSignalsLike => ({ requiredKnown: true, received: 2, total: 2, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [], facts: { 'routing.pol': pol, 'routing.pod': 'Hamad Port QAHMD' }, containers: [] } as never);
const origin = (pol: string) => jobFileMismatches(job, sig(pol), ports).filter((m) => m.field === 'origin');

describe('the job against its documents', () => {
  it('the booking says CNSHA, the B/L says CNSGH, the job says Shanghai: no origin mismatch for either', () => {
    expect(origin('Shanghai CNSHA')).toEqual([]);
    expect(origin('Shanghai CNSGH')).toEqual([]);
    expect(origin('CNSHA')).toEqual([]);
    expect(origin('CNSHG')).toEqual([]);
  });
  it('a different port is still a mismatch', () => {
    expect(origin('Ningbo CNNGB')).toHaveLength(1);
    expect(origin('Ningbo CNNBO')).toHaveLength(1);
  });
  it('the job may hold either code', () => {
    const j = { ...(job as object), origin_port: 'CNSHA' } as never;
    expect(jobFileMismatches(j, sig('Shanghai CNSGH'), ports).filter((m) => m.field === 'origin')).toEqual([]);
  });
});
