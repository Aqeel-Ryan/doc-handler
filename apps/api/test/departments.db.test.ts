import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, PASSWORD, setupDb, startApi, testDeps } from './helpers.ts';

let db: Db;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client;
let tenantId: string;

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000'; // the sign-up limit (5 an hour) is real; this suite signs up many companies
  db = await setupDb();
  api = await startApi(testDeps(db));
});
afterAll(async () => { await api.close(); await db.end(); });

const uniq = () => Math.random().toString(36).slice(2, 10);
const register = (email: string, extra: Record<string, unknown> = {}) =>
  new Client(api.base).post('/auth/register', { company_name: 'Al Noor Freight', country: 'QA', owner_name: 'Noor', email, password: PASSWORD, ...extra });

/** The Owner invites someone into a department; they accept and are signed in. */
async function joinAs(c: Client, department: string | null, role = 'staff') {
  const email = `${department ?? role}.${uniq()}@noor.test`;
  const inv = await c.post('/team/invites', { email, role, department });
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  const person = new Client(api.base);
  const acc = await person.post(`/auth/invite/${inv.body.token}`, { display_name: `${department ?? role} person`, password: PASSWORD });
  expect(acc.status, JSON.stringify(acc.body)).toBe(200);
  return person;
}

const enquiry = { customer_name: 'Argus Middle East', direction: 'import', mode: 'LCL', origin_country: 'kr', destination_country: 'QA', commodity: 'Auto parts' };

describe('a company registers itself', () => {
  it('creates the company and its Owner and signs them in', async () => {
    const email = `owner.${uniq()}@noor.test`;
    owner = new Client(api.base);
    const r = await owner.post('/auth/register', { company_name: 'Al Noor Freight', country: 'qa', owner_name: 'Noor', email, password: PASSWORD });
    expect(r.status).toBe(200);
    const me = (await owner.get('/me')).body;
    expect(me.user).toMatchObject({ role: 'owner', display_name: 'Noor' });
    expect(me.tenant.name).toBe('Al Noor Freight');
    expect(me.sandbox).toBeUndefined();
    expect(me.departments).toEqual(['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts']);
    expect(me.setup).toEqual({ departments_confirmed: false, needs_setup: true });
    tenantId = me.tenant.id;
    const audit = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT action FROM audit_entry WHERE action IN ('company.registered', 'user.created')`)).rows);
    expect(audit.map((a) => a.action).sort()).toEqual(['company.registered', 'user.created']);
  });

  it('refuses a used email, a weak password and missing fields', async () => {
    const email = `dup.${uniq()}@noor.test`;
    expect((await register(email)).status).toBe(200);
    expect((await register(email)).status).toBe(400);
    expect((await register(`weak.${uniq()}@noor.test`, { password: 'short' })).status).toBe(400);
    expect((await register(`x.${uniq()}@noor.test`, { company_name: '' })).status).toBe(400);
    expect((await register(`y.${uniq()}@noor.test`, { country: 'Qatar' })).status).toBe(400);
  });

  it('two companies are separate worlds', async () => {
    const other = new Client(api.base);
    await other.post('/auth/register', { company_name: 'Other Freight', country: 'AE', owner_name: 'Other', email: `o.${uniq()}@x.test`, password: PASSWORD });
    const team = (await other.get('/team')).body;
    expect(team.users).toHaveLength(1);
    expect((await other.get('/me')).body.tenant.id).not.toBe(tenantId);
  });
});

describe('people get a department when invited', () => {
  it('a team member needs one; the invite page shows it; it is audited', async () => {
    const bad = await owner.post('/team/invites', { email: `n.${uniq()}@noor.test`, role: 'staff' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/department/i);
    const ok = await owner.post('/team/invites', { email: `c.${uniq()}@noor.test`, role: 'staff', department: 'customs' });
    expect(ok.status).toBe(201);
    const info = (await new Client(api.base).get(`/auth/invite/${ok.body.token}`)).body;
    expect(info).toMatchObject({ department: 'customs', department_label: 'Customs clearance' });
    const a = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'user.invited' ORDER BY id DESC LIMIT 1`)).rows[0]);
    expect(a.data.department).toBe('Customs clearance');
  });

  it('/me tells a department member only their own department', async () => {
    const ops = await joinAs(owner, 'operations');
    const me = (await ops.get('/me')).body;
    expect(me.user.department).toBe('operations');
    expect(me.departments).toEqual(['documentation', 'operations']);
    expect(me.permissions).toEqual(expect.arrayContaining(['job.view', 'job.work', 'job.handoff']));
    expect(me.permissions).not.toContain('team.manage');
    expect((await ops.get('/team')).status).toBe(403);
  });
});

describe('each department sees only its own workflow, through the real routes', () => {
  let sales: Client; let ops: Client; let accounts: Client; let jobId: string;

  beforeAll(async () => {
    sales = await joinAs(owner, 'sales');
    ops = await joinAs(owner, 'operations');
    accounts = await joinAs(owner, 'accounts');
  });

  it('Sales starts a job; Operations and Accounts get nothing, not even a 403 that reveals it exists', async () => {
    const r = await sales.post('/jobs', enquiry);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    jobId = r.body.id;
    expect(r.body).toMatchObject({ current_department: 'sales', stage: 'enquiry', origin_country: 'KR' });
    expect((await sales.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(jobId);
    for (const c of [ops, accounts]) {
      expect((await c.get('/jobs')).body).toEqual([]);
      expect((await c.get(`/jobs/${jobId}`)).status).toBe(404);
      expect((await c.post(`/jobs/${jobId}/stage`, { stage: 'booked' })).status).toBe(404);
      expect((await c.post(`/jobs/${jobId}/handoff`, { to: 'accounts' })).status).toBe(404);
      expect((await c.req('PATCH', `/jobs/${jobId}`, { customer_name: 'Hijack' })).status).toBe(404);
    }
    expect((await owner.get(`/jobs/${jobId}`)).status).toBe(200);
  });

  it('only Sales can start a job', async () => {
    expect((await ops.post('/jobs', enquiry)).status).toBe(403);
  });

  it('bad input is refused with a plain message', async () => {
    expect((await sales.post('/jobs', { ...enquiry, customer_email: 'not-an-email' })).status).toBe(400);
    expect((await sales.post('/jobs', { ...enquiry, ready_date: '12/11/2026' })).status).toBe(400);
    expect((await sales.post('/jobs', { ...enquiry, surprise: 1 })).status).toBe(400);
  });

  it('hand-off: not before the last step, never to a department that is not next; then Operations has it and Sales follows it', async () => {
    expect((await sales.post(`/jobs/${jobId}/handoff`, { to: 'documentation' })).status).toBe(409);
    expect((await sales.post(`/jobs/${jobId}/stage`, { stage: 'booked' })).status).toBe(200);
    expect((await sales.post(`/jobs/${jobId}/handoff`, { to: 'accounts' })).status).toBe(400);
    const h = await sales.post(`/jobs/${jobId}/handoff`, { to: 'documentation', note: 'Booked with MSC' });
    expect(h.status, JSON.stringify(h.body)).toBe(200);
    expect(h.body.shipmentId).toBeTruthy();

    expect((await ops.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(jobId);
    expect((await sales.get('/jobs')).body.map((j: { id: string }) => j.id)).not.toContain(jobId);
    const followed = (await sales.get('/jobs?scope=handed_on')).body.find((j: { id: string }) => j.id === jobId);
    expect(followed.access).toBe('view');
    expect((await sales.post(`/jobs/${jobId}/stage`, { stage: 'quote' })).status).toBe(404);
    expect((await accounts.get(`/jobs/${jobId}`)).status).toBe(404);
    // The shipment file opened from the job belongs to Operations: Sales and Accounts (who see only shipments they are on) never see it.
    const refs = async (c: Client) => ((await c.get('/shipments')).body as Array<{ id: string }>).map((x) => x.id);
    expect(await refs(ops)).toContain(h.body.shipmentId);
    expect(await refs(sales)).not.toContain(h.body.shipmentId);
    expect(await refs(accounts)).not.toContain(h.body.shipmentId);
    expect((await accounts.get(`/shipments/${h.body.shipmentId}`)).status).toBe(404);
    const d = (await ops.get(`/jobs/${jobId}`)).body;
    expect(d.handoffs[0]).toMatchObject({ from_department: 'sales', to_department: 'documentation', note: 'Booked with MSC' });
    expect(d.shipment_id).toBe(h.body.shipmentId);
  });

  it('moving someone to another department changes what they see at once', async () => {
    const opsPerson = { id: (await ops.get('/me')).body.user.id as string }; // by their own session: several people share a display name here
    expect((await ops.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(jobId);
    expect((await owner.req('PATCH', `/team/users/${opsPerson.id}`, { department: 'transport' })).status).toBe(200);
    expect((await ops.get('/jobs')).body).toEqual([]);
    expect((await ops.get('/me')).body.departments).toEqual(['transport']);
    // Their shipment scope moved with them: Transport works from jobs, not from the shipment files.
    expect((await ops.get('/me')).body.user.shipment_scope).toBe('assigned');
    expect(((await ops.get('/shipments')).body as unknown[]).length).toBe(0);
    const a = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'user.department_changed' ORDER BY id DESC LIMIT 1`)).rows[0]);
    expect(a.data).toEqual({ from: 'Operations and documentation', to: 'Transport' });
    // A team member can never be left without a department.
    expect((await owner.req('PATCH', `/team/users/${opsPerson.id}`, { department: null })).status).toBe(400);
  });

  it('another company never sees this company’s jobs', async () => {
    const other = new Client(api.base);
    await other.post('/auth/register', { company_name: 'Rival Freight', country: 'QA', owner_name: 'Rival', email: `r.${uniq()}@x.test`, password: PASSWORD });
    expect((await other.get('/jobs')).body).toEqual([]);
    expect((await other.get(`/jobs/${jobId}`)).status).toBe(404);
  });
});
