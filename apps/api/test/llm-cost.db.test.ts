import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, withoutTenant, type Db } from '@marsa/db';
import { llmCostReport, recordCostAlerts } from '@marsa/access';
import { newTenant, setupDb } from './helpers.ts';

/** Model cost per company, task and model, per request against a ceiling, and the alert (docs/guides/model-routing.md). */
let db: Db, A: string, B: string;
const NOW = new Date('2026-11-21T12:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const use = (t: string, task: string, model: string, i: number, o: number, cost: number | null, at: Date, batch = false) => withTenant(db, t, (tx) => tx.query(
  `INSERT INTO llm_usage (tenant_id, task, model, input_tokens, output_tokens, cost, currency, status, at, batch) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 200, $7, $8)`, [task, model, i, o, cost, cost === null ? null : 'USD', at, batch]));
const req = (t: string, n: number, at: Date) => withTenant(db, t, async (tx) => { for (let k = 0; k < n; k++) await tx.query(`INSERT INTO usage_request (tenant_id, dedupe_key, kind, counted, reason, at) VALUES (app_current_tenant(), $1, 'email', true, 'test', $2)`, [`k${k}-${Math.random()}`, at]); });

beforeAll(async () => {
  db = await setupDb(); A = await newTenant(db, 'CostA'); B = await newTenant(db, 'CostB');
  await use(A, 'structure supplier_invoice', 'claude-haiku-5-5', 1000, 100, 0.2, day(1));
  await use(A, 'structure supplier_invoice', 'claude-sonnet-5-5', 2000, 200, 1.0, day(1));
  await use(A, 'rescore', 'claude-haiku-5-5', 500, 50, 0.1, day(2), true);
  await use(A, 'old', 'claude-haiku-5-5', 1, 1, 9, day(60)); // outside the window
  await req(A, 10, day(1));
  await use(B, 'classify', 'some-unpriced-model', 100, 10, null, day(1));
  await req(B, 4, day(1));
});
afterAll(async () => { await db.end(); });

describe('model cost report', () => {
  it('sums per company, task and model inside the window only; batch calls are counted apart', async () => {
    const r = await llmCostReport(db, { from: day(30), to: NOW, ceiling: null });
    const a = r.rows.filter((x) => x.tenantId === A);
    expect(a.map((x) => [x.task, x.model, x.calls, x.batchCalls, x.cost]).sort()).toEqual([['rescore', 'claude-haiku-5-5', 1, 1, 0.1], ['structure supplier_invoice', 'claude-haiku-5-5', 1, 0, 0.2], ['structure supplier_invoice', 'claude-sonnet-5-5', 1, 0, 1]].sort());
    expect(r.companies.find((c) => c.tenantId === A)).toMatchObject({ currency: 'USD', calls: 3, requests: 10, costPerRequest: 0.13 });
  });
  it('a company whose calls have no price shows n/a, never zero cost per request', async () => {
    const r = await llmCostReport(db, { from: day(30), to: NOW, ceiling: 0.01 });
    const b = r.companies.find((c) => c.tenantId === B)!;
    expect(b).toMatchObject({ currency: null, unpricedCalls: 1, costPerRequest: null, overCeiling: false });
  });
  it('the alert: a company over the ceiling is flagged, one under it is not; no ceiling, no alert', async () => {
    // (companies left by earlier runs on a shared test database carry the same figures: look at this run's own two)
    expect((await llmCostReport(db, { from: day(30), to: NOW, ceiling: 0.1 })).alerts.map((c) => c.tenantId).filter((t) => t === A || t === B)).toEqual([A]);
    expect((await llmCostReport(db, { from: day(30), to: NOW, ceiling: 0.5 })).alerts.filter((c) => c.tenantId === A || c.tenantId === B)).toEqual([]);
    expect((await llmCostReport(db, { from: day(30), to: NOW, ceiling: null })).alerts).toEqual([]);
  });
  it('the worker check writes one operator-audit row per company per day, and says so once', async () => {
    const first = await recordCostAlerts(db, NOW, { windowDays: 30, ceiling: 0.1 });
    expect(first.some((l) => l.includes('CostA'))).toBe(true);
    expect(await recordCostAlerts(db, NOW, { windowDays: 30, ceiling: 0.1 })).toEqual([]);
    const n = await withoutTenant(db, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM platform_audit WHERE action = 'llm_cost.over_ceiling' AND tenant_id = $1`, [A])).rows[0].n));
    expect(n).toBe(1);
  });
});
