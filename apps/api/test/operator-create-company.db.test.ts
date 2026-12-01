import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { Client, setupDb, startApi, testDeps } from './helpers.ts';

/** The owner of the product creates a company for a customer: chosen modules, an internal plan, an invite for the first Owner instead of a password, and a trail in the platform audit. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, OP: Client, csrf = '';
const run = randomUUID().slice(0, 6), OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
beforeAll(async () => {
  db = await setupDb(); api = await startApi(testDeps(db));
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
  OP = new Client(api.base); await OP.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD }); csrf = OP.cookies.get('marsa_operator_csrf')!;
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });
const create = (b: unknown) => OP.post('/operator/companies', b, { 'x-csrf-token': csrf });

describe('POST /operator/companies', () => {
  it('creates the company with Sales only on the internal plan, and the first Owner joins through the invite and picks their own password', async () => {
    const email = `owner.${run}@beta.test`;
    const r = await create({ company_name: `Beta Freight ${run}`, country: 'QA', owner_email: email, modules: ['sales'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.invite_path).toMatch(/^\/invite\/[A-Za-z0-9_-]+$/);
    const token = (r.body.invite_path as string).split('/').pop()!;
    const t = r.body.id as string;

    const mods = (await withTenant(db, t, (tx) => tx.query(`SELECT module, enabled FROM tenant_entitlement ORDER BY module`))).rows.filter((x) => x.enabled).map((x) => x.module);
    expect(mods).toEqual(['sales']);
    const plan = (await withTenant(db, t, (tx) => tx.query(`SELECT p.code, p.kind, tp.status FROM tenant_plan tp JOIN plan p ON p.id = tp.plan_id`))).rows[0];
    expect(plan).toMatchObject({ code: 'internal', kind: 'internal', status: 'active' });

    const owner = new Client(api.base);
    expect((await owner.get(`/auth/invite/${token}`)).body).toMatchObject({ email, role: 'owner' });
    expect((await owner.post(`/auth/invite/${token}`, { display_name: 'Beta Owner', password: 'a-long-password-1' })).status).toBe(200);
    const me = (await owner.get('/me')).body;
    expect(me.modules).toEqual(['sales']);
    expect((await new Client(api.base).get(`/auth/invite/${token}`)).status).toBe(410);   // one use only

    const audit = (await db.query(`SELECT actor, action FROM platform_audit WHERE tenant_id = $1`, [t])).rows;
    expect(audit.map((a) => a.action)).toContain('company.created');
  });
  it('refuses a bad request: no modules, an unknown module, a bad email, an email already in use, an unknown plan; and anyone who is not the operator', async () => {
    expect((await create({ company_name: 'X Co', country: 'QA', owner_email: 'a@b.test', modules: [] })).status).toBe(400);
    expect((await create({ company_name: 'X Co', country: 'QA', owner_email: 'a@b.test', modules: ['bogus'] })).status).toBe(400);
    expect((await create({ company_name: 'X Co', country: 'QA', owner_email: 'not-an-email', modules: ['sales'] })).status).toBe(400);
    expect((await create({ company_name: 'X Co', country: 'QA', owner_email: 'a@b.test', modules: ['sales'], plan_code: 'trial' })).status).toBe(400);   // the self-service trial is not for companies the owner sets up
    expect((await create({ company_name: 'First Co', country: 'QA', owner_email: `dup.${run}@b.test`, modules: ['sales'] })).status).toBe(200);
    const taken = await new Client(api.base).post('/auth/register', { company_name: 'Taken Co', country: 'QA', owner_name: 'T', email: `taken.${run}@b.test`, password: 'a-long-password-1' });
    expect(taken.status).toBe(200);
    expect((await create({ company_name: 'Second Co', country: 'QA', owner_email: `taken.${run}@b.test`, modules: ['sales'] })).status).toBe(400);   // already someone's sign-in
    const stranger = new Client(api.base);
    expect((await stranger.post('/operator/companies', { company_name: 'Y Co', country: 'QA', owner_email: 'y@b.test', modules: ['sales'] })).status).toBe(401);
    expect((await OP.post('/operator/companies', { company_name: 'Y Co', country: 'QA', owner_email: 'y@b.test', modules: ['sales'] }, { 'x-csrf-token': 'wrong' })).status).toBe(403);
  });
});
