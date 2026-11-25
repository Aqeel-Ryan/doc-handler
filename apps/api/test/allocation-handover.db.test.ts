import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Allocating an enquiry to a Sales manager, and handing a job to one named person of the next department. Permissions, tasks, audit, history, and the fallback when the person is deactivated. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, manager: Client, smB: Client, coord: Client, ops: Client, salesStaff: Client, docStaff: Client, acctStaff: Client;
const ids: Record<string, string> = {};
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const enquiry = { customer_name: 'Argus Middle East', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles', container_count: 2, container_type: '40HC' };
const mkJob = async () => (await owner.post('/jobs', enquiry)).body.id as string;
const tasksOf = (userId: string) => sql(async (t) => (await t.query(`SELECT title, status, link FROM user_task WHERE user_id = $1 ORDER BY created_at`, [userId])).rows as Array<{ title: string; status: string; link: string }>);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'AllocHand'); api = await startApi(testDeps(db));
  const mk = async (role: Parameters<typeof newUser>[2], department?: Parameters<typeof newUser>[3] extends infer O ? (O extends { department?: infer D } ? D : never) : never) => {
    const u = await newUser(db, T, role, { department }); return { id: u.id, c: await new Client(api.base).signIn(u.email) };
  };
  const o = await mk('owner'); owner = o.c; ids.owner = o.id;
  const m = await mk('manager'); manager = m.c;
  const a = await mk('sales_manager', 'sales'); ids.smA = a.id;
  const b = await mk('sales_manager', 'sales'); smB = b.c; ids.smB = b.id;
  const c = await mk('sales_coordinator', 'sales'); coord = c.c;
  const op = await mk('operations'); ops = op.c; ids.ops = op.id;
  const s = await mk('staff', 'sales'); salesStaff = s.c;
  const d1 = await mk('staff', 'documentation'); docStaff = d1.c; ids.doc = d1.id;
  const d2 = await mk('staff', 'documentation'); ids.doc2 = d2.id;
  const ac = await mk('staff', 'accounts'); acctStaff = ac.c; ids.acct = ac.id;
});
afterAll(async () => { await api.close(); await db.end(); });

describe('1. allocating an enquiry to a Sales manager', () => {
  it('the Owner, a Manager and a Sales manager can allocate; the choice is on the job, in the audit log and in its history; a task is made for the person', async () => {
    const job = await mkJob();
    const r = await owner.post(`/jobs/${job}/allocate`, { user_id: ids.smA });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ user_id: ids.smA });
    const detail = (await owner.get(`/jobs/${job}`)).body;
    expect(detail.allocation).toMatchObject({ user_id: ids.smA, name: 'sales_manager user' });
    expect((await tasksOf(ids.smA!)).some((t) => t.status === 'open' && /Oversee enquiry/.test(t.title) && t.link === `/jobs/${job}`)).toBe(true);
    const audit = await sql(async (t) => (await t.query(`SELECT data FROM audit_entry WHERE action = 'job.allocated' AND entity_id = $1`, [job])).rows);
    expect(audit).toHaveLength(1);
    expect(audit[0].data).toMatchObject({ to: ids.smA, from: null });
    expect((detail.events as Array<{ kind: string; summary: string }>).some((e) => e.kind === 'job.allocated' && /Allocated to sales_manager user/.test(e.summary))).toBe(true);
    // the other two roles that may allocate
    expect((await manager.post(`/jobs/${job}/allocate`, { user_id: ids.smB })).status).toBe(200);
    expect((await smB.post(`/jobs/${job}/allocate`, { user_id: ids.smA })).status).toBe(200);
  });
  it('nobody else can: Operations, a Sales coordinator and a department member are refused, and cannot read the list of Sales managers', async () => {
    const job = await mkJob();
    for (const who of [ops, coord, salesStaff, docStaff, acctStaff]) {
      expect((await who.post(`/jobs/${job}/allocate`, { user_id: ids.smA })).status).toBe(403);
      expect((await who.get('/sales/managers')).status).toBe(403);
    }
    expect((await owner.get(`/jobs/${job}`)).body.allocation).toBeNull();
  });
  it('only a Sales manager (the role) can be chosen, and only an active one', async () => {
    const job = await mkJob();
    expect((await owner.post(`/jobs/${job}/allocate`, { user_id: ids.ops })).status).toBe(400);
    expect((await owner.post(`/jobs/${job}/allocate`, { user_id: ids.owner })).status).toBe(400);
    const gone = (await newUser(db, T, 'sales_manager', { department: 'sales' })).id;
    await sql((t) => t.query(`UPDATE app_user SET status = 'deactivated', deactivated_reason = 'left' WHERE id = $1`, [gone]));
    expect((await owner.post(`/jobs/${job}/allocate`, { user_id: gone })).status).toBe(400);
    const list = (await owner.get('/sales/managers')).body as Array<{ id: string }>;
    expect(list.map((x) => x.id)).toEqual(expect.arrayContaining([ids.smA, ids.smB]));
    expect(list.map((x) => x.id)).not.toContain(gone);
  });
  it('reassigning closes the earlier person\'s task and opens one for the new person; allocating to the same person again changes nothing', async () => {
    const job = await mkJob();
    await owner.post(`/jobs/${job}/allocate`, { user_id: ids.smA });
    await owner.post(`/jobs/${job}/allocate`, { user_id: ids.smA });
    expect((await tasksOf(ids.smA!)).filter((t) => t.link === `/jobs/${job}` && t.status === 'open')).toHaveLength(1);
    await owner.post(`/jobs/${job}/allocate`, { user_id: ids.smB });
    expect((await tasksOf(ids.smA!)).filter((t) => t.link === `/jobs/${job}` && t.status === 'open')).toHaveLength(0);
    expect((await tasksOf(ids.smB!)).filter((t) => t.link === `/jobs/${job}` && t.status === 'open')).toHaveLength(1);
    expect((await owner.post(`/jobs/${job}/allocate`, { user_id: null })).status).toBe(200);
    expect((await owner.get(`/jobs/${job}`)).body.allocation).toBeNull();
    const audit = await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'job.allocated' AND entity_id = $1`, [job])).rows[0].n);
    expect(audit).toBe(3);
  });
  it('others can see who it is allocated to, on the job and in the Quotes list (with "allocated to" for the Mine and Unallocated filters)', async () => {
    const job = await mkJob();
    await owner.post(`/jobs/${job}/allocate`, { user_id: ids.smA });
    expect((await salesStaff.get(`/jobs/${job}`)).body.allocation).toMatchObject({ name: 'sales_manager user' });
    const row = ((await salesStaff.get('/sales/quotes-board')).body.rows as Array<{ id: string; allocated_to: string | null; allocated_to_id: string | null }>).find((r) => r.id === job)!;
    expect(row).toMatchObject({ allocated_to: 'sales_manager user', allocated_to_id: ids.smA });
  });
});

describe('7. handing a job to a department, optionally to one named person', () => {
  const atLastStage = async () => { const job = await mkJob(); await sql((t) => t.query(`UPDATE job SET stage = 'booked' WHERE id = $1`, [job])); return job; };
  it('the picker lists the active people of the department with name, role and open items (people of other departments and Owners are not listed)', async () => {
    const list = (await salesStaff.get('/departments/documentation/people')).body as Array<{ id: string; name: string; role: string; role_label: string; open_items: number }>;
    expect(list.map((p) => p.id).sort()).toEqual([ids.doc, ids.doc2].sort());
    expect(list.find((p) => p.id === ids.doc)).toMatchObject({ role: 'staff', open_items: expect.any(Number) });
    expect(list.map((p) => p.id)).not.toContain(ids.acct);
    expect(list.map((p) => p.id)).not.toContain(ids.owner);
  });
  it('the default is the department queue, as before', async () => {
    const job = await atLastStage();
    const r = await owner.post(`/jobs/${job}/handoff`, { to: 'documentation' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = (await owner.get(`/jobs/${job}`)).body;
    expect(d).toMatchObject({ current_department: 'documentation', assignee_user_id: null, handed_person: null });
  });
  it('a named person gets the job as assignee and a task; the audit log and the job say "Handed to <person>"; it is in their Tasks', async () => {
    const job = await atLastStage();
    const r = await owner.post(`/jobs/${job}/handoff`, { to: 'documentation', to_user_id: ids.doc });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = (await owner.get(`/jobs/${job}`)).body;
    expect(d.handed_person).toMatchObject({ user_id: ids.doc, name: 'staff user', department: 'documentation' });
    expect(d.assignee_user_id).toBe(ids.doc);
    expect((d.events as Array<{ summary: string }>).some((e) => /Handed to staff user/.test(e.summary))).toBe(true);
    expect((await tasksOf(ids.doc!)).some((t) => t.status === 'open' && /was handed to you/.test(t.title) && t.link === `/jobs/${job}`)).toBe(true);
    const audit = await sql(async (t) => (await t.query(`SELECT data FROM audit_entry WHERE action = 'job.handed_to_person' AND entity_id = $1`, [job])).rows);
    expect(audit[0].data).toMatchObject({ to: ids.doc, department: 'documentation' });
    const mine = (await docStaff.get('/tasks')).body.tasks as Array<{ href: string; owner: { user_id: string } }>;
    expect(mine.find((t) => t.href === `/jobs/${job}`)?.owner.user_id).toBe(ids.doc);
  });
  it('the person must be able to see the item: someone from another department is refused and the job does not move', async () => {
    const job = await atLastStage();
    const r = await owner.post(`/jobs/${job}/handoff`, { to: 'documentation', to_user_id: ids.acct });
    expect(r.status).toBe(400);
    expect((await owner.get(`/jobs/${job}`)).body).toMatchObject({ current_department: 'sales', handed_person: null });
  });
  it('if the chosen person is deactivated later, the job falls back to the department queue and the department sees a note; their task is closed', async () => {
    const job = await atLastStage();
    await owner.post(`/jobs/${job}/handoff`, { to: 'documentation', to_user_id: ids.doc2 });
    expect((await owner.get(`/jobs/${job}`)).body.handed_person).toMatchObject({ user_id: ids.doc2 });
    const off = await owner.patch(`/team/users/${ids.doc2}`, { status: 'deactivated' });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    const d = (await docStaff.get(`/jobs/${job}`)).body;
    expect(d).toMatchObject({ current_department: 'documentation', handed_person: null, assignee_user_id: null });
    expect((d.events as Array<{ summary: string; actor: string }>).some((e) => /is no longer active: the job is back in the department's list/.test(e.summary))).toBe(true);
    expect((await tasksOf(ids.doc2!)).filter((t) => t.link === `/jobs/${job}` && t.status === 'open')).toHaveLength(0);
    const audit = await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'job.handover_fell_back' AND entity_id = $1`, [job])).rows[0].n);
    expect(audit).toBe(1);
  });
  it('a deactivation that did not go through the team route (a direct change) is still caught the next time the job is read', async () => {
    const job = await atLastStage();
    await owner.post(`/jobs/${job}/handoff`, { to: 'documentation', to_user_id: ids.doc });
    await sql((t) => t.query(`UPDATE app_user SET status = 'deactivated', deactivated_reason = 'left' WHERE id = $1`, [ids.doc]));
    expect((await owner.get(`/jobs/${job}`)).body).toMatchObject({ handed_person: null, assignee_user_id: null });
    await sql((t) => t.query(`UPDATE app_user SET status = 'active', deactivated_reason = NULL WHERE id = $1`, [ids.doc]));
  });
});
