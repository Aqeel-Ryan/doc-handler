import { describe, expect, it } from 'vitest';
import type { Db } from '@marsa/db';
import { allocateByRequests, gcpCostReport } from '../src/gcp-cost.ts';

const FROM = new Date('2026-11-01T00:00:00Z'), TO = new Date('2026-12-01T00:00:00Z');
const noDb = { query: async () => ({ rows: [] }) } as unknown as Db;

describe('splitting a shared cost', () => {
  it('splits by request share and rounds to cents', () => {
    const a = allocateByRequests(100, [{ tenantId: 'a', company: 'A', requests: 30 }, { tenantId: 'b', company: 'B', requests: 10 }]);
    expect(a.map((x) => [x.company, x.cost])).toEqual([['A', 75], ['B', 25]]);
    expect(a[0]!.share).toBeCloseTo(0.75);
  });
  it('no requests anywhere allocates nothing instead of dividing by zero', () => {
    expect(allocateByRequests(100, [{ tenantId: 'a', company: 'A', requests: 0 }]).map((x) => x.cost)).toEqual([0]);
    expect(allocateByRequests(100, [])).toEqual([]);
  });
});

describe('the Google Cloud cost report', () => {
  it('is off, with the reason, until the billing table is set; a malformed table name is refused before anything is sent', async () => {
    expect(await gcpCostReport(noDb, { from: FROM, to: TO, env: {} })).toMatchObject({ enabled: false, reason: expect.stringMatching(/Not set up/) });
    let called = false;
    const r = await gcpCostReport(noDb, { from: FROM, to: TO, env: { GCP_BILLING_TABLE: 'p.d.t`; DROP' }, fetchImpl: (async () => { called = true; return new Response('{}'); }) as typeof fetch });
    expect(r).toMatchObject({ enabled: false });
    expect(called).toBe(false);
  });
  it('asks BigQuery with parameters, reads the rows per service, and totals them', async () => {
    const sent: Array<{ url: string; body: any; auth: string | null }> = [];
    const f = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: init.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init.headers).get('authorization') });
      return new Response(JSON.stringify({ jobComplete: true, rows: [{ f: [{ v: 'Cloud Run' }, { v: 'USD' }, { v: '12.345' }] }, { f: [{ v: 'Cloud SQL' }, { v: 'USD' }, { v: '20' }] }] }));
    }) as unknown as typeof fetch;
    const r = await gcpCostReport(noDb, { from: FROM, to: TO, env: { GCP_BILLING_TABLE: 'proj.billing.gcp_billing_export_v1_X', GCP_ACCESS_TOKEN: 't0k' }, fetchImpl: f });
    expect(r).toMatchObject({ enabled: true, currency: 'USD', total: 32.35, byService: [{ service: 'Cloud Run', cost: 12.35 }, { service: 'Cloud SQL', cost: 20 }] });
    expect(sent[0]!.url).toContain('/projects/proj/queries');
    expect(sent[0]!.auth).toBe('Bearer t0k');
    expect(sent[0]!.body.queryParameters.map((p: { name: string }) => p.name)).toEqual(['from', 'to']);
    expect(sent[0]!.body.query).not.toContain('2026-11');   // dates travel as parameters, not in the text
  });
  it('mixed currencies are shown as lines but never added or split', async () => {
    const f = (async () => new Response(JSON.stringify({ jobComplete: true, rows: [{ f: [{ v: 'A' }, { v: 'USD' }, { v: '1' }] }, { f: [{ v: 'B' }, { v: 'QAR' }, { v: '2' }] }] }))) as unknown as typeof fetch;
    const r = await gcpCostReport(noDb, { from: FROM, to: TO, env: { GCP_BILLING_TABLE: 'p.d.t', GCP_ACCESS_TOKEN: 'x' }, fetchImpl: f });
    expect(r).toMatchObject({ enabled: true, currency: null, total: 0, allocation: [] });
  });
  it('a refused query or no token comes back as a reason, not an error', async () => {
    const denied = (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch;
    expect(await gcpCostReport(noDb, { from: FROM, to: TO, env: { GCP_BILLING_TABLE: 'p.d.t', GCP_ACCESS_TOKEN: 'x' }, fetchImpl: denied })).toMatchObject({ enabled: false, reason: expect.stringMatching(/403/) });
    const noToken = (async () => { throw new Error('connect ECONNREFUSED'); }) as unknown as typeof fetch;
    expect(await gcpCostReport(noDb, { from: FROM, to: TO, env: { GCP_BILLING_TABLE: 'p.d.t' }, fetchImpl: noToken })).toMatchObject({ enabled: false, reason: expect.stringMatching(/token/) });
  });
});
