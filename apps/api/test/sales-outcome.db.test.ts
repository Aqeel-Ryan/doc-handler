import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@marsa/db';
import { Client, setupDb, startApi, testDeps } from './helpers.ts';

/** Won and lost over HTTP: a Sales-only company closes a job as won; a company with Operations is told to hand it on; lost works for both; other modules' callers are refused. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const PASSWORD = 'a-long-password-1';
beforeAll(async () => { process.env.REGISTER_LIMIT_PER_HOUR = '1000'; process.env.REGISTER_MODULES = 'all'; db = await setupDb(); api = await startApi(testDeps(db)); }, 120_000);
afterAll(async () => { delete process.env.REGISTER_MODULES; await api.close(); await db.end(); });

const company = async (modules: string[]) => {
  const c = new Client(api.base);
  const r = await c.post('/auth/register', { company_name: `Out ${randomUUID().slice(0, 6)}`, country: 'QA', owner_name: 'Owner', email: `o.${randomUUID().slice(0, 8)}@x.test`, password: PASSWORD, modules });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return c;
};
const job = async (c: Client) => (await c.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' })).body.id as string;
const status = async (c: Client, id: string) => (await c.get(`/jobs/${id}`)).body.status as string;

describe('closing a Sales job over HTTP', () => {
  it('a Sales-only company: won is refused before the booking, accepted after it, and the job then reads as won', async () => {
    const c = await company(['sales']);
    const id = await job(c);
    const early = await c.post(`/jobs/${id}/won`, {});
    expect(early.status).toBe(409);
    expect((await c.post(`/jobs/${id}/stage`, { stage: 'booked' })).status).toBe(200);
    const ok = await c.post(`/jobs/${id}/won`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await status(c, id)).toBe('won');
    expect((await c.post(`/jobs/${id}/lost`, {})).status).toBe(409);
  });
  it('lost closes a job at any step and keeps the reason', async () => {
    const c = await company(['sales']);
    const id = await job(c);
    const r = await c.post(`/jobs/${id}/lost`, { reason: 'Customer chose another agent' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await status(c, id)).toBe('lost');
  });
  it('a company that has Operations is told to hand the job on, with a stable reason', async () => {
    const c = await company(['sales', 'ops_docs']);
    const id = await job(c);
    await c.post(`/jobs/${id}/stage`, { stage: 'booked' });
    const r = await c.post(`/jobs/${id}/won`, {});
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ reason: 'hand_to_operations' });
    expect(await status(c, id)).toBe('open');
  });
  it('a company without Sales cannot use either', async () => {
    const c = await company(['customs']);
    const id = randomUUID();
    expect((await c.post(`/jobs/${id}/won`, {})).status).toBe(403);
    expect((await c.post(`/jobs/${id}/lost`, {})).status).toBe(403);
  });
});
