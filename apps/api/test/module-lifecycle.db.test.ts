import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { installUsageSink, moduleOfTask, recordUsage, setUsageSink, runWithUsage, tracked } from '@marsa/platform';

import { sendModuleWarnings } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** A3: an Owner starts each module's trial once and switches modules off; the operator activates; warnings go out once; roles of an unlicensed module cannot be given; model cost is charged to the module. */
let csrf = '';
const opPost = (p: string, b: unknown = {}) => OP.post(p, b, { 'x-csrf-token': csrf });
let db: Db, api: Awaited<ReturnType<typeof startApi>>, T: string, O: Client, OP: Client;
const NOW = new Date('2026-11-28T09:00:00Z');
const run = randomUUID().slice(0, 6), OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const ent = async (m: string) => (await sql((t) => t.query(`SELECT enabled, status, ends_at, trial_used_at FROM tenant_entitlement WHERE module = $1`, [m]))).rows[0];
const audits = async () => (await sql((t) => t.query(`SELECT action, entity_id FROM audit_entry WHERE action LIKE 'module.%' ORDER BY id`))).rows.map((r) => `${r.action}:${r.entity_id}`);
const sent: Array<{ to: string; subject: string }> = [];
const mail = async (to: string, subject: string) => { sent.push({ to, subject }); };

beforeAll(async () => {
  db = await setupDb(); api = await startApi(testDeps(db, () => NOW));
  T = await newTenant(db, 'Lifecycle');
  await sql((t) => t.query(`UPDATE tenant_entitlement SET enabled = (module = 'ops_docs'), status = CASE WHEN module = 'ops_docs' THEN 'active' ELSE 'off' END`));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
  OP = new Client(api.base); await OP.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD });
  csrf = OP.cookies.get('marsa_operator_csrf')!;
});
afterAll(async () => { await api.close(); await db.end(); });

describe('a trial per module', () => {
  it('the Owner starts the Customs trial once; it runs for the trial period and is audited', async () => {
    expect((await O.post('/settings/modules/customs', { action: 'trial' })).status).toBe(200);
    const e = await ent('customs');
    expect(e).toMatchObject({ enabled: true, status: 'trial' });
    expect(new Date(e.ends_at).toISOString()).toBe('2026-12-12T09:00:00.000Z');
    expect((await O.get('/settings/modules')).body.find((m: { module: string }) => m.module === 'customs')).toMatchObject({ status: 'trial', trial_available: false });
    expect(await audits()).toContain('module.trial_started:customs');
    expect((await O.post('/settings/modules/customs', { action: 'trial' })).status).toBe(409); // already on
  });
  it('switching off keeps the data and the trial cannot be started a second time', async () => {
    await sql((t) => t.query(`INSERT INTO job (tenant_id, reference, stage, status, current_department, source) VALUES (app_current_tenant(), $1, 'new', 'open', 'customs', 'manual')`, [`LC-${run}`]).catch(() => undefined));
    const before = Number((await sql((t) => t.query(`SELECT count(*) AS n FROM job`))).rows[0].n);
    expect((await O.post('/settings/modules/customs', { action: 'off', reason: 'testing' })).status).toBe(200);
    expect(await ent('customs')).toMatchObject({ enabled: false, status: 'off' });
    expect(Number((await sql((t) => t.query(`SELECT count(*) AS n FROM job`))).rows[0].n)).toBe(before);
    expect((await O.get('/jobs/customs-entry')).status).not.toBe(200);
    const again = await O.post('/settings/modules/customs', { action: 'trial' });
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toMatch(/already been used/);
    expect(await audits()).toContain('module.off:customs');
  });
  it('only an Owner switches modules; a Manager is refused; an unknown module is not found', async () => {
    const m = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
    expect((await m.post('/settings/modules/sales', { action: 'trial' })).status).toBe(403);
    expect((await O.post('/settings/modules/bogus', { action: 'trial' })).status).toBe(404);
  });
  it('the operator activates a module (until a date) and it is audited here and on the platform', async () => {
    const r = await opPost(`/operator/companies/${T}/modules/customs`, { action: 'activate', until: '2027-06-30T00:00:00Z' });
    expect(r.status).toBe(200);
    expect(await ent('customs')).toMatchObject({ enabled: true, status: 'active' });
    expect(await audits()).toContain('module.activated:customs');
    expect((await opPost(`/operator/companies/${T}/modules/customs`, { action: 'off' })).status).toBe(200);
    expect((await O.post('/settings/modules/customs', { action: 'trial' })).status).toBe(409);
  });
});

describe('warnings before a trial ends', () => {
  it('3 days, 1 day, ended and before switch-off: each once, to the Owners only', async () => {
    await sql((t) => t.query(`DELETE FROM module_warning`));
    await sql((t) => t.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled, status, starts_at, ends_at) VALUES (app_current_tenant(), 'transport', true, 'trial', $1, $2)
                              ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = true, status = 'trial', starts_at = $1, ends_at = $2`, [new Date(NOW.getTime() - 11 * 86_400_000), new Date(NOW.getTime() + 2.5 * 86_400_000)]));
    sent.length = 0;
    expect(await sendModuleWarnings(db, NOW, mail, 168)).toMatchObject({ trial_3d: 1, trial_1d: 0 });
    expect(await sendModuleWarnings(db, NOW, mail, 168)).toMatchObject({ trial_3d: 0 }); // once
    const later = new Date(NOW.getTime() + 2 * 86_400_000);
    expect(await sendModuleWarnings(db, later, mail, 168)).toMatchObject({ trial_1d: 1 });
    const ended = new Date(NOW.getTime() + 3 * 86_400_000);
    expect(await sendModuleWarnings(db, ended, mail, 168)).toMatchObject({ trial_ended: 1 });
    const last = new Date(NOW.getTime() + 2.5 * 86_400_000 + 7 * 86_400_000 - 40 * 3_600_000);
    expect(await sendModuleWarnings(db, last, mail, 168)).toMatchObject({ grace_ending: 1 });
    expect(sent.map((s) => s.subject)).toEqual(expect.arrayContaining(['Transport trial ends in 3 days', 'Transport trial ends tomorrow', 'Transport trial has ended']));
    expect(new Set(sent.map((s) => s.to)).size).toBe(1);
    expect(await sendModuleWarnings(db, NOW, null)).toMatchObject({ trial_3d: 0 }); // no mailer, nothing sent
  });
  it('after the grace period the module is off: one last mail says so, then nothing more is sent', async () => {
    const gone = new Date(NOW.getTime() + 30 * 86_400_000);
    sent.length = 0;
    await sendModuleWarnings(db, gone, mail, 168);
    expect(sent.map((x) => x.subject)).toEqual(['Transport has switched off']);
    sent.length = 0;
    await sendModuleWarnings(db, gone, mail, 168);
    expect(sent).toEqual([]);
  });
});

describe('roles tied to a department that is not licensed', () => {
  it('a Customs declarant or a Sales role cannot be invited while that module is off; once it is on they can', async () => {
    await sql((t) => t.query(`UPDATE tenant_entitlement SET enabled = false, status = 'off' WHERE module IN ('customs', 'sales')`));
    const r = await O.post('/team/invites', { email: `d.${run}@x.test`, role: 'customs_declarant' });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Customs module, which isn't active/);
    expect((await O.post('/team/invites', { email: `s.${run}@x.test`, role: 'sales_manager' })).status).toBe(409);
    expect((await O.post('/team/invites', { email: `v.${run}@x.test`, role: 'viewer' })).status).toBe(201);
    const roles = (await O.get('/team')).body.roles as Array<{ role: string; licensed: boolean }>;
    expect(roles.find((x) => x.role === 'customs_declarant')!.licensed).toBe(false);
    expect(roles.find((x) => x.role === 'viewer')!.licensed).toBe(true);
    const staff = await newUser(db, T, 'viewer');
    expect((await O.req('PATCH', `/team/users/${staff.id}`, { role: 'finance' })).status).toBe(409);
    await opPost(`/operator/companies/${T}/modules/customs`, { action: 'activate' });
    expect((await O.post('/team/invites', { email: `d2.${run}@x.test`, role: 'customs_declarant' })).status).toBe(201);
  });
});

describe('model cost is charged to the module its work was for', () => {
  it('names map to modules, an unknown name is Core, and the operator sees the cost per module', async () => {
    expect(['hs-suggestion', 'declaration-draft', 'translate-goods', 'generate goods_arabic'].map(moduleOfTask)).toEqual(['customs', 'customs', 'customs', 'customs']);
    expect(['supplier-invoice-scan', 'structure supplier_invoice', 'invoice-line-match'].map(moduleOfTask)).toEqual(['accounts', 'accounts', 'accounts']);
    expect(moduleOfTask('partner-quote')).toBe('sales');
    expect(['classify', 'structure-digital', 'vision-read', 'alex-tool-choice', 'something new', ''].map(moduleOfTask)).toEqual(Array(6).fill('core'));
    installUsageSink(db);
    await runWithUsage({ tenantId: T }, async () => {
      await tracked('hs-suggestion', () => recordUsage({ tenantId: T, task: 'hs-suggestion', model: 'claude-sonnet-5-5', inputTokens: 1000, outputTokens: 100, status: 200, at: NOW }));
      await recordUsage({ tenantId: T, task: 'classify', model: 'claude-haiku-5-5', inputTokens: 1000, outputTokens: 100, status: 200, at: NOW });
      await recordUsage({ tenantId: T, task: 'partner-quote', module: 'sales', model: 'claude-haiku-5-5', inputTokens: 1000, outputTokens: 100, status: 200, at: NOW });
    });
    const u = (await OP.get(`/operator/companies/${T}/usage`)).body.model_cost_by_module as Array<{ module: string; calls: number; cost: number }>;
    expect(u.map((x) => [x.module, x.calls]).sort()).toEqual([['core', 1], ['customs', 1], ['sales', 1]]);
    expect(u.find((x) => x.module === 'customs')!.cost).toBeGreaterThan(u.find((x) => x.module === 'core')!.cost);
    setUsageSink(null);
  });
});

describe('a module switched off: the Owner is told and the people it affects are flagged', () => {
  it('the Owners get a task naming who is affected, each affected person gets one, the Team screen flags them, and switching it back on clears the flag', async () => {
    const t2 = await newTenant(db, 'OffNotice');
    const sql2 = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, t2, fn);
    await sql2((t) => t.query(`UPDATE tenant_entitlement SET enabled = (module IN ('customs', 'sales')), status = CASE WHEN module IN ('customs', 'sales') THEN 'active' ELSE 'off' END`));
    const ownerU = await newUser(db, t2, 'owner'), declU = await newUser(db, t2, 'customs_declarant', { department: 'customs' }), salesU = await newUser(db, t2, 'sales_manager');
    const owner = await new Client(api.base).signIn(ownerU.email);
    expect((await owner.get('/team')).body.users.every((u: { needs_modules: unknown[] }) => u.needs_modules.length === 0)).toBe(true);
    expect((await owner.post('/settings/modules/customs', { action: 'off' })).status).toBe(200);
    const tasks = (await sql2((t) => t.query(`SELECT user_id, title, detail FROM user_task WHERE title LIKE 'Customs is switched off%'`))).rows;
    const forOwner = tasks.find((x) => x.user_id === ownerU.id)!;
    expect(forOwner.title).toBe('Customs is switched off');
    expect(forOwner.detail).toMatch(/1 person has work that belongs to Customs/);
    expect(forOwner.detail).toMatch(/Customs declarant/);
    expect(forOwner.detail).toMatch(/Nothing was deleted/);
    expect(tasks.find((x) => x.user_id === declU.id)!.title).toBe('Customs is switched off for your company');
    expect(tasks.some((x) => x.user_id === salesU.id)).toBe(false); // Sales is still on
    const team = (await owner.get('/team')).body.users as Array<{ id: string; needs_modules: Array<{ module: string }> }>;
    expect(team.find((u) => u.id === declU.id)!.needs_modules).toEqual([{ module: 'customs', label: 'Customs' }]);
    expect(team.find((u) => u.id === salesU.id)!.needs_modules).toEqual([]);
    expect(team.find((u) => u.id === ownerU.id)!.needs_modules).toEqual([]);
    // nobody is deactivated and the data is kept
    expect((await sql2((t) => t.query(`SELECT count(*)::int AS n FROM app_user WHERE status = 'active'`))).rows[0].n).toBe(3);
    await sql2((t) => t.query(`UPDATE tenant_entitlement SET enabled = true, status = 'active' WHERE module = 'customs'`));
    expect(((await owner.get('/team')).body.users as Array<{ needs_modules: unknown[] }>).every((u) => u.needs_modules.length === 0)).toBe(true);
  });
  it('a module that runs out (its grace period over) does the same, once', async () => {
    const t3 = await newTenant(db, 'RunOut');
    const sql3 = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, t3, fn);
    await sql3((t) => t.query(`UPDATE tenant_entitlement SET enabled = (module = 'accounts'), status = CASE WHEN module = 'accounts' THEN 'trial' ELSE 'off' END, ends_at = CASE WHEN module = 'accounts' THEN $1::timestamptz END`, [new Date(NOW.getTime() - 9 * 86_400_000)]));
    const ownerU = await newUser(db, t3, 'owner'); const fin = await newUser(db, t3, 'finance');
    sent.length = 0;
    const r = await sendModuleWarnings(db, NOW, mail, 168);
    expect(r.off).toBeGreaterThanOrEqual(1);
    expect(sent.map((s) => s.subject)).toContain('Accounts has switched off');
    const tk = (await sql3((t) => t.query(`SELECT user_id, title FROM user_task WHERE title LIKE 'Accounts is switched off%'`))).rows;
    expect(tk.map((x) => x.user_id).sort()).toEqual([ownerU.id, fin.id].sort());
    const again = await sendModuleWarnings(db, NOW, mail, 168);
    expect(again.off).toBe(0);
  });
});
