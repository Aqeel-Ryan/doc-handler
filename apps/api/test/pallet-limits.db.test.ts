import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The pallets-per-container limits: Owner only, validated, audit-logged, defaults that allow double-stacking. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, owner: Client, ops: Client;
beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'PalletLimits'); api = await startApi(testDeps(db));
  owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  ops = await new Client(api.base).signIn((await newUser(db, T, 'operations')).email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('settings/pallet-limits', () => {
  it('starts at the defaults: 22 / 50 / 56 for a 20\' / 40\' / 45\' container', async () => {
    const r = await owner.get('/settings/pallet-limits');
    expect(r.body).toMatchObject({ limits: { '20': 22, '40': 50, '45': 56 }, defaults: { '20': 22, '40': 50, '45': 56 }, custom: {} });
  });
  it('only the Owner reads or changes them', async () => {
    expect((await ops.get('/settings/pallet-limits')).status).toBe(403);
    expect((await ops.post('/settings/pallet-limits', { '40': 30 })).status).toBe(403);
  });
  it('a change is saved, shown, and written to the audit log with what it was and what it is', async () => {
    const r = await owner.post('/settings/pallet-limits', { '40': 30, '20': 12 });
    expect(r.body).toMatchObject({ limits: { '20': 12, '40': 30, '45': 56 }, custom: { '20': 12, '40': 30 } });
    const a = await withTenant(db, T, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'settings.pallet_limits' ORDER BY id DESC LIMIT 1`)).rows[0]?.data);
    expect(a).toMatchObject({ from: { '40': 50 }, to: { '20': 12, '40': 30, '45': 56 } });
  });
  it('a bad value is refused and nothing changes', async () => {
    for (const body of [{ '40': 0 }, { '40': 201 }, { '40': 2.5 }, { '50': 10 }]) expect((await owner.post('/settings/pallet-limits', body)).status).toBe(400);
    expect((await owner.get('/settings/pallet-limits')).body).toMatchObject({ limits: { '40': 30 } });
  });
  it('a length left out goes back to its default', async () => {
    const r = await owner.post('/settings/pallet-limits', { '45': 60 });
    expect(r.body).toMatchObject({ limits: { '20': 22, '40': 50, '45': 60 } });
  });
});
