import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, bootCompany, closeDbs, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

/** THE COORDINATOR'S OWN MARGINS over the API (decision 77): /me/default-margin and /customers/:id/margins. Only the signed-in coordinator's own rows; the Manager, the Owner and the Admin get 404; another company sees nothing. */
interface Who { cookie: string; csrf: string; id: string }
const PW = 'correct-horse-battery';
let server: Server, base = '', tenant = '', tenant2 = '';
let sara: Who, omar: Who, owner: Who, admin: Who, manager: Who, other: Who;
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(t: string, fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), t, fn);

let customer = '', customer2 = '';
beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date(), files: null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Margin Freight', country: 'QA', ownerEmail: 'owner@margin.test', alsoCoordinator: false });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@margin.test');
  admin = await signIn(c.adminEmail);
  const who: Record<string, Who> = {};
  for (const [email, name, key, role] of [['sara@margin.test', 'Sara Coordinator', 'sara', 'coordinator'], ['omar@margin.test', 'Omar Coordinator', 'omar', 'coordinator'], ['mina@margin.test', 'Mina Manager', 'manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    who[key] = await signIn(email);
  }
  ({ sara, omar, manager } = who as Record<string, Who> as never);
  customer = await sql(tenant, async (tx) => (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Acme Tiles', 'acme tiles') RETURNING id`)).rows[0].id as string);
  // a second company with its own coordinator, customer and remembered margin
  const c2 = await bootCompany(appDb(), { name: 'Other Freight', country: 'QA', ownerEmail: 'owner@other-margin.test', alsoCoordinator: false });
  tenant2 = c2.tenantId;
  const inv = await inviteVia(appDb(), tenant2, 'zed@other-margin.test', 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Zed Coordinator', PW);
  other = await signIn('zed@other-margin.test');
  customer2 = await sql(tenant2, async (tx) => {
    const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Other Tiles', 'other tiles') RETURNING id`)).rows[0].id as string;
    await tx.query(`INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how) VALUES (app_current_tenant(), $1, $2, 'FCL', 'CNSHA', 'QADOH', 20, 'quoted')`, [id, other.id]);
    return id;
  });
});
afterAll(async () => { server?.close(); await closeDbs(); });

const remember = (who: Who, pct: number, dest = 'QADOH') => sql(tenant, (tx) => tx.query(
  `INSERT INTO customer_margin (tenant_id, customer_id, user_id, mode, origin_locode, dest_locode, margin_pct, set_how) VALUES (app_current_tenant(), $1, $2, 'FCL', 'CNSHA', $3, $4, 'quoted') RETURNING id`, [customer, who.id, dest, pct])).then((r) => r.rows[0].id as string);

describe('the personal default margin: /me/default-margin', () => {
  it('a coordinator reads and sets their own (0 up to under 100, or null to clear), audited without the figure', async () => {
    expect((await call('GET', '/me/default-margin', sara)).json).toEqual({ marginPct: null });
    expect((await call('PUT', '/me/default-margin', sara, { marginPct: 12.5 })).json).toEqual({ marginPct: 12.5 });
    expect((await call('GET', '/me/default-margin', sara)).json).toEqual({ marginPct: 12.5 });
    expect((await call('GET', '/me/default-margin', omar)).json).toEqual({ marginPct: null });   // nobody else's
    for (const bad of [100, -1, 'x', { a: 1 }]) expect((await call('PUT', '/me/default-margin', sara, { marginPct: bad })).status, JSON.stringify(bad)).toBe(400);
    expect((await call('PUT', '/me/default-margin', sara, { marginPct: 3, extra: 1 })).status).toBe(400);
    const a = await sql(tenant, (tx) => tx.query(`SELECT action, data FROM audit_entry WHERE action = 'margin.default_set'`));
    expect(a.rowCount).toBe(1);
    expect(JSON.stringify(a.rows)).not.toContain('12.5');
    expect((await call('PUT', '/me/default-margin', sara, { marginPct: null })).json).toEqual({ marginPct: null });
  });
  it('the Manager, the Owner (not also a coordinator) and the Admin get 404; nobody signed in gets 401', async () => {
    for (const who of [manager, owner, admin]) {
      expect((await call('GET', '/me/default-margin', who)).status).toBe(404);
      expect((await call('PUT', '/me/default-margin', who, { marginPct: 5 })).status).toBe(404);
    }
    expect((await call('GET', '/me/default-margin')).status).toBe(401);
  });
});

describe('the remembered margins of a customer: /customers/:id/margins', () => {
  it('a coordinator sees only their own entries, edits (set_how edited) and removes them', async () => {
    const mine = await remember(sara, 10);
    const hers = await remember(omar, 25, 'AEDXB');
    const list = (await call('GET', `/customers/${customer}/margins`, sara)).json.items as Array<Record<string, unknown>>;
    expect(list.map((m) => m.id)).toEqual([mine]);
    expect(list[0]).toMatchObject({ mode: 'FCL', originLocode: 'CNSHA', destLocode: 'QADOH', marginPct: 10, setHow: 'quoted' });
    expect(JSON.stringify(list)).not.toContain(omar.id);
    expect(((await call('GET', `/customers/${customer}/margins`, omar)).json.items as unknown[]).length).toBe(1);
    // edit: own only
    const put = await call('PUT', `/customers/${customer}/margins/${mine}`, sara, { marginPct: 9.25 });
    expect(put.status).toBe(200); expect(put.json).toMatchObject({ id: mine, marginPct: 9.25, setHow: 'edited' });
    expect((await call('PUT', `/customers/${customer}/margins/${hers}`, sara, { marginPct: 1 })).status).toBe(404);
    expect((await call('DELETE', `/customers/${customer}/margins/${hers}`, sara)).status).toBe(404);
    for (const bad of [100, -0.5, 'x', null]) expect((await call('PUT', `/customers/${customer}/margins/${mine}`, sara, { marginPct: bad })).status, JSON.stringify(bad)).toBe(400);
    expect((await call('PUT', `/customers/${customer}/margins/not-a-uuid`, sara, { marginPct: 5 })).status).toBe(404);
    expect(((await sql(tenant, (tx) => tx.query(`SELECT margin_pct FROM customer_margin WHERE id = $1`, [hers]))).rows[0].margin_pct)).toBe(25);   // untouched
    expect((await call('DELETE', `/customers/${customer}/margins/${mine}`, sara)).status).toBe(200);
    expect(((await call('GET', `/customers/${customer}/margins`, sara)).json.items as unknown[]).length).toBe(0);
    const acts = (await sql(tenant, (tx) => tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'margin.customer_%' ORDER BY id`))).rows.map((r) => r.action);
    expect(acts).toEqual(['margin.customer_edited', 'margin.customer_removed']);
  });
  it('a Manager, the Owner (not also a coordinator) and the Admin see none of it; an unknown customer is 404', async () => {
    const id = await remember(sara, 14, 'SADMM');
    for (const who of [manager, owner, admin]) {
      expect((await call('GET', `/customers/${customer}/margins`, who)).status).toBe(404);
      expect((await call('PUT', `/customers/${customer}/margins/${id}`, who, { marginPct: 1 })).status).toBe(404);
      expect((await call('DELETE', `/customers/${customer}/margins/${id}`, who)).status).toBe(404);
    }
    expect((await call('GET', `/customers/00000000-0000-4000-8000-000000000000/margins`, sara)).status).toBe(404);
    expect((await call('GET', `/customers/${customer}/margins`)).status).toBe(401);
    expect(((await sql(tenant, (tx) => tx.query(`SELECT 1 FROM customer_margin WHERE id = $1`, [id]))).rowCount)).toBe(1);
  });
  it('another company\'s customer and margins are invisible, both ways', async () => {
    expect((await call('GET', `/customers/${customer2}/margins`, sara)).status).toBe(404);
    expect((await call('GET', `/customers/${customer}/margins`, other)).status).toBe(404);
    const theirs = ((await call('GET', `/customers/${customer2}/margins`, other)).json.items as Array<{ id: string }>);
    expect(theirs.length).toBe(1);
    expect((await call('PUT', `/customers/${customer2}/margins/${theirs[0]!.id}`, sara, { marginPct: 1 })).status).toBe(404);
    expect((await call('DELETE', `/customers/${customer}/margins/${theirs[0]!.id}`, other)).status).toBe(404);
    expect(((await call('GET', `/customers/${customer2}/margins`, other)).json.items as unknown[]).length).toBe(1);
  });
});
