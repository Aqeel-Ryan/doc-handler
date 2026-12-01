import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** A4: signing up with the modules you chose, the landing page that follows, a demo company per module fed by a fictional TMS, and nothing from a module the company does not have on Home. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, OP: Client, csrf = '';
const run = randomUUID().slice(0, 6), PASSWORD = 'a-long-password-1';
const OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
const opPost = (p: string, b: unknown) => OP.post(p, b, { 'x-csrf-token': csrf });
const NOW = new Date('2026-11-28T09:00:00Z');

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  db = await setupDb(); api = await startApi(testDeps(db, () => NOW));
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
  OP = new Client(api.base); await OP.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD }); csrf = OP.cookies.get('marsa_operator_csrf')!;
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

const sign = async (company: string, modules?: string[]) => {
  const c = new Client(api.base);
  const email = `o.${randomUUID().slice(0, 8)}@x.test`;
  const r = await c.post('/auth/register', { company_name: company, country: 'QA', owner_name: 'Owner', email, password: PASSWORD, ...(modules ? { modules } : {}) });
  return { c, r, email };
};
const mods = async (t: string) => Object.fromEntries((await withTenant(db, t, (tx) => tx.query(`SELECT module, enabled, status FROM tenant_entitlement`))).rows.map((r) => [r.module, r.enabled ? r.status : 'off']));

describe('signing up with the modules you chose (every module open for sign-up)', () => {
  beforeAll(() => { process.env.REGISTER_MODULES = 'all'; });
  afterAll(() => { delete process.env.REGISTER_MODULES; });
  it('only the chosen modules are on, the others can be tried later, and nobody lands on a screen they do not have', async () => {
    const { c, r } = await sign('Customs Only Co', ['customs']);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const me = (await c.get('/me')).body;
    expect(me.landing).toMatch(/customs/);
    expect(me.modules).toEqual(['customs']);
    const list = (await c.get('/settings/modules')).body as Array<{ module: string; status: string; trial_available: boolean }>;
    expect(list.filter((m) => m.status !== 'off').map((m) => m.module)).toEqual(['customs']);
    expect(list.find((m) => m.module === 'sales')).toMatchObject({ status: 'off', trial_available: true });
    expect((await c.get('/quotes')).status).toBeGreaterThanOrEqual(403);
  });
  it('two modules: both on; none or an unknown module is refused; no choice means every module that is open', async () => {
    const two = await sign('Two Co', ['sales', 'accounts']);
    expect(two.r.status).toBe(200);
    expect((await two.c.get('/me')).body.modules.sort()).toEqual(['accounts', 'sales']);
    expect((await sign('None Co', [])).r.status).toBe(400);
    expect((await sign('Bogus Co', ['bogus'])).r.status).toBe(400);
    const all = await sign('All Co');
    expect((await all.c.get('/me')).body.modules.sort()).toEqual(['accounts', 'customs', 'ops_docs', 'sales', 'transport']);
  });
});

describe('public sign-up is Sales only unless the owner opens more', () => {
  afterAll(() => { delete process.env.REGISTER_MODULES; });
  it('with no setting: no choice gives Sales only; Sales is accepted; any other module is refused with a stable reason', async () => {
    delete process.env.REGISTER_MODULES;
    const plain = await sign('Plain Sales Co');
    expect(plain.r.status, JSON.stringify(plain.r.body)).toBe(200);
    expect((await plain.c.get('/me')).body.modules).toEqual(['sales']);
    expect((await sign('Chose Sales Co', ['sales'])).r.status).toBe(200);
    const more = await sign('Too Much Co', ['sales', 'customs']);
    expect(more.r.status).toBe(403);
    expect(more.r.body).toMatchObject({ reason: 'module_not_open' });
  });
  it('REGISTER_MODULES=none closes sign-up for everyone', async () => {
    process.env.REGISTER_MODULES = 'none';
    const r = await sign('Closed Co', ['sales']);
    expect(r.r.status).toBe(403);
    expect(r.r.body).toMatchObject({ reason: 'signup_closed' });
  });
});

describe('a demo company for one module', () => {
  for (const m of ['sales', 'ops_docs', 'customs', 'transport', 'accounts']) {
    it(`${m}: only that module is on, only its people exist, and the fictional TMS has given it jobs`, async () => {
      const r = await opPost('/operator/demo', { modules: [m] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const t = r.body.tenantId as string;
      expect(Object.entries(await mods(t)).filter(([, s]) => s !== 'off').map(([k]) => k)).toEqual([m]);
      const roles = (r.body.people as Array<{ role: string }>).map((p) => p.role);
      expect(roles).toContain('owner');
      if (m !== 'sales') expect(roles).not.toContain('sales_manager');
      if (m !== 'customs') expect(roles).not.toContain('customs_declarant');
      const jobs = (await withTenant(db, t, (tx) => tx.query(`SELECT reference, customer_name, current_department FROM job ORDER BY reference`))).rows;
      expect(jobs.length).toBe(3);
      expect(jobs.every((j) => /fictional/.test(j.customer_name))).toBe(true);
      const o = r.body.people.find((p: { role: string }) => p.role === 'owner');
      const owner = await new Client(api.base).signIn(o.email, o.password);
      expect((await owner.get('/me')).body.modules).toEqual([m]);
    });
  }
  it('a demo with no modules named is the full one, as before', async () => {
    const r = await opPost('/operator/demo', {});
    expect(Object.values(await mods(r.body.tenantId)).every((s) => s !== 'off')).toBe(true);
  });
});

describe('Home and alerts show only what the company has', () => {
  it('a finding of a module that is off is not on Home; an alert about it is not sent', async () => {
    const t = await newTenant(db, 'HomeFilter'); const u = await newUser(db, t, 'owner'); const c = await new Client(api.base).signIn(u.email);
    await withTenant(db, t, async (tx) => {
      await tx.query(`UPDATE tenant_entitlement SET enabled = (module = 'customs'), status = CASE WHEN module = 'customs' THEN 'active' ELSE 'off' END`);
      const s = (await tx.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`HF-${run}`])).rows[0].id;
      for (const [rule, title] of [['R1', 'Weights disagree'], ['CUSTOMS.deadline.prefiling', 'Declare earlier']]) await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence, state) VALUES (app_current_tenant(), $1, $2, 1, $3, 'blocking', 'live', 'f', 'k', $4, 'x', 'shipper', '[]', 'open')`, [s, rule, `${rule}-${run}`, title]);
    });
    const home = (await c.get('/home')).body;
    const titles = JSON.stringify(home.problems);
    expect(titles).toMatch(/Declare earlier|declar/i);
    expect(titles).not.toMatch(/Weights disagree/);
    await withTenant(db, t, async (tx) => {
      await tx.query(`INSERT INTO notice_pref (tenant_id, user_id, telegram, email, kinds) VALUES (app_current_tenant(), $1, false, true, ARRAY['customs_hold','arrival_moved'])`, [u.id]);
      for (const k of ['customs_hold', 'arrival_moved']) await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, data) VALUES (app_current_tenant(), $1, $2, '{}')`, [u.id, k]);
    });
    const { queueNotices } = await import('@marsa/module-workflow');
    await withTenant(db, t, (tx) => queueNotices(tx, 'https://app.test'));
    const kinds = (await withTenant(db, t, (tx) => tx.query(`SELECT kind FROM notice_delivery`))).rows.map((r) => r.kind);
    expect(kinds).toEqual(['customs_hold']);
  });
});
