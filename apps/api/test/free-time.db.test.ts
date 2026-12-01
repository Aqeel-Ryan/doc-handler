import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { freeTimeTick } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Free-time clocks: days given by a document or entered (never defaulted), a task at two days left and when they are used up (once each), and the empty's return with its receipt. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const newJob = async () => (await D.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'SA', commodity: 'Tiles' })).body.id as string;
const clock = (jobId: string, o: Record<string, unknown> = {}) => D.req('PUT', `/jobs/${jobId}/free-time`, { kind: 'port_storage', start_event: 'Discharge of the vessel', start_date: day(-3), free_days: 5, source: 'entered', ...o });
const tasks = (jobId: string, like: string) => sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_task WHERE link = $1 AND title LIKE $2`, [`/jobs/${jobId}`, like])).rows[0].n as number);
const tick = (jobId: string) => sql((t) => freeTimeTick(t, jobId, new Date()));

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'FreeTime'); api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  D = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs' })).email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('free-time clocks', () => {
  it('the free days are never guessed: none, zero, or a document that is not named are refused', async () => {
    const j = await newJob();
    expect((await D.req('PUT', `/jobs/${j}/free-time`, { kind: 'port_storage', start_event: 'Discharge', start_date: day(0), source: 'entered' })).status).toBe(400);
    expect((await clock(j, { free_days: 0 })).status).toBe(400);
    expect((await clock(j, { source: 'document' })).status).toBe(400);
    expect((await clock(j, { source: 'document', source_ref: 'Arrival notice, page 2' })).status).toBe(200);
    expect((await D.get(`/jobs/${j}/free-time`)).body.clocks[0]).toMatchObject({ source: 'document', source_ref: 'Arrival notice, page 2' });
  });

  it('the job shows the countdown: last free day and days left', async () => {
    const j = await newJob();
    await clock(j, { start_date: day(-1), free_days: 7 });
    const c = (await D.get(`/jobs/${j}/free-time`)).body.clocks[0];
    expect(c).toMatchObject({ kind: 'port_storage', free_days: 7, days_left: 5, state: 'running' });
    expect(c.last_free_day).toBe(day(5));
  });

  it('at two days left or fewer the owner and the Owners get a task, once; when the days are used up they get a second, once', async () => {
    const j = await newJob();
    await clock(j, { start_date: day(-3), free_days: 5 }); // last free day is in 1 day
    expect(await tick(j)).toEqual(['alerted: port storage, 1 left']);
    expect(await tasks(j, '%free time left')).toBeGreaterThan(0);
    expect(await tick(j)).toEqual([]);
    await clock(j, { start_date: day(-9), free_days: 5 }); // set again: the clocks restart
    expect(await tick(j)).toEqual(['escalated: port storage']);
    expect(await tasks(j, '%free time is used up')).toBeGreaterThan(0);
    expect(await tick(j)).toEqual([]);
  });

  it('a clock far from its end raises nothing; a clock can be removed', async () => {
    const j = await newJob();
    await clock(j, { start_date: day(0), free_days: 14 });
    expect(await tick(j)).toEqual([]);
    expect((await D.post(`/jobs/${j}/free-time/port_storage/clear`, {})).status).toBe(200);
    expect((await D.get(`/jobs/${j}/free-time`)).body.clocks).toEqual([]);
  });

  it('the empty’s return needs the interchange receipt; detention stops once it is back; a deposit is tracked until it is refunded', async () => {
    const j = await newJob();
    await clock(j, { kind: 'detention', start_date: day(-10), free_days: 5 });
    expect((await D.post(`/jobs/${j}/container-return`, { returned_on: day(0), interchange_ref: ' ' })).status).toBe(400);
    expect((await D.post(`/jobs/${j}/container-return`, { returned_on: day(0), interchange_ref: 'EIR-5521', container_no: 'msku1234565', deposit_amount: 1500, deposit_currency: 'SAR' })).status).toBe(200);
    expect(await tick(j)).toEqual([]); // detention no longer runs
    const ret = (await D.get(`/jobs/${j}/free-time`)).body.returns[0];
    expect(ret).toMatchObject({ container_no: 'MSKU1234565', interchange_ref: 'EIR-5521', deposit_amount: 1500, deposit_currency: 'SAR', deposit_refunded_on: null });
    expect((await D.post(`/jobs/${j}/container-return/${ret.id}/deposit-refunded`, { on: day(6) })).status).toBe(200);
    expect((await D.post(`/jobs/${j}/container-return/${ret.id}/deposit-refunded`, { on: day(7) })).status).toBe(409);
    expect((await O.get(`/jobs/${j}/free-time`)).status).toBe(200);
  });
});
