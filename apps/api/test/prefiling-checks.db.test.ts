import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { enableCountry, saveProfile } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** The pre-filing checks: each is pass / fail / not applicable with the value seen and the documents it looked at; failures are graded problems; the deadline raises a task. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const line = (o: Record<string, unknown> = {}) => ({ description_en: 'Tiles', description_ar: null, hs_code: '690721000001', origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [], ...o });

async function newJob(port: string, country: string, customer = 'Argus') {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: customer, customer_email: 'buyer@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: country, commodity: 'Tiles' })).body.id as string;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`PF-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = $3 WHERE id = $1`, [jobId, shipment, port]));
  return { jobId, shipment };
}
const checks = async (jobId: string) => (await O.get(`/jobs/${jobId}/declaration/lines`)).body.checks as Array<{ rule_id: string; subject_key: string; status: string; severity: string; detail: string; seen: Record<string, unknown>; documents: Array<{ documentId: string }> }>;
const check = async (jobId: string, rule: string, subject = '') => (await checks(jobId)).find((c) => c.rule_id === rule && c.subject_key === subject);
const save = (jobId: string, lines: unknown[]) => O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines });

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Prefiling');
  api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner', { email: `owner.${run}@us.example` })).email);
  await sql(async (t) => {
    for (const c of ['SA', 'OM']) await enableCountry(t, 'user:test', c);
    await importTariff(t, 'test', { country: 'SA', name: `SA ${run}`, source: 'test tariff', effectiveFrom: '2026-01-01', audit: false, text: 'code,description_en,duty_percent,permit_authority,prohibited,restricted,duty_specific_amount,duty_specific_currency,duty_specific_unit\n690721000001,Ceramic floor tiles,5,,,,,,\n380891000001,Pesticide,5,Ministry of Environment,,yes,,,\n930120000001,Rocket launchers,0,,yes,,,,\n220300000001,Beer,,,,,12,SAR,litre\n' });
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('documents against each other', () => {
  it('a weight mismatch between the packing list and the bill of lading is a finding that links both documents; matching weights pass', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    const pl = await addDocument(db, T, shipment, 'packing_list', { 'cargo.gross_weight_kg': ['1000 KGS', 'weight_kg'], 'cargo.package_count': ['10', 'integer'] });
    const bl = await addDocument(db, T, shipment, 'final_bill_of_lading', { 'cargo.gross_weight_kg': ['1200 KGS', 'weight_kg'], 'cargo.package_count': ['10', 'integer'] });
    await save(jobId, [line()]);
    const w = (await check(jobId, 'CUSTOMS.docs.gross_weight'))!;
    expect(w).toMatchObject({ status: 'fail', severity: 'high' });
    expect(w.seen).toEqual({ 'Packing list': 1000, 'Bill of lading': 1200 });
    expect(w.documents.map((d) => d.documentId).sort()).toEqual([pl.documentId, bl.documentId].sort());
    expect((await check(jobId, 'CUSTOMS.docs.packages'))!.status).toBe('pass');
    const f = await sql(async (t) => (await t.query(`SELECT severity, state FROM finding WHERE shipment_id = $1 AND rule_id = 'CUSTOMS.docs.gross_weight'`, [shipment])).rows);
    expect(f).toEqual([{ severity: 'warning', state: 'open' }]);
    // the shipment's file page reads this problem like any other: evidence is the list of documents it looked at
    const page = await O.get(`/shipments/${shipment}`);
    expect(page.status).toBe(200);
    const mine = JSON.stringify(page.body).includes('CUSTOMS.docs.gross_weight');
    expect(mine).toBe(true);
    const ev = await sql(async (t) => (await t.query(`SELECT evidence FROM finding WHERE shipment_id = $1 AND rule_id = 'CUSTOMS.docs.gross_weight'`, [shipment])).rows[0].evidence);
    expect(Array.isArray(ev)).toBe(true);
    expect(ev.map((e: { documentId: string }) => e.documentId).sort()).toEqual([pl.documentId, bl.documentId].sort());
  });

  it('with only one of the two documents the check is not applicable, not passed', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await addDocument(db, T, shipment, 'packing_list', { 'cargo.gross_weight_kg': ['1000 KGS', 'weight_kg'] });
    await save(jobId, [line()]);
    expect((await check(jobId, 'CUSTOMS.docs.gross_weight'))!.status).toBe('na');
  });

  it('the lines must add up to the invoice total', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await addDocument(db, T, shipment, 'commercial_invoice', { 'commercial.total_amount': ['2,500.00', 'money'], 'commercial.currency': ['USD', 'text'] });
    await save(jobId, [line(), line({ value: 1000 })]);
    const c = (await check(jobId, 'CUSTOMS.docs.invoice_total'))!;
    expect(c).toMatchObject({ status: 'fail' });
    expect(c.seen).toEqual({ invoice_total: 2500, lines_total: 2000 });
    await save(jobId, [line({ value: 1500 }), line({ value: 1000 })]);
    expect((await check(jobId, 'CUSTOMS.docs.invoice_total'))!.status).toBe('pass');
  });
});

describe('codes, permits, controlled goods', () => {
  it('a code not in the tariff fails with "find the 12-digit code"; a code in it passes; a prohibited line is critical', async () => {
    const { jobId } = await newJob('SADMM', 'SA');
    await save(jobId, [line({ hs_code: '111111111111' }), line(), line({ hs_code: '930120000001' })]);
    const bad = (await check(jobId, 'CUSTOMS.code.valid', 'line:1'))!;
    expect(bad.status).toBe('fail');
    expect(bad.detail).toMatch(/Find the 12-digit code/);
    expect((await check(jobId, 'CUSTOMS.code.valid', 'line:2'))!.status).toBe('pass');
    expect((await check(jobId, 'CUSTOMS.permit.required', 'line:3'))).toMatchObject({ status: 'fail', severity: 'critical' });
  });

  it('a permit-required code without a recorded permit fails; recording the authority and reference passes', async () => {
    const { jobId } = await newJob('SADMM', 'SA');
    await save(jobId, [line({ hs_code: '380891000001' })]);
    expect((await check(jobId, 'CUSTOMS.permit.required', 'line:1'))).toMatchObject({ status: 'fail', severity: 'high' });
    await save(jobId, [line({ hs_code: '380891000001', permits: [{ authority: 'Ministry of Environment', reference: 'PE-2026-114' }] })]);
    expect((await check(jobId, 'CUSTOMS.permit.required', 'line:1'))!.status).toBe('pass');
    expect((await save(jobId, [line({ permits: [{ authority: 'X', reference: '' }] })])).status).toBe(400);
  });

  it('with no dual-use list entered nothing is flagged; with one, a matching code fails', async () => {
    const { jobId } = await newJob('SADMM', 'SA');
    await save(jobId, [line()]);
    expect((await check(jobId, 'CUSTOMS.controlled', 'line:1'))!.status).toBe('na');
    await sql(async (t) => {
      const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'SA' ORDER BY version DESC LIMIT 1`)).rows[0].fields;
      await saveProfile(t, 'user:test', 'SA', { ...p, controlled_code_prefixes: { value: ['6907'], source: 'Authority list (test)', as_of: '2026-11-27' } }, null);
    });
    await save(jobId, [line()]);
    expect((await check(jobId, 'CUSTOMS.controlled', 'line:1'))).toMatchObject({ status: 'fail', severity: 'high' });
  });

  it('a country with no tariff loaded says no rule is configured: the code check is not applicable and no rate is guessed', async () => {
    const { jobId } = await newJob('OMSLL', 'OM');
    await save(jobId, [line()]);
    const c = (await check(jobId, 'CUSTOMS.code.valid', 'line:1'))!;
    expect(c.status).toBe('na');
    expect(c.detail).toMatch(/no rule configured, no rate is guessed/);
  });
});

describe('origin', () => {
  it('GCC-origin goods into a GCC country without a GCC certificate of origin are a finding; with one they pass; a different country on the certificate is a mismatch', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await save(jobId, [line({ origin_country: 'KW' })]);
    expect((await check(jobId, 'CUSTOMS.origin.gcc_certificate', 'origin:KW'))).toMatchObject({ status: 'fail', severity: 'high' });
    const coo = await addDocument(db, T, shipment, 'certificate_of_origin', { 'commercial.country_of_origin': ['Kuwait', 'text'] });
    await save(jobId, [line({ origin_country: 'KW' })]);
    expect((await check(jobId, 'CUSTOMS.origin.gcc_certificate', 'origin:KW'))!.status).toBe('pass');
    expect((await check(jobId, 'CUSTOMS.origin.certificate', 'origin:KW'))).toMatchObject({ status: 'pass', documents: [{ documentId: coo.documentId }] });
    await save(jobId, [line({ origin_country: 'CN' })]);
    expect((await check(jobId, 'CUSTOMS.origin.certificate', 'origin:CN'))).toMatchObject({ status: 'fail' });
  });
});

describe('sanctions, value sanity, deadline', () => {
  it('an open sanctions hit on the file is a critical failure of the check', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await save(jobId, [line()]);
    expect((await check(jobId, 'CUSTOMS.sanctions'))!.status).toBe('pass');
    await sql(async (t) => {
      const scr = (await t.query(`INSERT INTO sanction_screening (tenant_id, shipment_id, parties_hash, subjects, lists, threshold, result, screened_by) VALUES (app_current_tenant(), $1, $2, '[]', '[]', 0.85, 'hit', 'test') RETURNING id`, [shipment, 'a'.repeat(64)])).rows[0].id;
      await t.query(`INSERT INTO sanction_hit (tenant_id, shipment_id, screening_id, fingerprint, subject_role, subject_name, list_name, list_version, list_date, entry_ref, entry_name, matched_on, matched_text, score, status) VALUES (app_current_tenant(), $1, $2, $3, 'consignee', 'X', 'L', '1', '2026-01-01', 'e', 'X', 'name', 'x', 0.99, 'open')`, [shipment, scr, 'f'.repeat(64)]);
    });
    await save(jobId, [line()]);
    expect((await check(jobId, 'CUSTOMS.sanctions'))).toMatchObject({ status: 'fail', severity: 'critical' });
  });

  it('value per kg far from this customer’s history for the same code is a warning; with fewer than three earlier lines it is not applicable', async () => {
    const customer = `Sanity ${run}`;
    const { jobId } = await newJob('SADMM', 'SA', customer);
    await save(jobId, [line()]);
    expect((await check(jobId, 'CUSTOMS.value.sanity', 'line:1'))!.status).toBe('na');
    for (let i = 0; i < 3; i++) {
      const other = await newJob('SADMM', 'SA', customer);
      await sql((t) => t.query(`INSERT INTO declaration_line (tenant_id, job_id, line_no, hs_code, value, net_weight_kg, updated_by) VALUES (app_current_tenant(), $1, 1, '690721000001', 1000, 500, 'test')`, [other.jobId])); // 2 per kg
    }
    await save(jobId, [line()]); // 2 per kg: normal
    expect((await check(jobId, 'CUSTOMS.value.sanity', 'line:1'))!.status).toBe('pass');
    await save(jobId, [line({ value: 100000 })]); // 200 per kg
    expect((await check(jobId, 'CUSTOMS.value.sanity', 'line:1'))).toMatchObject({ status: 'fail', severity: 'medium' });
  });

  it('Saudi import with the arrival in 30 hours and a 48-hour rule: the deadline has passed, a critical failure and a task for the owner and the Owners', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', now() + interval '30 hours', 'UTC')`, [shipment]));
    await save(jobId, [line()]);
    const c = (await check(jobId, 'CUSTOMS.deadline.prefiling'))!;
    expect(c).toMatchObject({ status: 'fail', severity: 'critical' });
    expect(c.detail).toMatch(/deadline passed/);
    const tasks = await sql(async (t) => (await t.query(`SELECT title, link FROM user_task WHERE link = $1 AND status = 'open'`, [`/jobs/${jobId}`])).rows);
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks[0].title).toMatch(/pre-filing deadline has passed/);
    // never twice while the same one is still open
    await save(jobId, [line()]);
    expect((await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_task WHERE link = $1 AND status = 'open'`, [`/jobs/${jobId}`])).rows[0].n))).toBe(tasks.length);
  });

  it('an arrival far enough away passes; a country with no pre-filing hours says not applicable', async () => {
    const far = await newJob('SADMM', 'SA');
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', now() + interval '10 days', 'UTC')`, [far.shipment]));
    await save(far.jobId, [line()]);
    expect((await check(far.jobId, 'CUSTOMS.deadline.prefiling'))!.status).toBe('pass');
    const kw = await newJob('OMSLL', 'OM');
    await save(kw.jobId, [line()]);
    expect((await check(kw.jobId, 'CUSTOMS.deadline.prefiling'))!.status).toBe('na');
  });
});

describe('specific duty and the trader number', () => {
  it('a specific-duty line is left out of the total with the note on the line, never counted as zero', async () => {
    const { jobId } = await newJob('SADMM', 'SA');
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { incoterm: 'CIF', currency: 'SAR', freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null, origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null });
    await save(jobId, [line(), line({ hs_code: '220300000001', description_en: 'Beer' })]);
    const e = (await O.get(`/jobs/${jobId}/declaration/lines`)).body.estimate;
    expect(e.excludedSpecific).toEqual([2]);
    expect(e.lines[1]).toMatchObject({ duty: null, notEstimated: 'Not estimated: specific duty (SAR 12 per litre)' });
    expect(e.duty).toBe(50); // line 1 only: 1000 x 5%
    expect(e.notes).toContain('Estimate excludes 1 line with specific duty.');
  });

  it('the importer’s preferred-trader number comes from the customer’s standing instruction and says so; a typed number wins', async () => {
    const { jobId } = await newJob('SADMM', 'SA', `Trader ${run}`);
    await O.req('PUT', `/jobs/${jobId}/customer-customs/instructions`, { text: '', rules: [{ kind: 'aeo', value: true, number: 'AEO-12345' }] });
    const h = (await O.get(`/jobs/${jobId}/declaration/lines`)).body.header;
    expect(h).toMatchObject({ trader_no: 'AEO-12345', trader_source: "the customer's standing instructions, version 1" });
    await O.req('PUT', `/jobs/${jobId}/declaration/header`, { manifest_no: null, rotation_no: null, arrival_date: null, trader_no: 'AEO-99' });
    expect((await O.get(`/jobs/${jobId}/declaration/lines`)).body.header).toMatchObject({ trader_no: 'AEO-99', trader_source: 'entered by a person' });
  });
});
