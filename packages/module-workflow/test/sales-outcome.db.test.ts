import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { closeSalesJob, createJob, handOff, setStage, type Actor } from '../src/index.ts';

/** A Sales job can end as won (booking confirmed) or lost (declined), by a person, and a closed job cannot be worked on. */
loadEnv();
let db: Db, T: string, sales: Actor, other: Actor;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const newJob = () => tx((t) => createJob(t, sales, { customer_name: 'Argus Trading', direction: 'import', mode: 'LCL' }));
const row = (id: string) => tx(async (t) => (await t.query(`SELECT status, stage, current_department FROM job WHERE id = $1`, [id])).rows[0]);
const kinds = (id: string) => tx(async (t) => (await t.query(`SELECT kind FROM job_event WHERE job_id = $1`, [id])).rows.map((r) => r.kind as string));

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  T = (await registerCompany(db, { companyName: 'Outcome Co', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@o.test`, password: 'a-long-password-1', modules: ['sales'] })).tenantId;
  const mk = async (department: 'sales' | 'documentation') => {
    const id: string = await tx((t) => createUser(t, { email: `${department}.${randomUUID().slice(0, 6)}@o.test`, displayName: department, role: 'staff', department, password: 'a-long-password-1' }, 'test'));
    return { label: `user:${id}`, userId: id, role: 'staff', functions: [department === 'sales' ? 'sales' : 'documentation'] } as Actor;
  };
  sales = await mk('sales'); other = await mk('documentation');
}, 120_000);
afterAll(async () => db.end());

describe('closing a Sales job', () => {
  it('won needs the booking to be confirmed; then the job is closed as won, with an event and no further work', async () => {
    const j = await newJob();
    await expect(tx((t) => closeSalesJob(t, sales, j.id, 'won'))).rejects.toThrow(/booking is confirmed/);
    await tx((t) => setStage(t, sales, j.id, 'booked'));
    const done = await tx((t) => closeSalesJob(t, sales, j.id, 'won'));
    expect(done.status).toBe('won');
    expect(await kinds(j.id)).toContain('job.won');
    await expect(tx((t) => setStage(t, sales, j.id, 'quote'))).rejects.toThrow(/closed/);
    await expect(tx((t) => handOff(t, sales, j.id, 'documentation'))).rejects.toThrow(/closed/);
    await expect(tx((t) => closeSalesJob(t, sales, j.id, 'lost'))).rejects.toThrow(/already closed/);
  });
  it('lost can close any open Sales job, with a reason, and records it', async () => {
    const j = await newJob();
    const done = await tx((t) => closeSalesJob(t, sales, j.id, 'lost', 'Went with a cheaper agent'));
    expect(done.status).toBe('lost');
    const ev = await tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'job.lost'`, [j.id])).rows);
    expect(ev[0].summary).toMatch(/cheaper agent/);
    expect((await row(j.id)).status).toBe('lost');
  });
  it('a job that has left Sales cannot be closed here', async () => {
    const j = await newJob();
    await tx((t) => setStage(t, sales, j.id, 'booked'));
    await tx((t) => handOff(t, sales, j.id, 'documentation'));
    await expect(tx((t) => closeSalesJob(t, other, j.id, 'lost'))).rejects.toThrow(/with Sales/);
    expect((await row(j.id)).status).toBe('open');
  });
});
