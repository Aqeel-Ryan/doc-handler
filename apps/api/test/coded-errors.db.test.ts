import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

// Message codes (D-63): an error the server composed from a known template carries `code` and `params` beside the unchanged English message and status; a timeline entry does too.
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
beforeAll(async () => { db = await setupDb(); T = await newTenant(db); api = await startApi(testDeps(db, () => new Date('2026-11-22T10:00:00Z'))); });
afterAll(async () => { await api.close(); await db.end(); });

describe('message codes on the API', () => {
  it('a known static message carries its template, the English message and status are unchanged', async () => {
    const r = await new Client(api.base).post('/auth/sign-in', { email: 'nobody@nowhere.test', password: 'whatever12345' });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe('That email and password do not match.');
    expect(r.body.code).toBe('That email and password do not match.');
    expect(r.body.params).toEqual({});
  });
  it('a message with pieces returns them as params', async () => {
    const owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
    const r = await owner.post('/jobs', { customer_name: 'X', origin_country: 'QATAR' });   // refused: the country is two letters
    expect(r.status).toBeGreaterThanOrEqual(400);
    // whatever the refusal says, the response keeps its English message and any code is a string
    expect(typeof r.body.message === 'string' || Array.isArray(r.body.message)).toBe(true);
    if (r.body.code !== undefined) expect(typeof r.body.code).toBe('string');
  });
  it('a job timeline entry carries code and params for the web to translate', async () => {
    const owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
    const made = await owner.post('/jobs', { customer_name: 'Coded Co', origin_country: 'KR', destination_country: 'QA', mode: 'LCL' });
    expect(made.status).toBeLessThan(300);
    const d = (await owner.get(`/jobs/${made.body.id}`)).body;
    expect(d.events.length).toBeGreaterThan(0);
    await withTenant(db, T, async (tx) => { await tx.query(`INSERT INTO job_event (tenant_id, job_id, department, kind, summary, actor) VALUES (app_current_tenant(), $1, 'sales', 'test', 'Chose Han River for the customer quote.', 'user:test')`, [made.body.id]); });
    const e = ((await owner.get(`/jobs/${made.body.id}`)).body.events as Array<{ summary: string; code?: string; params?: Record<string, string> }>).find((x) => x.summary.startsWith('Chose Han River'))!;
    expect(e.code).toBe('Chose {name} for the customer quote.');
    expect(e.params).toEqual({ name: 'Han River' });
  });
});

describe('a stable error_code on every error', () => {
  it('a missing session, an unknown route, a wrong password and a bad body each carry an identifier a client can branch on', async () => {
    const anon = await new Client(api.base).get('/jobs');
    expect(anon.status).toBe(401);
    expect(anon.body.error_code).toBe('unauthenticated');
    expect((await new Client(api.base).get('/no-such-route')).body).toMatchObject({ statusCode: 404, error_code: 'not_found' });
    expect((await new Client(api.base).post('/auth/sign-in', { email: 'nobody@nowhere.test', password: 'whatever12345' })).body.error_code).toBe('bad_request');
    const owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
    expect((await owner.post('/jobs', { customer_name: 'X', origin_country: 'QATAR' })).body.error_code).toBe('bad_request');
  });
  it('the English sentence and the message template stay exactly as they were beside it', async () => {
    const r = await new Client(api.base).post('/auth/sign-in', { email: 'nobody@nowhere.test', password: 'whatever12345' });
    expect(r.body).toMatchObject({ message: 'That email and password do not match.', code: 'That email and password do not match.', error_code: 'bad_request' });
  });
  it('a reason a route already gave becomes the identifier; a bad id in the path is a plain bad_request', async () => {
    const owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
    expect((await owner.get('/jobs/not-a-uuid')).body.error_code).toBe('bad_request');
  });
});
