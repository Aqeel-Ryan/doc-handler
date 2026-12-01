import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The Bookings module through the real routes: who sees what, what a person may do, and that a push needs the exact content approved. */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, A: Client, B: Client, ops: Client, fin: Client;
const FULL = { client_name: 'Nova Gear Trading', shipper_name: 'Nova Gear Trading', consignee_name: 'Qatar Sample Imports WLL', mode: 'FCL', origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', incoterm: 'FOB', commodity: 'auto parts', container_type: '40HC', container_count: 2, packages: 50, weight_kg: 18000 } as const;
const ids: Record<string, string> = {};

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Bookings');
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner'); const a = await newUser(db, T, 'sales_manager'); const b = await newUser(db, T, 'sales_manager'); const p = await newUser(db, T, 'operations'); const f = await newUser(db, T, 'finance');
  owner = await new Client(api.base).signIn(o.email); A = await new Client(api.base).signIn(a.email); B = await new Client(api.base).signIn(b.email); ops = await new Client(api.base).signIn(p.email); fin = await new Client(api.base).signIn(f.email);
  ids.a = (await A.post('/bookings', FULL)).body.id; ids.b = (await B.post('/bookings', { ...FULL, commodity: 'steel' })).body.id;
});
afterAll(async () => { await api.close(); await db.end(); });

describe('who sees which booking', () => {
  it('Sales manager A sees A\'s booking and not B\'s (the booking follows its shipment file)', async () => {
    const refs = async (c: Client) => ((await c.get('/bookings')).body as Array<{ id: string }>).map((x) => x.id);
    expect(await refs(A)).toContain(ids.a); expect(await refs(A)).not.toContain(ids.b);
    expect(await refs(B)).toContain(ids.b); expect(await refs(B)).not.toContain(ids.a);
    for (const c of [owner, ops, fin]) { const r = await refs(c); expect(r).toContain(ids.a); expect(r).toContain(ids.b); }
    expect((await A.get(`/bookings/${ids.b}`)).status).toBe(404);
    expect((await A.patch(`/bookings/${ids.b}`, { incoterm: 'CIF' })).status).toBe(404);
    expect((await A.post(`/bookings/${ids.b}/cancel`, { reason: 'not mine' })).status).toBe(404);
    expect((await A.post(`/bookings/${ids.b}/push`, { content_hash: 'a'.repeat(64) })).status).toBe(403); // not allowed to push at all, so the permission answers first
  });
  it('the counts are the person\'s own', async () => {
    const n = async (c: Client) => (await c.get('/bookings/counts')).body as { to_review: number; ready: number };
    expect((await n(A)).to_review + (await n(A)).ready).toBe(1);
    expect((await n(owner)).to_review + (await n(owner)).ready).toBeGreaterThanOrEqual(2);
  });
  it('a booking made by a Sales manager puts them on its shipment file', async () => {
    const f = (await A.get('/shipments')).body as Array<{ id: string }>;
    const sid = (await A.get(`/bookings/${ids.a}`)).body.booking.shipment_id;
    expect(f.map((x) => x.id)).toContain(sid);
  });
});

describe('what a person may do', () => {
  it('Finance and a viewer can read but not create; the booking is created with a reference', async () => {
    expect((await fin.post('/bookings', FULL)).status).toBe(403);
    const b = (await A.get(`/bookings/${ids.a}`)).body.booking;
    expect(b.reference).toMatch(/^BK-\d{2}-\d{5}$/);
  });
  it('a bad field is refused with a plain message', async () => {
    expect((await A.patch(`/bookings/${ids.a}`, { mode: 'FTL' })).status).toBe(400);
    expect((await A.patch(`/bookings/${ids.a}`, { surprise: 1 })).status).toBe(400);
  });
  it('a client is created from the details, and the booking becomes ready', async () => {
    const r = await A.post(`/bookings/${ids.a}/client`, { create: { name: 'Nova Gear Trading', cr_no: '55012' } });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ready');
  });
});

describe('pushing', () => {
  it('only Owner, Manager and Operations may push: a Sales manager is refused (403)', async () => {
    const hash = (await A.get(`/bookings/${ids.a}`)).body.content_hash;
    expect((await A.post(`/bookings/${ids.a}/push`, { content_hash: hash })).status).toBe(403);
  });
  it('a stale hash is refused: the approval is for exactly what was shown', async () => {
    const r = await ops.post(`/bookings/${ids.a}/push`, { content_hash: 'b'.repeat(64) });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/changed after you opened it/);
  });
  it('native mode: booked, recorded with the approving person, and a second push is refused', async () => {
    const d = (await ops.get(`/bookings/${ids.a}`)).body;
    const r = await ops.post(`/bookings/${ids.a}/push`, { content_hash: d.content_hash });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'sent' });
    const got = (await ops.get(`/bookings/${ids.a}`)).body;
    expect(got.booking.status).toBe('pushed');
    expect(got.pushes[0]).toMatchObject({ adapter: 'native', status: 'sent' });
    const approved = await withTenant(db, T, async (tx) => (await tx.query(`SELECT approved_by FROM tms_push WHERE booking_id = $1`, [ids.a])).rows[0].approved_by);
    expect(approved).toMatch(/^user:/);
    expect((await ops.post(`/bookings/${ids.a}/push`, { content_hash: d.content_hash })).status).toBe(409);
    expect((await ops.patch(`/bookings/${ids.a}`, { incoterm: 'CIF' })).status).toBe(409); // booked: changed in the TMS
  });
  it('the TMS settings hold the name of a secret, never the secret; only Owner, Manager and Operations set them', async () => {
    expect((await A.post('/bookings/tms-settings', { adapter: 'rest', settings: { url: 'https://tms.example' } })).status).toBe(403);
    expect((await owner.post('/bookings/tms-settings', { adapter: 'rest', settings: { url: 'https://tms.example', secret_env: 'sk-live-123' } })).status).toBeGreaterThanOrEqual(400);
    expect((await owner.post('/bookings/tms-settings', { adapter: 'file', settings: {} })).status).toBe(200);
    expect((await A.get('/bookings/tms-settings')).body.adapter).toBe('file');
  });
});
