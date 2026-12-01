import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Every task has an owner: explicit assignee, else the shipment's operations owner, else a job assignee / first participant, else the company Owner. */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, sales: Client;
let ownerUser: { id: string }, ops1: { id: string; email: string }, ops2: { id: string; email: string };
let shipmentId: string, findingId: string, reviewId: string;
const ref = `OWN-${Date.now()}`;
const tasks = async () => (await owner.get('/tasks')).body.tasks as Array<{ id: string; owner: { user_id: string; name: string; explicit: boolean } }>;
const mine = async () => (await tasks()).find((t) => t.id === `finding:${findingId}`)!;

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Owners');
  api = await startApi(testDeps(db));
  ownerUser = await newUser(db, T, 'owner');
  ops1 = await newUser(db, T, 'operations');
  ops2 = await newUser(db, T, 'operations');
  owner = await new Client(api.base).signIn((await withTenant(db, T, async (tx) => (await tx.query(`SELECT email FROM app_user WHERE id = $1`, [ownerUser.id])).rows[0])).email);
  sales = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  shipmentId = (await owner.post('/shipments', { reference: ref })).body.id;
  await withTenant(db, T, async (tx) => {
    findingId = (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', 'Package count differs', 'Packing list says 480, invoice says 460', 'shipper', '[]') RETURNING id`, [shipmentId, ref])).rows[0].id;
    const docId = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, status) VALUES (app_current_tenant(), $1, 'packing_list', 'review') RETURNING id`, [shipmentId])).rows[0].id;
    reviewId = (await tx.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', '{"message":"check"}') RETURNING id`, [docId])).rows[0].id;
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('task owners', () => {
  it('no task shows without an owner, with no one assigned by hand', async () => {
    const all = await tasks();
    expect(all.length).toBeGreaterThanOrEqual(2);
    for (const t of all) { expect(t.owner.user_id).toMatch(/^[0-9a-f-]{36}$/); expect(t.owner.name.length).toBeGreaterThan(0); }
    expect((await mine()).owner.explicit).toBe(false);
  });

  it('defaults to the shipment\'s operations owner once one is set, and to the creator before that', async () => {
    expect((await mine()).owner.user_id).toBe(ownerUser.id); // first participant: the Owner created it
    expect((await owner.post(`/shipments/${shipmentId}/ops-owner`, { user_id: ops1.id })).status).toBe(200);
    expect(await mine()).toMatchObject({ owner: { user_id: ops1.id, explicit: false } });
    expect((await tasks()).find((t) => t.id === `review:${reviewId}`)!.owner.user_id).toBe(ops1.id);
  });

  it('can be reassigned, and then shows as chosen', async () => {
    const r = await owner.post(`/tasks/finding:${findingId}/assign`, { user_id: ops2.id });
    expect(r.status).toBe(200);
    expect(await mine()).toMatchObject({ owner: { user_id: ops2.id, explicit: true } });
  });

  it('a deactivated owner\'s task falls back to the next default', async () => {
    expect((await owner.post(`/team/${ops2.id}`.replace('/team/', '/team/users/'), { status: 'deactivated' })).status).toBeLessThan(500);
    await withTenant(db, T, (tx) => tx.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [ops2.id]));
    expect(await mine()).toMatchObject({ owner: { user_id: ops1.id, explicit: false } });
  });

  it('only people who manage assignments may reassign, and only to an active person', async () => {
    expect((await sales.post(`/tasks/finding:${findingId}/assign`, { user_id: ops1.id })).status).toBeGreaterThanOrEqual(400);
    expect((await owner.post(`/tasks/finding:${findingId}/assign`, { user_id: ops2.id })).status).toBe(400); // deactivated
    expect((await owner.post('/tasks/finding:00000000-0000-4000-8000-0000000000aa/assign', { user_id: ops1.id })).status).toBe(404);
    expect((await owner.post('/tasks/nonsense/assign', { user_id: ops1.id })).status).toBe(404);
  });
});
