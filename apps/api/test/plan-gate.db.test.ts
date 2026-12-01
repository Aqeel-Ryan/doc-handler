import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, PASSWORD, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The gate on a real request: reads always work; changes stop on a cancelled plan, after the past-due grace, and for a suspended company, each with a stable reason. Sign-out and the account stay open. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const NOW = new Date();
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db, () => NOW)); }, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

async function company(plan: { status: string; changedAt: Date } | null) {
  const t = await newTenant(db, 'Gate');
  const u = await newUser(db, t, 'owner');
  if (plan) await withTenant(db, t, (tx) => tx.query(`INSERT INTO tenant_plan (tenant_id, plan_id, status, changed_at) SELECT app_current_tenant(), id, $1, $2 FROM plan WHERE code = 'trial' LIMIT 1`, [plan.status, plan.changedAt]));
  const c = await new Client(api.base).signIn(u.email);
  return c;
}
const newJob = (c: Client) => c.post('/jobs', { customer_name: 'Argus', direction: 'import', mode: 'LCL' });

describe('billing and company state on a request', () => {
  it('no plan row and an active plan: changes work', async () => {
    expect((await newJob(await company(null))).status).toBeLessThan(300);
    expect((await newJob(await company({ status: 'active', changedAt: day(100) }))).status).toBeLessThan(300);
  });
  it('a cancelled plan: reads work, changes are refused with 402 and plan_cancelled, sign-out still works', async () => {
    const c = await company({ status: 'cancelled', changedAt: day(1) });
    expect((await c.get('/jobs')).status).toBe(200);
    const r = await newJob(c);
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ reason: 'plan_cancelled', error: 'Payment Required' });
    expect((await c.post('/auth/sign-out', {})).status).toBeLessThan(300);
  });
  it('past due: still works inside the grace days, refused with plan_past_due after them', async () => {
    expect((await newJob(await company({ status: 'past_due', changedAt: day(3) }))).status).toBeLessThan(300);
    const late = await newJob(await company({ status: 'past_due', changedAt: day(8) }));
    expect(late.status).toBe(402);
    expect(late.body).toMatchObject({ reason: 'plan_past_due' });
  });
  it('a suspended company cannot sign in, and is told why with a stable reason; a live session is refused outright by the session check', async () => {
    const t = await newTenant(db, 'Susp');
    const u = await newUser(db, t, 'owner');
    const live = await new Client(api.base).signIn(u.email);
    await db.query(`UPDATE tenant_directory SET status = 'suspended' WHERE tenant_id = $1`, [t]);
    expect((await live.get('/jobs')).status).toBe(401);
    const again = await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD });
    expect(again.status).toBe(403);
    expect(again.body).toMatchObject({ reason: 'company_suspended' });
    await db.query(`UPDATE tenant_directory SET status = 'closed' WHERE tenant_id = $1`, [t]);
    expect((await new Client(api.base).post('/auth/sign-in', { email: u.email, password: PASSWORD })).body).toMatchObject({ reason: 'company_closed' });
  });
});
