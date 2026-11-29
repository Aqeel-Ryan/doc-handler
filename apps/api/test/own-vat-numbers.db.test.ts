import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The company's own VAT numbers (one per country entity): the Owner sets them, a Manager may read them, nobody else; each change is audit-logged with before and after. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, M: Client, S: Client;
beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'OwnVat'); api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  M = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
  S = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'sales' })).email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('settings/vat-numbers', () => {
  it('starts empty; the Owner saves one per country, normalised; the Manager reads; staff see nothing', async () => {
    expect((await O.get('/settings/vat-numbers')).body).toEqual([]);
    const r = await O.req('PUT', '/settings/vat-numbers', { numbers: [{ country: 'sa', vat_no: '3111 1111 1111 113' }, { country: 'AE', vat_no: '100234567890003' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual([{ country: 'AE', vat_no: '100234567890003' }, { country: 'SA', vat_no: '311111111111113' }]);
    expect((await M.get('/settings/vat-numbers')).body).toHaveLength(2);
    expect((await M.req('PUT', '/settings/vat-numbers', { numbers: [] })).status).toBe(403);
    expect((await S.get('/settings/vat-numbers')).status).toBe(403);
    expect((await S.req('PUT', '/settings/vat-numbers', { numbers: [] })).status).toBe(403);
  });
  it('refuses a bad country, a bad number and a country listed twice, and changes nothing', async () => {
    for (const numbers of [[{ country: 'SAU', vat_no: '311111111111113' }], [{ country: 'SA', vat_no: '12' }], [{ country: 'SA', vat_no: '311111111111113' }, { country: 'SA', vat_no: '311111111111123' }]]) {
      expect((await O.req('PUT', '/settings/vat-numbers', { numbers })).status).toBe(400);
    }
    expect(((await O.get('/settings/vat-numbers')).body as unknown[]).length).toBe(2);
  });
  it('is audit-logged with what it was and what it became; saving the list again replaces it', async () => {
    await O.req('PUT', '/settings/vat-numbers', { numbers: [{ country: 'SA', vat_no: '311111111111113' }] });
    const a = await withTenant(db, T, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'settings.own_vat_numbers' ORDER BY id DESC LIMIT 1`)).rows[0].data);
    expect(a).toMatchObject({ before: [{ country: 'AE' }, { country: 'SA' }], after: [{ country: 'SA', vat_no: '311111111111113' }] });
    expect((await O.get('/settings/vat-numbers')).body).toHaveLength(1);
  });
});
