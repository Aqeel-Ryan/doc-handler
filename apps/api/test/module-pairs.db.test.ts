import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import { MODULES, type ModuleName } from '@marsa/kernel';
import { markPaid, pushToConnections, recordDutyPaid, saveConnection } from '@marsa/module-workflow';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { routes } from './support/route-table.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Modules in combination. For each pair a company has: every route of its two modules gets past the module guard, every route of the other three is refused, both entry points start a job,
 * and where the two modules touch (a paid duty and Accounts) the hand-off between them is the right one.
 */
const PAIRS: Array<[ModuleName, ModuleName]> = [['sales', 'ops_docs'], ['ops_docs', 'customs'], ['customs', 'accounts'], ['ops_docs', 'transport'], ['sales', 'customs']];
const ENTRY: Record<ModuleName, string> = { sales: '/jobs', ops_docs: '/jobs/from-documents', customs: '/jobs/customs-request', transport: '/jobs/delivery-request', accounts: '/jobs/from-charge' };
const DEPT: Record<ModuleName, string> = { sales: 'sales', ops_docs: 'documentation', customs: 'customs', transport: 'transport', accounts: 'accounts' };
const body = { customer_name: 'Argus Trading', customer_email: 'buyer@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles', container_count: 2, container_type: '40HC' };
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const tx = <R>(t: string, fn: Parameters<typeof withTenant<R>>[2]) => withoutViewer(() => withTenant(db, t, fn));
async function company(modules: readonly ModuleName[]) {
  const t = randomUUID();
  await seedTenant(db, t, `Pair ${modules.join('-')} ${t.slice(0, 6)}`, { modules });
  return { t, c: await new Client(api.base).signIn((await newUser(db, t, 'owner')).email) as Client };
}
beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

describe.each(PAIRS)('%s + %s', (a, b) => {
  it('the routes of the two modules get past the guard, the routes of the other three are refused', async () => {
    const { c } = await company([a, b]);
    for (const r of routes.filter((x) => x.module !== 'core')) {
      const res = await c.req(r.method, r.url, r.method === 'GET' ? undefined : {});
      const mine = r.module === a || r.module === b || !!r.any?.some((m) => m === a || m === b); // a route two modules share is open to a company with either
      if (r.any && mine) expect(res.status, `${r.method} ${r.url}`).toBeLessThan(500); // shared: what it is asked for decides (covered in modules.db.test.ts)
      else if (mine) expect(JSON.stringify(res.body), `${r.method} ${r.url}`).not.toContain('not part of your plan');
      else expect(res.status, `${r.method} ${r.url} (${r.module})`).toBe(403);
    }
  });

  it('both modules start a job in their own department; the other three cannot', async () => {
    const { c } = await company([a, b]);
    for (const m of MODULES) {
      const r = await c.post(ENTRY[m], body);
      if (m === a || m === b) { expect(r.status, `${m}: ${JSON.stringify(r.body)}`).toBeLessThan(300); expect(r.body.current_department).toBe(DEPT[m]); }
      else expect(r.status, m).toBe(403);
    }
  });
});

describe('where two modules touch', () => {
  async function declaredJob(t: string, c: Client) {
    const jobId = (await c.post('/jobs/customs-request', body)).body.id as string;
    await tx(t, (x) => x.query(`INSERT INTO customs_declaration (tenant_id, job_id, status, declaration_no) VALUES (app_current_tenant(), $1, 'submitted', 'D-1')`, [jobId]));
    return jobId;
  }
  const actor = { label: `user:${randomUUID()}`, userId: randomUUID(), role: 'owner', functions: ['customs'] } as never;
  const pending = (t: string) => tx(t, async (x) => Number((await x.query(`SELECT count(*) AS n FROM hub_outbound WHERE field_group = 'charges'`)).rows[0].n));
  const charges = (t: string, jobId: string) => tx(t, async (x) => (await x.query(`SELECT kind, direction FROM job_charge WHERE job_id = $1 ORDER BY direction`, [jobId])).rows);

  it('Customs + Accounts: the paid duty is on the job for Accounts to invoice, and nothing is sent to a TMS', async () => {
    const { t, c } = await company(['customs', 'accounts']);
    await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const jobId = await declaredJob(t, c);
    await tx(t, (x) => recordDutyPaid(x, actor, jobId, { amount: 120, currency: 'QAR', receiptRef: 'R-1' }));
    expect(await charges(t, jobId)).toEqual([{ kind: 'duty', direction: 'payable' }, { kind: 'duty', direction: 'receivable' }]);
    expect(await pending(t)).toBe(0);
  });

  it('Customs alone with a TMS: the same duty is on the job and also waits for a person to approve sending it there', async () => {
    const { t, c } = await company(['customs']);
    await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const jobId = await declaredJob(t, c);
    await tx(t, (x) => recordDutyPaid(x, actor, jobId, { amount: 120, currency: 'QAR', receiptRef: 'R-1' }));
    expect(await charges(t, jobId)).toHaveLength(2);
    expect(await pending(t)).toBe(1);
    expect((await c.get(`/jobs/${jobId}/charges.csv`)).status).toBe(200);
  });

  it('Customs alone with a TMS: duty, import VAT and a fee each go as a separate charge line, as pass-through disbursements', async () => {
    const { t, c } = await company(['customs']);
    await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const jobId = await declaredJob(t, c);
    await tx(t, (x) => recordDutyPaid(x, actor, jobId, { amount: 120, currency: 'QAR', receiptRef: 'R-1', vatAmount: 18 }));
    // a port fee paid for the cargo
    const pid = await tx(t, async (x) => (await x.query(`INSERT INTO payment_request (tenant_id, job_id, purpose, payee, amount, currency, status, requested_by, approved_by, approved_at, bill_no) VALUES (app_current_tenant(), $1, 'port', 'Port Authority', 75, 'QAR', 'approved', 'user:t', 'user:u', now(), 'BILL-7') RETURNING id`, [jobId])).rows[0].id as string);
    await tx(t, (x) => markPaid(x, actor, jobId, pid, 'RC-9'));
    const pushed = await tx(t, async (x) => (await x.query(`SELECT payload FROM hub_outbound WHERE job_id = $1 AND field_group = 'charges' ORDER BY created_at`, [jobId])).rows.map((r) => r.payload as { charge_lines: Array<{ kind: string; amount: number; currency: string; pass_through: boolean; description: string }>; duty_paid?: number; vat_paid?: number | null }));
    expect(pushed).toHaveLength(2);
    expect(pushed[0]!.charge_lines.map((l) => [l.kind, l.amount, l.currency, l.pass_through])).toEqual([['duty', 120, 'QAR', true], ['vat', 18, 'QAR', true]]);
    expect(pushed[0]).toMatchObject({ duty_paid: 120, vat_paid: 18 });
    expect(pushed[0]!.charge_lines[1]!.description).toMatch(/^Import VAT/);
    expect(pushed[1]!.charge_lines).toEqual([expect.objectContaining({ kind: 'fee', purpose: 'port', amount: 75, currency: 'QAR', pass_through: true, description: 'Port Authority, bill BILL-7' })]);
  });

  it('Customs + Accounts: a paid fee is for Accounts to invoice and is not sent to the TMS', async () => {
    const { t, c } = await company(['customs', 'accounts']);
    await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const jobId = await declaredJob(t, c);
    const pid = await tx(t, async (x) => (await x.query(`INSERT INTO payment_request (tenant_id, job_id, purpose, payee, amount, currency, status, requested_by, approved_by, approved_at) VALUES (app_current_tenant(), $1, 'terminal', 'Terminal', 40, 'QAR', 'approved', 'user:t', 'user:u', now()) RETURNING id`, [jobId])).rows[0].id as string);
    await tx(t, (x) => markPaid(x, actor, jobId, pid, 'RC-1'));
    expect(await pending(t)).toBe(0);
  });

  it('Sales + Customs: what Sales produces is Sales’; Operations’ data is not produced here, so nothing of it is queued', async () => {
    const { t, c } = await company(['sales', 'customs']);
    await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const jobId = (await c.post('/jobs', body)).body.id as string;
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'booking', producedBy: 'sales', payload: { customer_name: 'Argus Trading', incoterm: 'FOB' } }))).toBe(1);
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'status', producedBy: 'ops_docs', payload: { status: 'x' } }))).toBe(0);
  });

  it('Ops + Transport: each module’s group is queued only for the module that has it', async () => {
    const { t, c } = await company(['ops_docs', 'transport']);
    await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const jobId = (await c.post('/jobs/from-documents', body)).body.id as string;
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'status', producedBy: 'ops_docs', payload: { status: 'documents_in_order' } }))).toBe(1);
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'transport', producedBy: 'transport', payload: { delivery_date: '2026-12-01' } }))).toBe(1);
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'customs', producedBy: 'customs', payload: { declaration_no: 'D-1' } }))).toBe(0);
  });
});
