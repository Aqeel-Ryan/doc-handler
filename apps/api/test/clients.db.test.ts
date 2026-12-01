import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The client master through the real routes: the import wizard (three calls, same file), the merge screen's calls, who may do them. */
let db: Db;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, sales: Client, fin: Client, staff: Client;
const form = (csv: string, name = 'clients.csv', mapping?: unknown) => { const f = new FormData(); f.set('file', new Blob([csv]), name); if (mapping) f.set('mapping', JSON.stringify(mapping)); return f; };
const CSV = 'Company,CR,Email\nApi Import Alpha,IA-1,a@alpha-api.example\nApi Import Beta,IB-2,\n,IC-3,\n';

beforeAll(async () => {
  db = await setupDb();
  const T = await newTenant(db, 'ClientsApi');
  api = await startApi(testDeps(db));
  owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  sales = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  fin = await new Client(api.base).signIn((await newUser(db, T, 'finance')).email);
  staff = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'sales' })).email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('the import wizard', () => {
  it('preview guesses the columns; validate reports every row and saves nothing; commit saves what passed; again adds nothing', async () => {
    const p = await owner.req('POST', '/clients/import/preview', form(CSV));
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ headers: ['Company', 'CR', 'Email'], rows: 3, suggested: { name: 0, cr_no: 1, email: 2 } });
    const mapping = p.body.suggested;
    const v = await owner.req('POST', '/clients/import/validate', form(CSV, 'clients.csv', mapping));
    expect(v.body).toMatchObject({ total: 3, ok: 2, skip: 1 });
    expect((await owner.get('/clients?q=Api Import')).body).toHaveLength(0);
    const c = await owner.req('POST', '/clients/import/commit', form(CSV, 'clients.csv', mapping));
    expect(c.body).toMatchObject({ added: 2 });
    expect((await owner.get('/clients?q=Api Import')).body).toHaveLength(2);
    expect((await owner.req('POST', '/clients/import/commit', form(CSV, 'clients.csv', mapping))).body).toMatchObject({ added: 0 });
  });
  it('a bad file or bad column choice is a plain 400', async () => {
    expect((await owner.req('POST', '/clients/import/preview', form('x', 'a.pdf'))).status).toBe(400);
    expect((await owner.req('POST', '/clients/import/preview', new FormData())).status).toBe(400);
    expect((await owner.req('POST', '/clients/import/validate', form(CSV, 'c.csv', {}))).status).toBe(400);
    expect((await owner.req('POST', '/clients/import/validate', form(CSV, 'c.csv', { name: 'zero' }))).status).toBe(400);
  });
  it('Owner and Sales manager may; Finance and an ordinary team member may not', async () => {
    for (const [c, status] of [[sales, 200], [fin, 403], [staff, 403]] as const) expect((await c.req('POST', '/clients/import/preview', form(CSV))).status).toBe(status);
  });
});

describe('the merge screen', () => {
  it('lists number matches first, merges only when told which to keep, logs it, and can undo', async () => {
    const mk = async (name: string, cr: string) => { await owner.req('POST', '/clients/import/commit', form(`Name,CR\n${name},${cr}`, 'x.csv', { name: 0, cr_no: 1 })); return ((await owner.get(`/clients?q=${encodeURIComponent(name)}`)).body as Array<{ id: string }>)[0]!.id; };
    const a = await mk('Api Merge One', 'MRG-11');
    // The import refuses a number that is already there (spaces and dashes ignored), so the second record is made the way a booking makes one.
    const bid = (await owner.post('/bookings', {})).body.id;
    await owner.post(`/bookings/${bid}/client`, { create: { name: 'Api Merge Two', cr_no: 'MRG 11' } });
    const b = ((await owner.get('/clients?q=Api Merge Two')).body as Array<{ id: string }>)[0]!.id;
    const d = (await owner.get('/clients/duplicates')).body;
    const pair = d.groups.find((g: { a: { id: string }; b: { id: string } }) => [g.a.id, g.b.id].includes(a) && [g.a.id, g.b.id].includes(b));
    expect(pair).toMatchObject({ kind: 'number' });
    expect(d.groups[0].kind).toBe('number');
    expect((await owner.post('/clients/merge', { winner_id: a })).status).toBe(400);
    expect((await fin.post('/clients/merge', { winner_id: a, loser_id: b })).status).toBe(403);
    const m = await owner.post('/clients/merge', { winner_id: a, loser_id: b });
    expect(m.status).toBe(200);
    const after = (await owner.get('/clients/duplicates')).body;
    expect(after.log[0]).toMatchObject({ winner_name: 'Api Merge One', loser_name: 'Api Merge Two', can_undo: true });
    expect((await owner.get('/clients?q=Api Merge')).body).toHaveLength(1);
    expect((await owner.post(`/clients/merge/${m.body.merge_id}/undo`)).status).toBe(200);
    expect((await owner.get('/clients?q=Api Merge')).body).toHaveLength(2);
    expect((await owner.post(`/clients/merge/${m.body.merge_id}/undo`)).status).toBe(409);
  });
});
