import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

// The language of what MARSA writes (D-64): the customer's setting, the person's own language, and the refusal to write a draft that was not made from a recipe.
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, owner: Client, ownerId: string;
beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db); api = await startApi(testDeps(db, () => new Date('2026-11-22T10:00:00Z')));
  const u = await newUser(db, T, 'owner'); ownerId = u.id; owner = await new Client(api.base).signIn(u.email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('languages through the API', () => {
  it('a customer\'s language is English until set, then kept; only English, Arabic or both are accepted', async () => {
    const id = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO client (tenant_id, name, name_key, created_by) VALUES (app_current_tenant(), 'Lang Co', 'langco', 'test') RETURNING id`)).rows[0].id as string);
    expect((await owner.get(`/clients/${id}/language`)).body.language).toBe('en');
    expect((await owner.post(`/clients/${id}/language`, { language: 'both' })).body.language).toBe('both');
    expect((await owner.get(`/clients/${id}/language`)).body.language).toBe('both');
    expect((await owner.post(`/clients/${id}/language`, { language: 'fr' })).status).toBe(400);
    expect((await owner.get('/clients')).body.find((c: { id: string }) => c.id === id).language).toBe('both');
  });
  it('a person\'s own language is saved when they switch, and refused if it is not English or Arabic', async () => {
    expect((await owner.post('/me/language', { language: 'ar' })).body).toEqual({ language: 'ar', saved: true });
    expect(await withTenant(db, T, async (t) => (await t.query(`SELECT language FROM app_user WHERE id = $1`, [ownerId])).rows[0].language)).toBe('ar');
    expect((await owner.post('/me/language', { language: 'both' })).status).toBe(400);
  });
  it('a draft with no recipe cannot be written again in another language, and the answer carries a code for the web', async () => {
    const job = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, status, customer_name) VALUES (app_current_tenant(), 'JOB-LANG', 'sales', 'quoting', 'test', 'open', 'X') RETURNING id`)).rows[0].id as string);
    const msg = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, status, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'customer_quote', 'draft', '{}', 's', 'b', 'test') RETURNING id`, [job])).rows[0].id as string);
    const r = await owner.post(`/jobs/${job}/messages/${msg}/language`, { language: 'ar' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('This draft cannot be written again in another language: it was written by hand or before languages existed.');
  });
});
