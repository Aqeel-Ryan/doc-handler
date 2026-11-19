import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import { MODULES, type ModuleName } from '@marsa/kernel';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Each module has its own home; a company sees only its own modules; the landing page follows the rule. */
let db: Db;
let api: Awaited<ReturnType<typeof startApi>>;
beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

async function person(modules: readonly ModuleName[], role: Parameters<typeof newUser>[2] = 'owner') {
  const t = randomUUID();
  await seedTenant(db, t, `Home ${t.slice(0, 6)}`, { modules });
  return new Client(api.base).signIn((await newUser(db, t, role)).email);
}

describe('module home pages', () => {
  for (const m of MODULES) {
    it(`${m}: answers for a company that has it, 403 for one that does not`, async () => {
      const yes = await person([m]);
      const r = await yes.get(`/modules/${m}/home`);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ module: m });
      expect(Array.isArray(r.body.kpis)).toBe(true);
      const no = await person(MODULES.filter((x) => x !== m));
      expect((await no.get(`/modules/${m}/home`)).status).toBe(403);
    });
  }
  it('an unknown module is 404', async () => expect((await (await person(MODULES)).get('/modules/nonsense/home')).status).toBe(404));
});

describe('where you land', () => {
  it('a one-module company lands in that module; the nav lists only its modules', async () => {
    const c = await person(['quotes'], 'finance');
    const me = (await c.get('/me')).body;
    expect(me.landing).toBe('/modules/quotes');
    expect(me.modules).toEqual(['quotes']);
  });
  it('role default, then own choice, which only a company module can be', async () => {
    const c = await person(MODULES, 'finance');
    expect((await c.get('/me')).body.landing).toBe('/modules/invoices');
    expect((await c.post('/auth/default-module', { module: 'tracking' })).status).toBe(200);
    expect((await c.get('/me')).body.landing).toBe('/modules/tracking');
    expect((await c.post('/auth/default-module', { module: null })).status).toBe(200);
    expect((await c.get('/me')).body.landing).toBe('/modules/invoices');
    const small = await person(['inbox']);
    expect((await small.post('/auth/default-module', { module: 'quotes' })).status).toBe(400);
  });
  it('an owner of a many-module company lands on the task list', async () => expect((await (await person(MODULES)).get('/me')).body.landing).toBe('/tasks'));
});
