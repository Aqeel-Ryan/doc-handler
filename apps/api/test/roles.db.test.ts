import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client;

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Roles');
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner');
  owner = await new Client(api.base).signIn(o.email);
});
afterAll(async () => { await api.close(); await db.end(); });

const as = async (role: Parameters<typeof newUser>[2]) => new Client(api.base).signIn((await newUser(db, T, role)).email);
const lastAudit = (action: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]);

describe('server-side enforcement', () => {
  it('Finance and Viewer can read but not create, and the refusal is audited', async () => {
    for (const role of ['finance', 'viewer'] as const) {
      const c = await as(role);
      expect((await c.get('/shipments')).status).toBe(200);
      expect((await c.get('/home')).status).toBe(200);
      const r = await c.post('/shipments', { reference: `NO-${role}-${Date.now()}` });
      expect(r.status).toBe(403);
      const a = await lastAudit('permission.denied');
      expect(a.entity_id).toBe('shipment.create');
      expect(a.data).toMatchObject({ method: 'POST', path: '/shipments' });
    }
  });

  it('Sales manager cannot close a problem; Operations passes the guard', async () => {
    const sm = await as('sales_manager');
    expect((await sm.post('/findings/00000000-0000-4000-8000-0000000000aa/state', { state: 'waived' })).status).toBe(403);
    const doc = await as('operations');
    expect((await doc.post('/findings/00000000-0000-4000-8000-0000000000aa/state', { state: 'waived' })).status).toBe(404);
  });

  it('Manager may view settings but not change rule tolerances (templates only); Owner may', async () => {
    const m = await as('manager');
    expect((await m.get('/settings/tolerances')).status).toBe(200);
    expect((await m.post('/settings/tolerances/R6.gross_weight', { type: 'relative', value: 0.02 })).status).toBe(403);
    expect((await lastAudit('permission.denied')).data.resource).toEqual({ part: 'rules' });
    expect((await owner.post('/settings/tolerances/R6.gross_weight', { type: 'relative', value: 0.02 })).status).toBe(200);
  });

  it('purge and team are Owner only', async () => {
    for (const role of ['manager', 'operations', 'sales_manager', 'finance', 'viewer'] as const) {
      const c = await as(role);
      expect((await c.get('/purge')).status).toBe(403);
      expect((await c.get('/team')).status).toBe(403);
    }
    expect((await owner.get('/purge')).status).toBe(200);
    expect((await owner.get('/team')).status).toBe(200);
  });

  it('/me lists exactly the permissions the UI may offer', async () => {
    const v = await as('viewer');
    expect((await v.get('/me')).body.permissions.sort()).toEqual(['amounts.view', 'audit.view', 'job.view', 'margin.view', 'shipment.delete', 'shipment.view']); // any person may delete a shipment they can see, with a reason
  });
});

describe('role-aware Today', () => {
  it('Finance and Viewer see the same Today data as the Owner (the screen offers them "Open" only)', async () => {
    const own = (await owner.get('/home')).body;
    for (const role of ['finance', 'viewer'] as const) {
      const c = await as(role);
      expect((await c.get('/home')).body.counts).toEqual(own.counts);
    }
  });

  it('the guided first shipment can be skipped and reopened', async () => {
    const c = await as('operations');
    expect((await c.get('/me')).body.user.onboarding_done_at).toBeNull();
    await c.post('/auth/onboarding', { done: true });
    expect((await c.get('/me')).body.user.onboarding_done_at).not.toBeNull();
    await c.post('/auth/onboarding', { done: false });
    expect((await c.get('/me')).body.user.onboarding_done_at).toBeNull();
  });
});

describe('Team and roles', () => {
  it('invites list every role and produce a one-time link; the invite is audited', async () => {
    const team = (await owner.get('/team')).body;
    expect(team.roles.map((r: { role: string }) => r.role)).toEqual(['owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'customs_declarant', 'finance', 'viewer', 'staff']);
    const r = await owner.post('/team/invites', { email: `Invitee.${Date.now()}@Test.local`, role: 'finance' });
    expect(r.status).toBe(201);
    expect(r.body.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await lastAudit('user.invited')).data.role).toBe('finance');
  });

  it('role and scope changes are audited; deactivation ends the person\'s sessions', async () => {
    const u = await newUser(db, T, 'operations');
    const c = await new Client(api.base).signIn(u.email);
    expect((await owner.req('PATCH', `/team/users/${u.id}`, { role: 'sales_manager', shipment_scope: 'assigned' })).status).toBe(200);
    expect((await lastAudit('user.role_changed')).data).toEqual({ from: 'operations', to: 'sales_manager' });
    expect((await lastAudit('user.scope_changed')).data).toEqual({ from: 'all', to: 'assigned' });
    expect((await owner.req('PATCH', `/team/users/${u.id}`, { status: 'deactivated' })).status).toBe(200);
    expect((await c.get('/me')).status).toBe(401);
    expect((await lastAudit('user.deactivated')).entity_id).toBe(u.id);
  });

  it('the last Owner can never be demoted or deactivated', async () => {
    const T2 = await newTenant(db, 'Solo');
    const solo = await newUser(db, T2, 'owner');
    const c = await new Client(api.base).signIn(solo.email);
    expect((await c.req('PATCH', `/team/users/${solo.id}`, { role: 'manager' })).status).toBe(409);
    expect((await c.req('PATCH', `/team/users/${solo.id}`, { status: 'deactivated' })).status).toBe(409);
    const second = await newUser(db, T2, 'owner');
    expect((await c.req('PATCH', `/team/users/${second.id}`, { role: 'viewer' })).status).toBe(200); // another Owner remains
  });

  it('service logins: created with a token shown once, rotated, revoked; actor shows as service:<name>', async () => {
    const created = await owner.post('/team/service-accounts', { name: `upload-bot-${Date.now() % 100000}`, permissions: ['shipment.view', 'shipment.create'] });
    expect(created.status).toBe(201);
    const call = (tok: string, ref: string) => fetch(`${api.base}/shipments`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ reference: ref }) });
    const r1 = await call(created.body.token, `SVC-${Date.now()}`);
    expect(r1.status).toBe(201);
    const id = ((await r1.json()) as { id: string }).id;
    const actor = await withTenant(db, T, async (tx) => (await tx.query(`SELECT actor FROM audit_entry WHERE entity_id = $1 AND action = 'shipment.created'`, [id])).rows[0].actor);
    expect(actor).toBe(`service:${created.body.name}`);
    const rotated = await owner.post(`/team/service-accounts/${created.body.id}/rotate`);
    expect((await call(created.body.token, `SVC-OLD-${Date.now()}`)).status).toBe(401);
    expect((await call(rotated.body.token, `SVC-NEW-${Date.now()}`)).status).toBe(201);
    await owner.post(`/team/service-accounts/${created.body.id}/revoke`);
    expect((await call(rotated.body.token, `SVC-REV-${Date.now()}`)).status).toBe(401);
  });

  it('a service login cannot be given team or purge permissions', async () => {
    expect((await owner.post('/team/service-accounts', { name: 'bad-bot', permissions: ['team.manage'] })).status).toBe(400);
  });
});
