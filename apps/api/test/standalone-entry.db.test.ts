import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import { MODULES, type ModuleName } from '@marsa/kernel';
import { outsideView, pushToConnections, saveConnection, ingestRecords, getConnection } from '@marsa/module-workflow';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Each module can start a job by itself, in its own department, and nothing of another module appears or answers. The steps a company does not license are one line each, from real data.
 */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const ENTRY: Record<ModuleName, { path: string; department: string }> = {
  sales: { path: '/jobs', department: 'sales' }, ops_docs: { path: '/jobs/from-documents', department: 'documentation' }, customs: { path: '/jobs/customs-request', department: 'customs' },
  transport: { path: '/jobs/delivery-request', department: 'transport' }, accounts: { path: '/jobs/from-charge', department: 'accounts' },
};
const body = { customer_name: 'Argus Trading', customer_email: 'buyer@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles', container_count: 2, container_type: '40HC', note: 'from the customer' };
const run = randomUUID().slice(0, 6);

async function company(modules: readonly ModuleName[]) {
  const t = randomUUID();
  await seedTenant(db, t, `Alone ${modules.join('-')} ${run}`, { modules });
  const u = await newUser(db, t, 'owner');
  return { t, c: await new Client(api.base).signIn(u.email) };
}
const tx = <R>(t: string, fn: Parameters<typeof withTenant<R>>[2]) => withoutViewer(() => withTenant(db, t, fn));

beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

describe('each module starts a job by itself, in its own department', () => {
  for (const m of MODULES) {
    it(`${m} alone: its own entry point works, the others answer "not part of your plan"`, async () => {
      const { t, c } = await company([m]);
      const r = await c.post(ENTRY[m].path, m === 'sales' ? { ...body, note: undefined } : body);
      expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
      const job = (r.body.id ? r.body : r.body.job) as { id: string; current_department: string };
      expect(job.current_department).toBe(ENTRY[m].department);
      expect(await tx(t, async (x) => (await x.query(`SELECT field FROM job_field_source WHERE job_id = $1 AND source_kind = 'person'`, [job.id])).rowCount)).toBeGreaterThan(3); // what the person typed remembers its source
      for (const other of MODULES.filter((x) => x !== m)) {
        const o = await c.post(ENTRY[other].path, other === 'sales' ? { ...body, note: undefined } : body);
        expect(o.status, `${other} entry in a ${m}-only company`).toBe(403);
      }
    });
  }
});

describe('a step the company does not license is one line, from real data', () => {
  it('Customs alone, fed by a TMS: the other steps are lines naming the TMS; a person records what happened outside; a licensed step cannot be recorded as outside', async () => {
    const { t, c } = await company(['customs']);
    const id = await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', mapping: { id: 'ref', fields: { customer_name: 'customer' } }, entryDepartment: 'customs' }));
    const conn = await tx(t, (x) => getConnection(x, id));
    await tx(t, (x) => ingestRecords(x, conn, [{ ref: 'X-1', customer: 'Argus' }], new Date()));
    const jobId = await tx(t, async (x) => (await x.query(`SELECT job_id FROM hub_external_ref LIMIT 1`)).rows[0].job_id as string);
    expect(await tx(t, async (x) => (await x.query(`SELECT current_department FROM job WHERE id = $1`, [jobId])).rows[0].current_department)).toBe('customs');
    const v = (await c.get(`/jobs/${jobId}/outside`)).body as { licensed: string[]; lines: Array<{ step: string; line: string; from: string }> };
    expect(v.licensed).toEqual(['customs']);
    expect(v.lines.map((l) => l.step)).toEqual(['enquiry', 'quote', 'booking', 'documents', 'tracking', 'delivery', 'invoice']);
    expect(v.lines.find((l) => l.step === 'quote')).toMatchObject({ line: 'Quote – in your TMS (Our TMS)', from: 'tms' });
    expect((await c.post(`/jobs/${jobId}/outside`, { step: 'invoice', note: 'invoiced in our accounts system, INV-334', outcome_on: '2026-11-12' })).status).toBe(200);
    const after = (await c.get(`/jobs/${jobId}/outside`)).body.lines.find((l: { step: string }) => l.step === 'invoice');
    expect(after).toMatchObject({ from: 'note', line: 'Invoicing – invoiced in our accounts system, INV-334, 12 Nov' });
    expect((await c.post(`/jobs/${jobId}/outside`, { step: 'customs', note: 'cleared by us' })).status).toBe(409);
    expect(await tx(t, async (x) => (await x.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'job.outside_recorded'`)).rows[0].n)).toBe(1);
  });

  it('with nothing known the line says it is handled outside MARSA, and a company that has every module has no such lines', async () => {
    const { t, c } = await company(['sales']);
    const r = await c.post('/jobs', { ...body, note: undefined });
    const jobId = r.body.id as string;
    expect((await c.get(`/jobs/${jobId}/outside`)).body.lines.find((l: { step: string }) => l.step === 'customs')).toMatchObject({ line: 'Customs – handled outside MARSA', from: 'none' });
    const all = await company(MODULES);
    const j2 = (await all.c.post('/jobs', { ...body, note: undefined })).body.id as string;
    expect((await all.c.get(`/jobs/${j2}/outside`)).body.lines).toEqual([]);
    void t;
  });
});

describe('without Accounts the job still has its charges summary, as CSV', () => {
  it('Customs alone: the paid duty is on the job, exported as CSV, with spreadsheet formulas neutralised', async () => {
    const { t, c } = await company(['customs']);
    const jobId = (await c.post('/jobs/customs-request', body)).body.id as string;
    await tx(t, (x) => x.query(`INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, created_by) VALUES (app_current_tenant(), $1, 'duty', 'payable', '=HYPERLINK("x")', 'Customs authority', 120, 'QAR', 'customs', 'seed')`, [jobId]));
    const r = await c.get(`/jobs/${jobId}/charges.csv`);
    expect(r.status).toBe(200);
    expect(String(r.body)).toContain("\"'=HYPERLINK");
  });
});

describe('what a module produces goes to the TMS when the module that would keep it is off', () => {
  it('only the producing module’s licence is checked, and every write waits for a person', async () => {
    const { t } = await company(['customs']);
    const id = await tx(t, (x) => saveConnection(x, `user:${randomUUID()}`, { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' }, entryDepartment: 'customs' }));
    const jobId = await tx(t, async (x) => { const { createEntryJob } = await import('@marsa/module-workflow'); return (await createEntryJob(x, { label: `user:${randomUUID()}`, userId: null, role: 'owner', functions: ['customs'] } as never, 'customs', { customer_name: 'Argus' })).id; });
    // paid duty from Customs while Accounts is off: queued for approval, not sent
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'charges', producedBy: 'customs', payload: { duty_paid: 120, duty_currency: 'QAR' } }))).toBe(1);
    // the same from a module the company does not have: nothing
    expect(await tx(t, (x) => pushToConnections(x, { jobId, group: 'quote', producedBy: 'sales', payload: { sell: 900 } }))).toBe(0);
    expect(await tx(t, async (x) => (await x.query(`SELECT status, module FROM hub_outbound WHERE connection_id = $1`, [id])).rows)).toEqual([{ status: 'pending_approval', module: 'customs' }]);
    void outsideView;
  });
});
