import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, PASSWORD, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Company onboarding: each company decides which functions share a department, then invites people into those departments.
 * Everything through the real routes.
 */

let db: Db;
let api: Awaited<ReturnType<typeof startApi>>;

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  db = await setupDb();
  api = await startApi(testDeps(db));
});
afterAll(async () => { await api.close(); await db.end(); });

const uniq = () => Math.random().toString(36).slice(2, 10);

async function newCompany(name = 'Gulf Freight') {
  const owner = new Client(api.base);
  const r = await owner.post('/auth/register', { company_name: name, country: 'QA', owner_name: 'Owner', email: `o.${uniq()}@gulf.test`, password: PASSWORD });
  expect(r.status).toBe(200);
  return owner;
}
const layout = async (c: Client) => (await c.get('/company/departments')).body as { confirmed: boolean; departments: Array<{ id: string; name: string; functions: string[]; people: number; invites: number }> };

async function join(owner: Client, departmentId: string) {
  const inv = await owner.post('/team/invites', { email: `p.${uniq()}@gulf.test`, role: 'staff', department_id: departmentId });
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  const p = new Client(api.base);
  expect((await p.post(`/auth/invite/${inv.body.token}`, { display_name: 'Person', password: PASSWORD })).status).toBe(200);
  return p;
}

describe('a new company sets up its departments', () => {
  it('starts on the usual five, flagged for the setup wizard, and offers templates and the six functions', async () => {
    const owner = await newCompany();
    const me = (await owner.get('/me')).body;
    expect(me.setup).toEqual({ departments_confirmed: false, needs_setup: true });
    const l = await owner.get('/company/departments');
    expect(l.body.confirmed).toBe(false);
    expect(l.body.departments.map((d: { name: string }) => d.name)).toEqual(['Sales and customer service', 'Operations and documentation', 'Customs clearance', 'Transport', 'Accounts']);
    expect(l.body.functions.map((f: { function: string }) => f.function)).toEqual(['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts']);
    expect(l.body.templates.map((t: { key: string }) => t.key)).toEqual(['separate', 'classic', 'file_team', 'one_team']);
  });

  it('the Owner merges Operations, Customs and Documentation into one department and confirms; the wizard is done', async () => {
    const owner = await newCompany();
    const r = await owner.req('PUT', '/company/departments', {
      confirm: true,
      departments: [
        { name: 'Sales', functions: ['sales'] }, { name: 'File team', functions: ['documentation', 'operations', 'customs'] },
        { name: 'Transport', functions: ['transport'] }, { name: 'Accounts', functions: ['accounts'] },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await layout(owner)).departments.map((d) => d.name)).toEqual(['Sales', 'File team', 'Transport', 'Accounts']);
    expect((await owner.get('/me')).body.setup).toEqual({ departments_confirmed: true, needs_setup: false });
    const audit = await withTenant(db, (await owner.get('/me')).body.tenant.id, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'company.departments_saved' ORDER BY id DESC LIMIT 1`)).rows[0]);
    expect(audit.data.departments).toContainEqual({ name: 'File team', functions: ['documentation', 'operations', 'customs'] });
  });

  it('refuses a layout that leaves a function uncovered or in two places, with a plain reason', async () => {
    const owner = await newCompany();
    const base = (await layout(owner)).departments;
    const missing = await owner.req('PUT', '/company/departments', { departments: base.filter((d) => d.name !== 'Customs clearance').map(({ id, name, functions }) => ({ id, name, functions })) });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/Customs is not in any department/);
    const twice = await owner.req('PUT', '/company/departments', { departments: base.map(({ id, name, functions }) => ({ id, name, functions: name === 'Transport' ? ['transport', 'customs'] : functions })) });
    expect(twice.status).toBe(400);
    expect(twice.body.message).toMatch(/Customs is in both/);
    expect((await layout(owner)).departments).toHaveLength(5); // nothing half-saved
  });

  it('only the Owner configures departments', async () => {
    const owner = await newCompany();
    const sales = await join(owner, (await layout(owner)).departments[0]!.id);
    expect((await sales.get('/company/departments')).status).toBe(403);
    expect((await sales.req('PUT', '/company/departments', { departments: [{ name: 'All', functions: ['sales'] }] })).status).toBe(403);
    expect((await sales.get('/me')).body.setup.needs_setup).toBe(false); // the wizard is only for the Owner
  });

  it('two companies lay out their departments independently', async () => {
    const a = await newCompany('Company A');
    const b = await newCompany('Company B');
    await a.req('PUT', '/company/departments', { confirm: true, departments: [{ name: 'Everyone', functions: ['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'] }] });
    expect((await layout(a)).departments).toHaveLength(1);
    expect((await layout(b)).departments).toHaveLength(5);
  });
});

describe('what a person sees follows their department', () => {
  it('a merged department works every job in the functions it covers, and passes jobs between them with no other team involved', async () => {
    const owner = await newCompany();
    const base = (await layout(owner)).departments;
    const sales = base.find((d) => d.name === 'Sales and customer service')!;
    await owner.req('PUT', '/company/departments', {
      confirm: true,
      departments: [
        { id: sales.id, name: sales.name, functions: ['sales'] },
        { name: 'File team', functions: ['documentation', 'operations', 'customs'] },
        ...base.filter((d) => ['Transport', 'Accounts'].includes(d.name)).map(({ id, name, functions }) => ({ id, name, functions })),
        // the old "Operations and documentation" and "Customs clearance" departments are left out: empty, so they may go
      ],
    });
    const file = (await layout(owner)).departments.find((d) => d.name === 'File team')!;
    const s = await join(owner, sales.id);
    const f = await join(owner, file.id);
    expect((await f.get('/me')).body.departments).toEqual(['documentation', 'operations', 'customs']);
    expect((await f.get('/me')).body.user).toMatchObject({ department_name: 'File team', shipment_scope: 'all' });

    const job = (await s.post('/jobs', { customer_name: 'Argus', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' })).body.id;
    await s.post(`/jobs/${job}/stage`, { stage: 'booked', acknowledge: true });
    expect((await s.post(`/jobs/${job}/handoff`, { to: 'documentation' })).status).toBe(200);
    expect((await f.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(job);
    // The same team works Documentation, then Operations, then Customs.
    await f.post(`/jobs/${job}/stage`, { stage: 'documents', acknowledge: true });
    expect((await f.post(`/jobs/${job}/handoff`, { to: 'operations' })).status).toBe(200);
    await f.post(`/jobs/${job}/stage`, { stage: 'delivery_order', acknowledge: true });
    expect((await f.post(`/jobs/${job}/handoff`, { to: 'customs' })).status).toBe(200);
    expect((await f.get(`/jobs/${job}`)).body).toMatchObject({ current_department: 'customs', access: 'work' });
    expect((await s.get(`/jobs/${job}`)).body.access).toBe('view'); // Sales only follows it now
  });

  it('in a company that keeps Documentation and Operations apart, each sees only its own half, and the job passes between them by itself', async () => {
    const owner = await newCompany();
    // Replace the five starting departments (all empty) with six: every function on its own.
    const six = (await owner.get('/company/departments')).body.templates.find((t: { key: string }) => t.key === 'separate').departments;
    expect((await owner.req('PUT', '/company/departments', { confirm: true, departments: six })).status).toBe(200);
    const byName = Object.fromEntries((await layout(owner)).departments.map((d) => [d.name, d.id]));
    const sales = await join(owner, byName['Sales and customer service']!);
    const docs = await join(owner, byName['Documentation']!);
    const ops = await join(owner, byName['Operations']!);

    const job = (await sales.post('/jobs', { customer_name: 'Argus', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' })).body.id;
    await sales.post(`/jobs/${job}/stage`, { stage: 'booked', acknowledge: true });
    expect((await sales.post(`/jobs/${job}/handoff`, { to: 'documentation' })).status).toBe(200);
    expect((await docs.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(job);
    expect((await ops.get(`/jobs/${job}`)).status).toBe(404); // Operations has not got it yet, and does not even learn it exists
    // Operations cannot pick up Documentation's work.
    expect((await ops.post(`/jobs/${job}/stage`, { stage: 'documents', acknowledge: true })).status).toBe(404);

    await docs.post(`/jobs/${job}/stage`, { stage: 'documents', acknowledge: true });
    expect((await docs.post(`/jobs/${job}/handoff`, { to: 'operations' })).status).toBe(200);
    expect((await ops.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(job);
    expect((await ops.get(`/jobs/${job}`)).body).toMatchObject({ current_department: 'operations', stage: 'awaiting_departure', access: 'work' });
    expect((await docs.get(`/jobs/${job}`)).body.access).toBe('view'); // Documentation follows it, read-only
    expect((await docs.post(`/jobs/${job}/stage`, { stage: 'in_transit', acknowledge: true })).status).toBe(404); // it has moved on: Documentation can only follow
  });
});

describe('moving and removing departments', () => {
  it('a department with people cannot be removed; moving the person first lets it go; renames and swaps are fine', async () => {
    const owner = await newCompany();
    const base = (await layout(owner)).departments;
    const trans = base.find((d) => d.name === 'Transport')!;
    const acc = base.find((d) => d.name === 'Accounts')!;
    const person = await join(owner, trans.id);
    const merged = (name: string) => [
      ...base.filter((d) => !['Transport', 'Accounts'].includes(d.name)).map(({ id, name: n, functions }) => ({ id, name: n, functions })),
      { id: acc.id, name, functions: ['transport', 'accounts'] },
    ];
    const refused = await owner.req('PUT', '/company/departments', { departments: merged('Transport and accounts') });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/“Transport” still has 1 person/);

    const personId = (await person.get('/me')).body.user.id;
    expect((await owner.req('PATCH', `/team/users/${personId}`, { department_id: acc.id })).status).toBe(200);
    const ok = await owner.req('PUT', '/company/departments', { departments: merged('Transport and accounts') });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // The person is in a department whose functions grew: they now cover Transport too.
    expect((await person.get('/me')).body.departments).toEqual(['transport', 'accounts']);

    // Swapping two names in one save is fine.
    const now = (await layout(owner)).departments;
    const [x, y] = [now[0]!, now[1]!];
    const swap = await owner.req('PUT', '/company/departments', { departments: now.map(({ id, name, functions }) => ({ id, name: id === x.id ? y.name : id === y.id ? x.name : name, functions })) });
    expect(swap.status, JSON.stringify(swap.body)).toBe(200);
  });
});

describe('bulk add', () => {
  it('makes an invite link per row, refuses bad rows on their own, and the links work', async () => {
    const owner = await newCompany();
    const base = (await layout(owner)).departments;
    const trans = base.find((d) => d.name === 'Transport')!;
    const good = `bulk1.${uniq()}@gulf.test`;
    const res = await owner.post('/team/invites/bulk', {
      department_id: trans.id,
      people: [
        { email: good, department: 'customs clearance' },
        { email: `bulk2.${uniq()}@gulf.test` }, // blank: the department chosen for the whole list
        { email: good }, // listed twice
        { email: 'not-an-email', department: 'Accounts' },
        { email: `bulk3.${uniq()}@gulf.test`, department: 'Warehouse' }, // no such department
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.made).toBe(2);
    const [r1, r2, r3, r4, r5] = res.body.results;
    expect(r1).toMatchObject({ ok: true, department: 'Customs clearance' });
    expect(r2).toMatchObject({ ok: true, department: 'Transport' });
    expect(r3).toMatchObject({ ok: false, error: expect.stringMatching(/listed twice/) });
    expect(r4).toMatchObject({ ok: false, error: expect.stringMatching(/email address/) });
    expect(r5).toMatchObject({ ok: false, error: expect.stringMatching(/no department called “Warehouse”/) });
    const info = (await new Client(api.base).get(`/auth/invite/${r1.token}`)).body;
    expect(info).toMatchObject({ email: good, department_label: 'Customs clearance' });
    const team = (await owner.get('/team')).body;
    expect(team.invites.map((i: { email: string; department_name: string }) => [i.email, i.department_name])).toContainEqual([good, 'Customs clearance']);
    expect(team.company_departments.find((d: { name: string }) => d.name === 'Transport').invites).toBe(1);
  });

  it('refuses an empty list and more than 200 people', async () => {
    const owner = await newCompany();
    expect((await owner.post('/team/invites/bulk', { people: [] })).status).toBe(400);
    expect((await owner.post('/team/invites/bulk', { people: Array.from({ length: 201 }, (_, i) => ({ email: `x${i}@gulf.test`, department: 'Transport' })) })).status).toBe(400);
  });
});
