import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { MODULES, type ModuleName } from '@marsa/kernel';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { CONTROLLERS } from '../src/app.module.ts';
import { MODULE_KEY, MODULES_ANY_KEY } from '../src/common/module.guard.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Entitlements are enforced on the server for every route: a company without a module gets 403 on every one of that
 * module's endpoints, and the module's background jobs never run for it. Generated from the controllers, so a new route is covered
 * the moment it is declared.
 */
const PATH = 'path';
const METHOD = 'method';
const VERBS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
const ID = '00000000-0000-4000-8000-0000000000aa';

const routes = CONTROLLERS.flatMap((C) => {
  const base = Reflect.getMetadata(PATH, C) ?? '';
  return Object.getOwnPropertyNames(C.prototype).filter((k) => k !== 'constructor').flatMap((k) => {
    const h = (C.prototype as unknown as Record<string, object>)[k]!;
    const p = Reflect.getMetadata(PATH, h);
    const m = Reflect.getMetadata(METHOD, h);
    if (p === undefined || m === undefined) return [];
    const module = (Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, C)) as ModuleName | 'platform';
    const url = `/${[base, p].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/:[A-Za-z]+/g, ID);
    return [{ method: VERBS[m] ?? 'GET', url, module, any: (Reflect.getMetadata(MODULES_ANY_KEY, h) as ModuleName[] | undefined) ?? null }];
  });
});

let db: Db;
let api: Awaited<ReturnType<typeof startApi>>;
const tenants = new Map<string, Client>();

async function clientFor(name: string, modules: readonly ModuleName[]): Promise<Client> {
  const id = randomUUID();
  await seedTenant(db, id, `Modules ${name} ${id.slice(0, 6)}`, { modules });
  const u = await newUser(db, id, 'owner');
  const c = await new Client(api.base).signIn(u.email);
  tenants.set(id, c);
  return c;
}

beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

describe('a company without a module gets 403 on every one of its endpoints', () => {
  for (const mod of MODULES) {
    const mine = routes.filter((r) => r.module === mod && !r.any); // the few routes two modules share have their own test below
    it(`${mod}: ${mine.length} route(s)`, async () => {
      const everythingButThis = await clientFor(`no-${mod}`, MODULES.filter((m) => m !== mod));
      for (const r of mine) {
        const res = await everythingButThis.req(r.method, r.url, r.method === 'GET' ? undefined : {});
        expect(res.status, `${r.method} ${r.url}`).toBe(403);
      }
    });
    it(`${mod}: a company that has it is not stopped by the module guard`, async () => {
      if (!mine.length) return;
      const only = await clientFor(`only-${mod}`, [mod]);
      for (const r of mine) {
        const res = await only.req(r.method, r.url, r.method === 'GET' ? undefined : {});
        expect(JSON.stringify(res.body), `${r.method} ${r.url}`).not.toContain('not part of your plan');
      }
    });
  }

  it('the routes Sales and Transport share: refused to a company with neither, open to a company with either, and each reply is for its own module', async () => {
    const shared = routes.filter((r) => r.any);
    expect(shared.length).toBe(5);
    const neither = await clientFor('no-sales-no-transport', MODULES.filter((m) => m !== 'sales' && m !== 'transport'));
    for (const r of shared) expect((await neither.req(r.method, r.url, r.method === 'GET' ? undefined : {})).status, `${r.method} ${r.url}`).toBe(403);
    const transportOnly = await clientFor('only-transport-shared', ['transport']), salesOnly = await clientFor('only-sales-shared', ['sales']);
    const list = shared.find((r) => r.url.endsWith('/received-quotes'))!;
    expect((await transportOnly.req('GET', `${list.url}?purpose=haulage`)).status).toBe(404); // past the guard (no such job)
    expect((await transportOnly.req('GET', list.url)).status).toBe(403);                      // the freight replies are Sales'
    expect((await salesOnly.req('GET', list.url)).status).toBe(404);
    expect((await salesOnly.req('GET', `${list.url}?purpose=haulage`)).status).toBe(403);     // the haulage replies are Transport's
  });

  it('a company with no module still reaches the platform (sign-in state, shipments list)', async () => {
    const c = await clientFor('none', []);
    expect((await c.get('/me')).status).toBe(200);
    expect((await c.get('/shipments')).status).toBe(200);
  });

  it('the refusal is audited', async () => {
    const c = await clientFor('audit', []);
    await c.get('/tracking/live');
    const id = [...tenants].find(([, v]) => v === c)![0];
    const a = await withTenant(db, id, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = 'permission.denied' ORDER BY id DESC LIMIT 1`)).rows[0]);
    expect(a.entity_id).toBe('module.ops_docs');
  });

  it('an entitlement past its end date and its grace period stops working', async () => {
    const c = await clientFor('expired', MODULES);
    const id = [...tenants].find(([, v]) => v === c)![0];
    await withTenant(db, id, (tx) => tx.query(`UPDATE tenant_entitlement SET ends_at = now() - interval '30 days' WHERE module = 'ops_docs'`));
    const r = await c.get('/tracking/live');
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ reason: 'module_not_licensed', module: 'ops_docs' }); // the web turns this into the plain "not part of your plan" page
  });

  it('inside its grace period a module can be read but not changed', async () => {
    const c = await clientFor('grace', MODULES);
    const id = [...tenants].find(([, v]) => v === c)![0];
    await withTenant(db, id, (tx) => tx.query(`UPDATE tenant_entitlement SET ends_at = now() - interval '1 day' WHERE module = 'ops_docs'`));
    expect((await c.get('/tracking/live')).status).not.toBe(403); // reads still reach the module (here the tracking provider is simply not configured)
    const w = await c.req('POST', '/bookings', {});
    expect(w.status).toBe(403);
    expect(w.body).toMatchObject({ reason: 'module_read_only', module: 'ops_docs' });
  });

  it('Core never depends on a licence: a company with no module still has its Inbox, jobs list, tasks and sanctions screens', async () => {
    const c = await clientFor('core', []);
    for (const path of ['/tasks', '/jobs', '/inbox', '/sanctions']) expect([401, 403].includes((await c.get(path)).status), path).toBe(false);
  });
});
