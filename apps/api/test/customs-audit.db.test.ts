import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { customerKey } from '@marsa/kernel';
import { auditDeclaration } from '@marsa/module-requirements';
import { customsEvalContext } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** The post-filing audit: chosen once, re-checked against the documents, a finding goes to the declarant who filed it, who confirms it or overrides it with a reason (scenario 12). */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, M: Client, D1: Client, D2: Client, d1Id: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const line = (o: Record<string, unknown> = {}) => ({ description_en: 'Floor tiles', description_ar: null, hs_code: '690721000001', origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [], ...o });

/** A declaration filed by D1 whose lines say the goods are from China and whose certificate of origin says India. */
async function filedJob(customer = `Audit Customer ${run}`, certificate = 'India') {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: customer, customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'SA', commodity: 'Tiles' })).body.id as string;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`AU-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = 'SADMM' WHERE id = $1`, [jobId, shipment]));
  await addDocument(db, T, shipment, 'certificate_of_origin', { 'commercial.country_of_origin': [certificate, 'text'] });
  await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
  await sql((t) => t.query(`UPDATE customs_declaration SET status = 'submitted', declaration_no = $2, submitted_by = $3, submitted_at = now(), prepared_by = '{}' WHERE job_id = $1`, [jobId, `D-${randomUUID().slice(0, 6)}`, `user:${d1Id}`]));
  return jobId;
}
const settings = (o: Record<string, unknown> = {}) => ({ sample_percent: 100, always_customers: [], always_origins: [], value_above: null, value_currency: null, always_codes: [], new_declarant_filings: null, ...o });

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Audit'); api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  M = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
  const u1 = await newUser(db, T, 'customs_declarant', { department: 'customs' }); d1Id = u1.id;
  D1 = await new Client(api.base).signIn(u1.email);
  D2 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs' })).email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('audit settings', () => {
  it('Owners and Managers set them; the sample is 2 to 100 percent; a declarant cannot', async () => {
    expect((await D1.req('PUT', '/customs/audit/settings', settings())).status).toBe(403);
    expect((await O.req('PUT', '/customs/audit/settings', settings({ sample_percent: 1 }))).status).toBe(400);
    expect((await O.req('PUT', '/customs/audit/settings', settings({ sample_percent: 101 }))).status).toBe(400);
    expect((await M.req('PUT', '/customs/audit/settings', settings({ sample_percent: null, always_customers: ['Argus Trading'], always_origins: ['cn'] }))).status).toBe(200);
    expect((await O.get('/customs/audit/settings')).body).toMatchObject({ sample_percent: null, always_customers: ['argus trading'], always_origins: ['CN'] });
  });
});

describe('auditing a filed declaration', () => {
  it('with nothing set it is looked at once and not audited, and never looked at again', async () => {
    await O.req('PUT', '/customs/audit/settings', settings({ sample_percent: null }));
    const j = await filedJob();
    const ctx = await sql((t) => customsEvalContext(t, j));
    const first = await sql((t) => auditDeclaration(t, j, ctx));
    expect(first).toMatchObject({ selected: false });
    expect(await sql((t) => auditDeclaration(t, j, ctx))).toBeNull();
  });

  it('a wrong origin on a filed declaration is a graded finding routed to the declarant who filed it; an override needs a reason; only that declarant or an Owner or Manager decides (scenario 12)', async () => {
    await O.req('PUT', '/customs/audit/settings', settings({ sample_percent: 100 }));
    const j = await filedJob();
    const o = await O.post(`/jobs/${j}/audit`, {});
    expect(o.body).toMatchObject({ selected: true });
    const list = (await D1.get('/customs/audit')).body;
    const mine = list.find((a: { job_id: string }) => a.job_id === j);
    expect(mine).toMatchObject({ failures: expect.any(Number), open: expect.any(Number) });
    expect(mine.open).toBeGreaterThan(0);
    expect((await D2.get('/customs/audit')).body.some((a: { job_id: string }) => a.job_id === j)).toBe(false); // not routed to them
    const detail = (await D1.get(`/customs/audit/${mine.id}`)).body;
    const wrong = detail.checks.find((c: { rule_id: string; subject_key: string }) => c.rule_id === 'CUSTOMS.origin.certificate' && c.subject_key === 'origin:CN');
    expect(wrong).toMatchObject({ status: 'fail', severity: 'high', routed_to: `user:${d1Id}`, decision: null });
    expect((await D2.get(`/customs/audit/${mine.id}`)).status).toBe(404);
    expect((await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_task WHERE user_id = $1 AND title LIKE '%the audit found%'`, [d1Id])).rows[0].n))).toBeGreaterThan(0);
    // deciding
    expect((await D1.post(`/customs/audit/checks/${wrong.id}/decide`, { decision: 'overridden', reason: ' ' })).status).toBe(400);
    expect((await D2.post(`/customs/audit/checks/${wrong.id}/decide`, { decision: 'confirmed', reason: '' })).status).toBe(403);
    expect((await D1.post(`/customs/audit/checks/${wrong.id}/decide`, { decision: 'overridden', reason: 'The certificate is for the second consignment; ours is attached' })).status).toBe(200);
    expect((await D1.post(`/customs/audit/checks/${wrong.id}/decide`, { decision: 'confirmed', reason: '' })).status).toBe(409);
    const after = (await D1.get(`/customs/audit/${mine.id}`)).body.checks.find((c: { id: string }) => c.id === wrong.id);
    expect(after).toMatchObject({ decision: 'overridden', decision_reason: expect.stringMatching(/second consignment/), decided_by: `user:${d1Id}` });
  });

  it('a filed declaration that contradicts the customer’s standing instruction in force when it was filed is a graded finding; a later version does not count against it; one that follows it passes', async () => {
    await O.req('PUT', '/customs/audit/settings', settings({ sample_percent: 100 }));
    const customer = `Instructed ${run}`;
    const mk = async (rules: unknown[], at: string) => sql(async (t) => { const v = Number((await t.query(`SELECT coalesce(max(version), 0) + 1 AS v FROM customer_instruction WHERE customer_key = $1`, [customerKey(customer)])).rows[0].v); await t.query(`INSERT INTO customer_instruction (tenant_id, customer_key, version, text, rules, created_by, created_at) VALUES (app_current_tenant(), $1, $2, 'standing', $3, 'user:t', $4)`, [customerKey(customer), v, JSON.stringify(rules), at]); return v; });
    await mk([{ kind: 'product_code', match: 'floor tiles', code: '690721000002' }, { kind: 'insurance_percent', value: 0.5 }, { kind: 'aeo', value: true, number: 'AEO-777' }], new Date(Date.now() - 86_400_000).toISOString());
    const j = await filedJob(customer, 'China');                    // filed now, with code …001, no insurance and no trader number
    await mk([{ kind: 'product_code', match: 'floor tiles', code: '690721000001' }], new Date(Date.now() + 86_400_000).toISOString()); // a LATER version that would have agreed
    expect((await O.post(`/jobs/${j}/audit`, {})).body).toMatchObject({ selected: true });
    const mine = (await D1.get('/customs/audit')).body.find((a: { job_id: string }) => a.job_id === j);
    const checks = (await D1.get(`/customs/audit/${mine.id}`)).body.checks as Array<{ rule_id: string; subject_key: string; status: string; severity: string; detail: string; routed_to: string | null; seen: Record<string, unknown> }>;
    const code = checks.find((c) => c.rule_id === 'AUDIT.instruction.product_code' && c.subject_key === 'line:1')!;
    expect(code).toMatchObject({ status: 'fail', severity: 'high', routed_to: `user:${d1Id}` });
    expect(code.detail).toMatch(/version 1, in force when this was filed\) fixes 690721000002/);
    expect(code.seen).toMatchObject({ instruction_version: 1, instructed: '690721000002', declared: '690721000001' });
    expect(checks.find((c) => c.rule_id === 'AUDIT.instruction.insurance')).toMatchObject({ status: 'fail' });
    expect(checks.find((c) => c.rule_id === 'AUDIT.instruction.trader')).toMatchObject({ status: 'fail' });
    // a declaration that follows its instruction passes
    const customer2 = `Followed ${run}`;
    await sql(async (t) => t.query(`INSERT INTO customer_instruction (tenant_id, customer_key, version, text, rules, created_by, created_at) VALUES (app_current_tenant(), $1, 1, 'standing', $2, 'user:t', now() - interval '1 day')`, [customerKey(customer2), JSON.stringify([{ kind: 'product_code', match: 'floor tiles', code: '690721000001' }])]));
    const k = await filedJob(customer2, 'China');
    await O.post(`/jobs/${k}/audit`, {});
    const mine2 = (await D1.get('/customs/audit')).body.find((a: { job_id: string }) => a.job_id === k) ?? (await sql(async (t) => ({ id: (await t.query(`SELECT id FROM declaration_audit WHERE job_id = $1`, [k])).rows[0].id })));
    expect(((await D1.get(`/customs/audit/${mine2.id}`)).body.checks as Array<{ rule_id: string; status: string }>).find((c) => c.rule_id === 'AUDIT.instruction.product_code')!.status).toBe('pass');
  });

  it('a manager can decide a finding that went to someone else; confirming needs no reason', async () => {
    const j = await filedJob();
    await O.post(`/jobs/${j}/audit`, {});
    const mine = (await M.get('/customs/audit?all=1')).body.find((a: { job_id: string }) => a.job_id === j);
    const c = (await M.get(`/customs/audit/${mine.id}`)).body.checks.find((x: { status: string }) => x.status === 'fail');
    expect((await M.post(`/customs/audit/checks/${c.id}/decide`, { decision: 'confirmed', reason: '' })).status).toBe(200);
  });

  it('the audit also checks what only an audit sees: the code against what was confirmed for the customer’s product', async () => {
    const customer = `Library Customer ${run}`;
    await sql((t) => t.query(`INSERT INTO customer_product (tenant_id, customer_key, description_key, description_en, hs_code, confirmed_by) VALUES (app_current_tenant(), $1, $2, 'Floor tiles', '690722000000', 'user:test')`, [customer.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), 'floor tiles']));
    const j = await filedJob(customer, 'China');
    await O.post(`/jobs/${j}/audit`, {});
    const mine = (await O.get('/customs/audit?all=1')).body.find((a: { job_id: string }) => a.job_id === j);
    const c = (await O.get(`/customs/audit/${mine.id}`)).body.checks.find((x: { rule_id: string }) => x.rule_id === 'AUDIT.code.matches_library');
    expect(c).toMatchObject({ status: 'fail', severity: 'high' });
    expect(c.detail).toMatch(/690722000000/);
  });
});

describe('the dashboard and the customer pack', () => {
  it('counts what was audited and the findings by severity, declarant, customer and check; the same mistake twice for one customer is "recurring"', async () => {
    const customer = `Recurring ${run}`;
    await filedJob(customer); await filedJob(customer);
    for (const a of (await O.get('/customs/audit?all=1')).body) void a;
    const jobs = await sql(async (t) => (await t.query(`SELECT j.id FROM job j WHERE j.customer_name = $1`, [customer])).rows.map((r) => r.id as string));
    for (const id of jobs) await O.post(`/jobs/${id}/audit`, {});
    const dr = await O.get('/customs/audit/dashboard');
    expect(dr.status, JSON.stringify(dr.body)).toBe(200);
    const d = dr.body;
    expect(d.audited).toBeGreaterThanOrEqual(2);
    expect(d.by_severity.map((x: { k: string }) => x.k)).toContain('high');
    expect(d.by_customer.map((x: { k: string }) => x.k)).toContain(customer);
    expect(d.by_check.map((x: { k: string }) => x.k)).toContain('CUSTOMS.origin.certificate');
    expect(d.recurring_by_customer.some((r: { rule_id: string; customer_name: string; n: number }) => r.rule_id === 'CUSTOMS.origin.certificate' && r.customer_name === customer && r.n >= 2)).toBe(true);
    expect((await D1.get('/customs/audit/dashboard')).status).toBe(403);
  });

  it('a customer’s audit pack lists every check of its audited declarations, as rows and as a CSV', async () => {
    const customer = `Recurring ${run}`;
    const p = (await O.get(`/customs/audit/pack?customer=${encodeURIComponent(customer)}`)).body;
    expect(p.rows[0]).toEqual(['job', 'declaration', 'audited', 'check', 'subject', 'result', 'grade', 'title', 'detail', 'decision', 'reason']);
    expect(p.rows.length).toBeGreaterThan(2);
    const csv = await O.getRaw(`/customs/audit/pack.csv?customer=${encodeURIComponent(customer)}`);
    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain('CUSTOMS.origin.certificate');
    // the AI decision trail of the audited declarations is part of the pack
    await sql(async (t) => {
      const jid = (await t.query(`SELECT a.job_id FROM declaration_audit a WHERE a.customer_key = $1 AND a.selected LIMIT 1`, [customerKey(customer)])).rows[0].job_id as string;
      const { recordSuggestion, decideSuggestion } = await import('@marsa/kernel');
      await recordSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: `audit-${run}`, jobId: jid, source: 'rules', promptVersion: 'tariff-match-1', model: null, inputRefs: { job_id: jid }, output: { code12: '690721000001' }, certainty: 'high' });
      await decideSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: `audit-${run}`, decision: 'accepted', by: `user:${d1Id}` });
    });
    const p2 = (await O.get(`/customs/audit/pack?customer=${encodeURIComponent(customer)}`)).body;
    expect(p.trail[0]).toEqual(['job', 'ai kind', 'suggested by', 'model', 'prompt', 'certainty', 'suggestion', 'decision', 'decided by', 'decided at', 'reason', 'recording']);
    const t = p2.trail.filter((r: string[]) => r[1] === 'tariff_code');
    expect(t.length).toBeGreaterThan(0);
    const decided = t.find((r: string[]) => r[7] === 'accepted');
    expect(decided![2]).toBe('rules');
    expect(decided![8]).toBeTruthy(); // by whom (a name, not an id)
    expect(decided![8]).not.toMatch(/^user:/);
    expect((await (await O.getRaw(`/customs/audit/pack.csv?customer=${encodeURIComponent(customer)}`)).text())).toContain('"ai kind"');
    expect((await D1.get(`/customs/audit/pack?customer=x`)).status).toBe(403);
  });
});
