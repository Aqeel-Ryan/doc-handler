import { describe, expect, it } from 'vitest';
import { jobFileMismatches, PortIndex } from '../src/index.ts';
import type { FileSignalsLike } from '../src/ops.ts';

/** Transshipment against the JOB (scenarios 1 and 7 of docs/plans/TRANSSHIPMENT.md): a port that is a hub on the journey is not the destination. */
const ports = new PortIndex([
  { code: 'AEJEA', country: 'AE', name: 'Jebel Ali' }, { code: 'QAHMD', country: 'QA', name: 'Hamad Port|Hamad' }, { code: 'CNSHA', country: 'CN', name: 'Shanghai' }, { code: 'KWSWK', country: 'KW', name: 'Shuwaikh' },
]);
const base = { origin_port: 'Shanghai', origin_country: 'CN', weight_kg: null, container_count: null, commodity: null, incoterm: null } as never;
const hamad = { ...(base as object), destination_port: 'Hamad', destination_country: 'QA' } as never;
const kuwait = { ...(base as object), destination_port: 'Shuwaikh', destination_country: 'KW' } as never;
const sig = (facts: Record<string, string | null>): FileSignalsLike => ({ requiredKnown: true, received: 4, total: 4, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [], facts, containers: [] } as never);
const dest = (job: never, facts: Record<string, string>) => jobFileMismatches(job, sig({ 'routing.pol': 'Shanghai CNSHA', ...facts }), ports).filter((m) => m.field === 'destination');

describe('1. the B/L\'s port of discharge is the hub, the place of delivery is the job\'s destination', () => {
  it('is not a discrepancy when the place of delivery matches the job', () => {
    expect(dest(hamad, { 'routing.pod': 'Jebel Ali AEJEA', 'routing.place_of_delivery': 'Hamad Port QAHMD' })).toEqual([]);
  });
  it('is still flagged when neither the POD nor the place of delivery matches', () => {
    expect(dest(hamad, { 'routing.pod': 'Jebel Ali AEJEA', 'routing.place_of_delivery': 'Jebel Ali AEJEA' })).toHaveLength(1);
  });
  it('is still flagged when the POD is a hub and nothing says where the cargo goes after it', () => {
    expect(dest(hamad, { 'routing.pod': 'Jebel Ali AEJEA' })).toHaveLength(1);
  });
});

describe('7. through Hamad to Kuwait: Qatar is the hub, not the destination', () => {
  it('a Hamad POD with a Shuwaikh place of delivery matches a job whose destination is Kuwait', () => {
    expect(dest(kuwait, { 'routing.pod': 'Hamad Port QAHMD', 'routing.place_of_delivery': 'Shuwaikh KWSWK' })).toEqual([]);
  });
  it('and without a place of delivery the Qatar POD is flagged against a Kuwait job (nothing says it is only a hub)', () => {
    expect(dest(kuwait, { 'routing.pod': 'Hamad Port QAHMD' })).toHaveLength(1);
  });
});

describe('quotes and rate sheets keep the routing, from the words written and nowhere else', async () => {
  const { routingSaid } = await import('../src/index.ts');
  const { validateRates } = await import('../src/rates/import.ts');
  const { PortResolver } = await import('@marsa/kernel');
  const resolver = new PortResolver([{ code: 'AEJEA', country: 'AE', name: 'Jebel Ali' }, { code: 'QAHMD', country: 'QA', name: 'Hamad Port|Hamad' }, { code: 'CNSHA', country: 'CN', name: 'Shanghai' }], new Map());
  it('a partner who writes "via Jebel Ali" is via a hub; "direct service" is direct; saying nothing records nothing', () => {
    expect(routingSaid('Service   Via Jebel Ali transhipment, weekly')).toEqual({ routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(routingSaid('T/S at Salalah, 22 days')).toEqual({ routing: 'via_hub', via_port: 'Salalah' });
    expect(routingSaid('Direct service, weekly MSC sailing')).toEqual({ routing: 'direct', via_port: null });
    expect(routingSaid('Ocean freight USD 1,850 per 40HC, MSC, 24 days')).toBeNull();
  });
  it('a rate sheet column "Via" gives the line its routing and hub; blank says nothing; an unknown port is put to a person', () => {
    const table = { headers: ['POL', 'POD', 'Rate', 'Currency', 'Via'], rows: [['Shanghai', 'Hamad Port', '1900', 'USD', 'Jebel Ali'], ['Shanghai', 'Hamad Port', '2300', 'USD', 'Direct'], ['Shanghai', 'Hamad Port', '2000', 'USD', ''], ['Shanghai', 'Hamad Port', '1950', 'USD', 'Nowhereville']], sheet: null };
    const r = validateRates(table, { origin_port: 0, destination_port: 1, amount: 2, currency: 3, via: 4 }, { mode: 'FCL' }, '2026-11-25', resolver);
    expect(r.accepted.map((x) => [x.routing, x.viaPort, x.viaCode])).toEqual([['via_hub', 'Jebel Ali', 'AEJEA'], ['direct', null, null], [null, null, null], ['via_hub', 'Nowhereville', null]]);
    expect(r.ports.map((p) => p.raw)).toContain('Nowhereville');
  });
});
