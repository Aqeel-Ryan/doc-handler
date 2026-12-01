import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** Insights: per-module reports that respect what the person may see, and margin only with margin.view. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, sales: Client, customs: Client, ops: Client, acc: Client, coord: Client;
let salesId: string;
const run = randomUUID().slice(0, 6);
const NOW = new Date('2026-11-20T10:00:00Z');
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const get = async (c: Client, k: string) => (await c.get(`/insights/${k}`));

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Insights');
  api = await startApi(testDeps(db, () => NOW));
  const mk = async (r: 'owner' | 'staff' | 'sales_manager' | 'sales_coordinator' | 'operations', dept?: 'customs' | 'accounts' | 'sales') => { const u = await newUser(db, T, r, dept ? { department: dept } : {}); if (r === 'sales_manager') salesId = u.id; return new Client(api.base).signIn(u.email); };
  owner = await mk('owner'); sales = await mk('sales_manager', 'sales'); customs = await mk('staff', 'customs'); ops = await mk('operations'); acc = await mk('staff', 'accounts'); coord = await mk('sales_coordinator', 'sales');
  const ins = (dept: string, status: string, ageDays: number, idleDays: number) => sql((t) => t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, status, customer_name, created_at, updated_at) VALUES (app_current_tenant(), $1, $2, 's', 'test', $3, 'Argus Trading', $4, $5)`, [`I-${run}-${Math.random().toString(36).slice(2, 6)}`, dept, status, new Date(NOW.getTime() - ageDays * 864e5), new Date(NOW.getTime() - idleDays * 864e5)]));
  await ins('sales', 'open', 2, 1); await ins('sales', 'open', 20, 9); await ins('customs', 'open', 40, 16); await ins('customs', 'open', 5, 0); await ins('accounts', 'done', 12, 2);
  // quotes: one won (margin 12), one lost, one expired
  const j = async (customer: string) => sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name) VALUES (app_current_tenant(), $1, 'sales', 'quote', 'test', $2) RETURNING id`, [`IQ-${run}-${Math.random().toString(36).slice(2, 6)}`, customer])).rows[0].id as string);
  for (const [st, m, cust] of [['accepted', 12, 'Argus Trading'], ['rejected', 8, 'Zenith Foods'], ['expired', 9, 'Zenith Foods']] as const) {
    const id = await j(cust);
    await sql((t) => t.query(`INSERT INTO customer_quote (tenant_id, job_id, version, currency, cost_amount, margin_pct, sell_amount, status, accepted_at, closed_at) VALUES (app_current_tenant(), $1, 1, 'QAR', 1000, $2, 1120, $3, $4, $5)`, [id, m, st, st === 'accepted' ? NOW : null, st !== 'accepted' ? NOW : null]));
  }
});
afterAll(async () => { await api.close(); await db.end(); });

describe('who sees which report', () => {
  it('the index lists only the reports a role may open; margin only with margin.view', async () => {
    expect(((await owner.get('/insights')).body.reports as string[]).sort()).toEqual(['accounts', 'automation', 'customs', 'documents', 'inbox', 'jobs', 'margin', 'quotes']);
    const s = (await sales.get('/insights')).body.reports as string[];
    expect(s).toEqual(expect.arrayContaining(['jobs', 'quotes', 'margin']));
    expect(s).not.toContain('automation'); expect(s).not.toContain('accounts');
    expect((await coord.get('/insights')).body.reports).not.toContain('margin');
    expect((await ops.get('/insights')).body.reports).not.toContain('margin');
    expect((await acc.get('/insights')).body.reports).toEqual(expect.arrayContaining(['accounts', 'jobs']));
  });
  it('a report that is not for a role is refused (the audit records it); margin answers 404 so its existence is not shown', async () => {
    expect((await get(sales, 'automation')).status).toBe(403);
    expect((await get(sales, 'accounts')).status).toBe(403);
    expect((await get(ops, 'quotes')).status).toBe(403);
    expect((await get(coord, 'margin')).status).toBe(404);
    expect((await get(ops, 'margin')).status).toBe(404);
    expect((await get(owner, 'nonsense')).status).toBe(404);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'permission.denied' AND data->>'reason' = 'insight'`)).rows[0].n))).toBeGreaterThanOrEqual(3);
  });
  it('Insights is Core, but a company without a module sees none of that module\'s reports', async () => {
    await sql((t) => t.query(`UPDATE tenant_entitlement SET enabled = false WHERE module = 'sales'`));
    const r = (await owner.get('/insights')).body.reports as string[];
    expect(r).toContain('jobs'); expect(r).not.toContain('quotes'); expect(r).not.toContain('margin');
    expect((await get(owner, 'quotes')).status).toBe(404);
    await sql((t) => t.query(`UPDATE tenant_entitlement SET enabled = true WHERE module = 'sales'`));
  });
});

describe('what the figures count', () => {
  it('jobs: volumes, ageing buckets, idle jobs, and the days to close; a department sees only its own', async () => {
    const o = (await get(owner, 'jobs')).body;
    expect(o.counts.open).toBeGreaterThanOrEqual(4);
    expect(o.ageing.map((a: { bucket: string }) => a.bucket)).toEqual(['0-7 days', '8-14 days', '15-30 days', 'over 30 days']);
    expect(o.ageing.find((a: { bucket: string }) => a.bucket === 'over 30 days').n).toBeGreaterThanOrEqual(1);
    expect(o.idle.find((i: { overDays: number }) => i.overDays === 7).n).toBeGreaterThanOrEqual(2);
    const c = (await get(customs, 'jobs')).body;
    expect(c.byDepartment.map((d: { department: string }) => d.department)).toEqual(['customs']);
    expect(c.counts.open).toBe(2);
    expect(o.byDepartment.length).toBeGreaterThan(c.byDepartment.length);
  });
  it('quotes: won, lost, expired and the win rate; no margin anywhere in it', async () => {
    const q = (await get(owner, 'quotes')).body;
    expect(q.stats).toMatchObject({ won: 1, lost: 1, expired: 1, winRatePct: 33.3 });
    expect(q.stats.lostReasons).toBeDefined();
    expect(JSON.stringify(q)).not.toMatch(/margin/i);
  });
  it('margin: the margin Sales confirmed on accepted quotations, by month and customer, for those who may see margins', async () => {
    const m = (await get(sales, 'margin')).body;
    expect(m.byMonth).toEqual([{ month: '2026-11', won: 1, avg_margin_pct: 12 }]);
    expect(m.byCustomer).toEqual([{ customer: 'Argus Trading', won: 1, avg_margin_pct: 12 }]);
  });
  it('documents: extraction accuracy counts model-read fields no person later changed; shipments the person cannot see are not in it', async () => {
    const a = (await owner.post('/shipments', { reference: `IN-A-${run}` })).body.id as string, b = (await owner.post('/shipments', { reference: `IN-B-${run}` })).body.id as string;
    const mineDoc = await addDocument(db, T, a, 'commercial_invoice', { 'refs.invoice_no': ['INV-1', 'reference'], 'commercial.currency': ['USD', 'currency'], 'commercial.total_amount': ['100.00', 'money'] });
    await addDocument(db, T, b, 'commercial_invoice', { 'refs.invoice_no': ['INV-2', 'reference'], 'commercial.currency': ['USD', 'currency'] });
    // a person corrects one field on the first document
    await sql(async (t) => {
      const f = (await t.query(`SELECT id, document_version_id FROM extracted_field WHERE document_version_id = $1 AND path = 'commercial.total_amount'`, [mineDoc.versionId])).rows[0];
      await t.query(`UPDATE extracted_field SET superseded_at = now() WHERE id = $1`, [f.id]);
      const h = (await t.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source) VALUES (app_current_tenant(), $1, 'commercial.total_amount', '110.00', '{"v":110}', 'money', 1, 'human') RETURNING id`, [f.document_version_id])).rows[0].id;
      await t.query(`UPDATE extracted_field SET superseded_by = $2 WHERE id = $1`, [f.id, h]);
    });
    const all = (await get(owner, 'documents')).body;
    expect(all.corrected).toBe(1);
    expect(all.fields).toBeGreaterThanOrEqual(5);
    expect(all.byType.find((t: { docType: string }) => t.docType === 'commercial_invoice').corrected).toBe(1);
    // a Sales manager on shipment B only does not see shipment A's fields
    await sql((t) => t.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'creator', 'test')`, [b, salesId]));
    const mine = (await get(sales, 'documents')).body;
    expect(mine.fields).toBeLessThan(all.fields);
    expect(mine.corrected).toBe(0);
  });
  it('automation: drafts the automation wrote, how many a person sent and how many were discarded', async () => {
    const id = (await sql(async (t) => (await t.query(`SELECT id FROM job LIMIT 1`)).rows[0].id)) as string;
    await sql(async (t) => { for (const st of ['sent', 'sent', 'cancelled']) await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, status) VALUES (app_current_tenant(), $1, 'status_update', '{}', 's', 'b', 'service:sales-automation', $2)`, [id, st]); });
    const a = (await get(owner, 'automation')).body;
    expect(a).toMatchObject({ sent: 2, discarded: 1, usedPct: 66.7 });
  });
  it('accounts: receivables by how late they are; purchase invoices by state', async () => {
    const r = (await get(acc, 'accounts')).body;
    expect(r.receivables.map((x: { bucket: string }) => x.bucket)).toEqual(['not yet due', '1-30 days late', '31-60 days late', 'over 60 days late']);
    expect(Array.isArray(r.purchaseInvoices)).toBe(true);
  });
  it('inbox: the unmet-request report for a month and the sorter agreement', async () => {
    const i = (await get(owner, 'inbox')).body;
    expect(i.month).toBe('2026-11');
    expect(i.unmet).toBeDefined(); expect(i.agreement).toBeDefined();
    const bad = await owner.get('/insights/inbox?month=2026-13');
    expect(bad.body.month).toBe('2026-11');
  });
});
