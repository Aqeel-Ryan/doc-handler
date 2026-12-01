import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator } from '@marsa/access';
import type { Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The live activity view: counts and times per company, the operator only, and nothing that names a job, a mail or a person. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, OP: Client;
const run = randomUUID().slice(0, 6), OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
beforeAll(async () => {
  db = await setupDb(); api = await startApi(testDeps(db));
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
  OP = new Client(api.base); await OP.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD });
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

describe('GET /operator/activity', () => {
  it('shows who is signed in and the jobs started, per company, and totals', async () => {
    const t = await newTenant(db, 'Active Co');
    const u = await newUser(db, t, 'owner');
    const c = await new Client(api.base).signIn(u.email);
    expect((await c.post('/jobs', { customer_name: 'Argus', direction: 'import', mode: 'LCL' })).status).toBeLessThan(300);
    const r = await OP.get('/operator/activity');
    expect(r.status).toBe(200);
    const mine = (r.body.companies as Array<Record<string, unknown>>).find((x) => x.tenantId === t)!;
    expect(mine).toMatchObject({ activeNow: 1, jobsCreated24h: 1, jobsOpen: 1, status: 'active' });
    expect(mine.lastSeenAt).toBeTruthy();
    expect(r.body.totals.activeNow).toBeGreaterThanOrEqual(1);
    expect(r.body.totals.companies).toBe((r.body.companies as unknown[]).length);
    expect(JSON.stringify(r.body)).not.toMatch(/Argus|@test\.local/);   // no customer, no person
  });
  it('counts each company on its own: two companies each with one person signed in show one each, never the platform total', async () => {
    const [t1, t2] = [await newTenant(db, 'Own A'), await newTenant(db, 'Own B')];
    const u1 = await newUser(db, t1, 'owner'), u2 = await newUser(db, t2, 'owner');
    const c1 = await new Client(api.base).signIn(u1.email);
    await new Client(api.base).signIn(u2.email); await new Client(api.base).signIn(u2.email);   // the same person twice is still one person
    expect((await c1.post('/jobs', { customer_name: 'Only A', direction: 'import', mode: 'LCL' })).status).toBeLessThan(300);
    const rows = (await OP.get('/operator/activity')).body.companies as Array<{ tenantId: string; activeNow: number; jobsCreated24h: number }>;
    expect(rows.find((x) => x.tenantId === t1)).toMatchObject({ activeNow: 1, jobsCreated24h: 1 });
    expect(rows.find((x) => x.tenantId === t2)).toMatchObject({ activeNow: 1, jobsCreated24h: 0 });
  });
  it('is not available to a company user or to nobody', async () => {
    expect((await new Client(api.base).get('/operator/activity')).status).toBe(401);
    const t = await newTenant(db, 'Other Co'); const u = await newUser(db, t, 'owner');
    expect((await (await new Client(api.base).signIn(u.email)).get('/operator/activity')).status).toBe(401);
  });
});
