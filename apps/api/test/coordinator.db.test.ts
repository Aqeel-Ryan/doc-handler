import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Sales coordinator C works for Sales manager A, not B: C sees A's shipments and never B's. Margins are hidden from C and from Operations. */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, A: Client, B: Client, C: Client;
let uA: { id: string; email: string }, uC: { id: string; email: string }, uOps: { id: string; email: string };
const refs = { a: `COORD-A-${Date.now()}`, b: `COORD-B-${Date.now()}` };
const listRefs = async (c: Client) => ((await c.get('/shipments')).body as Array<{ reference: string }>).map((r) => r.reference);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Coordinator');
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner');
  uA = await newUser(db, T, 'sales_manager');
  const uB = await newUser(db, T, 'sales_manager');
  uC = await newUser(db, T, 'sales_coordinator');
  uOps = await newUser(db, T, 'operations');
  owner = await new Client(api.base).signIn(o.email);
  A = await new Client(api.base).signIn(uA.email);
  B = await new Client(api.base).signIn(uB.email);
  C = await new Client(api.base).signIn(uC.email);
  expect((await A.post('/shipments', { reference: refs.a })).status).toBeLessThan(300);
  expect((await B.post('/shipments', { reference: refs.b })).status).toBeLessThan(300);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('Sales coordinator', () => {
  it('sees nothing until assigned', async () => {
    const r = await listRefs(C);
    expect(r).not.toContain(refs.a);
    expect(r).not.toContain(refs.b);
  });

  it('only an Owner can assign, only Sales managers can be assigned', async () => {
    expect((await C.post(`/team/coordinators/${uC.id}`, { sales_manager_ids: [uA.id] })).status).toBe(403);
    expect((await owner.post(`/team/coordinators/${uC.id}`, { sales_manager_ids: [uOps.id] })).status).toBeGreaterThanOrEqual(400);
    expect((await owner.post(`/team/coordinators/${uA.id}`, { sales_manager_ids: [uA.id] })).status).toBeGreaterThanOrEqual(400);
    expect((await owner.post(`/team/coordinators/${uC.id}`, { sales_manager_ids: [uA.id] })).status).toBe(200);
  });

  it('then sees A\'s shipments and never B\'s', async () => {
    const r = await listRefs(C);
    expect(r).toContain(refs.a);
    expect(r).not.toContain(refs.b);
  });

  it('loses sight when the assignment is removed', async () => {
    expect((await owner.post(`/team/coordinators/${uC.id}`, { sales_manager_ids: [] })).status).toBe(200);
    expect(await listRefs(C)).not.toContain(refs.a);
    expect((await owner.post(`/team/coordinators/${uC.id}`, { sales_manager_ids: [uA.id] })).status).toBe(200);
  });

  it('margins: hidden from a coordinator until the company allows it; always hidden from Operations', async () => {
    expect((await owner.get('/team/coordinators')).body.coordinator_sees_margins).toBe(false);
    expect((await owner.post('/team/coordinators/margins', { allowed: true })).status).toBe(200);
    expect((await owner.get('/team/coordinators')).body.coordinator_sees_margins).toBe(true);
    const me = (await C.get('/me')).body;
    expect(me.permissions).toContain('margin.view');
    expect((await owner.post('/team/coordinators/margins', { allowed: false })).status).toBe(200);
    const ops = await new Client(api.base).signIn((await newUser(db, T, 'operations')).email);
    expect((await ops.get('/me')).body.permissions).not.toContain('margin.view');
  });
});
