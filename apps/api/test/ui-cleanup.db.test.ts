import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** UI clean-up round: the job is found by any of its references; a file opens in its job only for someone who may see the job; the assistant's name is a company setting. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, sales: Client, customs: Client;
const run = randomUUID().slice(0, 6).toUpperCase();
const ids: Record<string, string> = {};
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const found = async (c: Client, q: string) => ((await c.get(`/jobs?q=${encodeURIComponent(q)}`)).body as Array<{ id: string }>).map((j) => j.id);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'UiCleanup'); api = await startApi(testDeps(db));
  owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  sales = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'sales' })).email);
  customs = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'customs' })).email);
  ids.ship = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, booking_no, bl_no) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [`SHP-${run}`, `CARRBK${run}`, `BL${run}9`])).rows[0].id as string);
  ids.job = (await owner.post('/jobs', { customer_name: 'Argus Trading', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles' })).body.id;
  await sql(async (t) => {
    await t.query(`UPDATE job SET shipment_id = $2 WHERE id = $1`, [ids.job, ids.ship]);
    const leg = (await t.query(`INSERT INTO shipment_leg (tenant_id, shipment_id, sequence) VALUES (app_current_tenant(), $1, 1) RETURNING id`, [ids.ship])).rows[0].id;
    await t.query(`INSERT INTO leg_container (tenant_id, shipment_id, leg_id, container_no) VALUES (app_current_tenant(), $1, $2, $3)`, [ids.ship, leg, `MSKU${run.slice(0, 4)}123`]);
    await t.query(`INSERT INTO booking (tenant_id, reference, created_by, job_id) VALUES (app_current_tenant(), $1, 'system:test', $2)`, [`BK-${run}`, ids.job]);
  });
  // a plain upload: a file with no job
  ids.loose = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`LOOSE-${run}`])).rows[0].id as string);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('one search box finds a job by any reference', () => {
  it('by the job number, the customer, the file reference, the booking, the carrier booking number, the B/L number and a container number', async () => {
    const ref = ((await owner.get(`/jobs/${ids.job}`)).body as { reference: string }).reference;
    for (const q of [ref, 'argus', `SHP-${run}`, `BK-${run}`, `CARRBK${run}`, `BL${run}9`, `MSKU${run.slice(0, 4)}123`]) expect(await found(owner, q), q).toContain(ids.job);
    expect(await found(owner, 'no-such-reference-xyz')).toEqual([]);
  });
});

describe('the job and its other references', () => {
  it('the references of a job: file, booking, B/L, containers (only for someone who may see the job)', async () => {
    const r = (await owner.get(`/jobs/${ids.job}/references`)).body;
    expect(r.shipment.reference).toBe(`SHP-${run}`);
    expect(r.bookings.map((b: { reference: string }) => b.reference)).toEqual([`BK-${run}`]);
    expect(r).toMatchObject({ bookingNo: `CARRBK${run}`, blNo: `BL${run}9` });
    expect(r.containers).toEqual([`MSKU${run.slice(0, 4)}123`]);
    expect((await customs.get(`/jobs/${ids.job}/references`)).status).toBe(404);   // the job is in Sales: another department gets "not found"
  });
  it('a file opens in its job for someone who may see the job, and stays a file for everyone else; a plain upload has no job', async () => {
    expect((await owner.get(`/shipments/${ids.ship}/job`)).body).toMatchObject({ id: ids.job });
    expect((await sales.get(`/shipments/${ids.ship}/job`)).body).toMatchObject({ id: ids.job });
    expect((await customs.get(`/shipments/${ids.ship}/job`)).body).toBeFalsy();   // not theirs: the screen then shows the file as before, under the same checks
    expect((await owner.get(`/shipments/${ids.loose}/job`)).body).toBeFalsy();
  });
  it('the search never shows a job the person may not see', async () => {
    expect(await found(customs, 'argus')).toEqual([]);
  });
});

describe('the assistant\'s name is a company setting', () => {
  it('"MARSA Assistant" until the company sets its own; only people who manage the team can change it; it is audit-logged', async () => {
    expect((await sales.get('/assistant/settings')).body).toEqual({ name: 'MARSA Assistant', is_default: true });
    expect((await sales.post('/assistant/settings', { name: 'Sailor' })).status).toBe(403);
    expect((await owner.post('/assistant/settings', { name: 'Sailor' })).status).toBe(200);
    expect((await sales.get('/assistant/settings')).body).toEqual({ name: 'Sailor', is_default: false });
    const log = await sql((t) => t.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'settings.assistant_name_changed'`));
    expect(log.rows[0].n).toBe(1);
    expect((await owner.post('/assistant/settings', { name: '' })).status).toBe(200);
    expect((await sales.get('/assistant/settings')).body).toMatchObject({ name: 'MARSA Assistant', is_default: true });
    expect((await owner.post('/assistant/settings', { name: 'x'.repeat(41) })).status).toBe(400);
  });
});

describe('documents not linked to a job are a task, with two ways to settle it', () => {
  const unlinked = async (c: Client) => ((await c.get('/tasks')).body as { tasks: Array<{ id: string; segment?: string; title: string }> }).tasks.filter((t) => t.id.startsWith('unlinked:'));
  it('shown in Needs review for someone who works files, not for a viewer; a file with no documents is not a task', async () => {
    expect(await unlinked(owner)).toEqual([]);   // no document yet
    await sql((t) => t.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, 'packing_list', 'user', 'review')`, [ids.loose]));
    const rows = await unlinked(owner);
    expect(rows.map((r) => r.id)).toEqual([`unlinked:${ids.loose}`]);
    expect(rows[0]).toMatchObject({ segment: 'review', title: 'Documents not linked to a job' });
    const viewer = await new Client(api.base).signIn((await newUser(db, T, 'viewer')).email);
    expect(await unlinked(viewer)).toEqual([]);
  });
  it('Link to a job: only to a job the person may work, that has no file yet; recorded on the job; the task goes', async () => {
    const free = (await owner.post('/jobs', { customer_name: 'Free Trading', customer_email: 'x@free.example', direction: 'import', mode: 'LCL', origin_country: 'IN', destination_country: 'QA', commodity: 'Rice' })).body.id as string;
    expect((await owner.post(`/shipments/${ids.loose}/link-job`, { job_id: ids.job })).status).toBeGreaterThanOrEqual(400);   // that job already has a file
    expect((await customs.post(`/shipments/${ids.loose}/link-job`, { job_id: free })).status).toBeGreaterThanOrEqual(400);     // a Customs person cannot work a Sales job
    expect((await owner.post(`/shipments/${ids.loose}/link-job`, { job_id: free })).status).toBe(200);
    expect((await owner.get(`/shipments/${ids.loose}/job`)).body).toMatchObject({ id: free });
    expect(await unlinked(owner)).toEqual([]);
    const ev = await sql((t) => t.query(`SELECT count(*)::int AS n FROM job_event WHERE job_id = $1 AND kind = 'file_linked'`, [free]));
    expect(ev.rows[0].n).toBe(1);
    expect((await owner.post(`/shipments/${ids.loose}/link-job`, { job_id: free })).status).toBeGreaterThanOrEqual(400);       // no longer a plain upload
  });
  it('Create a job: a job is made for the file, linked, and audit-logged', async () => {
    const other = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'KR', 'QA') RETURNING id`, [`LOOSE2-${run}`])).rows[0].id as string);
    const r = await owner.post(`/shipments/${other}/create-job`, {});
    expect(r.status).toBe(200);
    expect((await owner.get(`/shipments/${other}/job`)).body).toMatchObject({ id: r.body.id });
    const a = await sql((t) => t.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'job.created_for_file'`));
    expect(a.rows[0].n).toBe(1);
  });
});
