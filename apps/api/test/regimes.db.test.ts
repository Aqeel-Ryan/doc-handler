import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { customsTick, enableCountry, saveProfile } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** Regimes and GCC specifics: transit and free-zone entry carry no import duty; GCC-origin goods are duty-free only with a GCC certificate of origin and direct shipment; nothing is invented. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const SIG = { requiredKnown: true, received: 1, total: 1, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [], facts: { 'commercial.total_amount': '1000', 'commercial.currency': 'BHD' }, containers: [] } as never;
const line = (o: Record<string, unknown> = {}) => ({ description_en: 'Floor tiles', description_ar: null, hs_code: '690721000001', origin_country: 'AE', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [], ...o });
const valuation = { incoterm: 'CIF', currency: 'BHD', freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null, origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null };

async function newJob(o: { direction?: string; origin_port?: string; free_zone?: boolean; transit?: boolean } = {}) {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'AE', destination_country: 'BH', commodity: 'Tiles' })).body.id as string;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, is_free_zone, transit_through_country) VALUES (app_current_tenant(), $1, 'import', 'FCL', $2, $3) RETURNING id`, [`RG-${randomUUID().slice(0, 8)}`, !!o.free_zone, !!o.transit])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = 'BHKBS', origin_port = $3 WHERE id = $1`, [jobId, shipment, o.origin_port ?? 'AEJEA']));
  await D.req('PUT', `/jobs/${jobId}/declaration/valuation`, valuation);
  await D.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
  return { jobId, shipment };
}
const tick = (jobId: string) => sql((t) => customsTick(t, jobId, SIG, null, new Date()));
const est = async (jobId: string) => (await O.get(`/jobs/${jobId}/declaration/lines`)).body;
const kind = (jobId: string) => sql(async (t) => (await t.query(`SELECT kind, kind_manual FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]);
const check = async (jobId: string, rule: string, subject = '') => (await est(jobId)).checks.find((x: { rule_id: string; subject_key: string }) => x.rule_id === rule && x.subject_key === subject);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Regimes'); api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  D = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs' })).email);
  await sql(async (t) => {
    await enableCountry(t, 'user:test', 'BH');
    await saveProfile(t, 'user:test', 'BH', { customs_currency: { value: 'BHD', source: 'test', as_of: '2026-11-28' } }, null);
    await importTariff(t, 'test', { country: 'BH', name: `BH ${run}`, source: 'test', effectiveFrom: '2026-01-01', audit: false, text: `code,description_en,duty_percent\n690721000001,Ceramic floor tiles ${run},5\n` });
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('regimes', () => {
  it('a free-zone shipment is a free-zone entry: no import duty estimate (scenario 3); the zone must be named', async () => {
    const j = await newJob({ free_zone: true });
    await tick(j.jobId);
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line()] }); // the checks are worked out again (the worker does it every minute)
    expect((await kind(j.jobId)).kind).toBe('free_zone_entry');
    const e = (await est(j.jobId)).estimate;
    expect(e).toMatchObject({ noDutyBecause: 'free_zone_entry', duty: null, vat: null });
    expect(e.notes.join(' ')).toMatch(/No import duty estimate: this is a free zone entry declaration/);
    expect((await check(j.jobId, 'CUSTOMS.regime.zone')).status).toBe('fail');
    await D.req('PUT', `/jobs/${j.jobId}/declaration/header`, { manifest_no: null, rotation_no: null, arrival_date: null, zone_name: 'Khalifa Industrial Zone' });
    expect((await check(j.jobId, 'CUSTOMS.regime.zone')).status).toBe('pass');
  });

  it('goods passing through are in transit: never import duty (scenario 5); a regime a person chose is not changed back', async () => {
    const j = await newJob({ transit: true });
    await tick(j.jobId);
    expect((await kind(j.jobId)).kind).toBe('transit');
    expect((await est(j.jobId)).estimate).toMatchObject({ noDutyBecause: 'transit', duty: null });
    expect((await D.post(`/jobs/${j.jobId}/declaration/kind`, { kind: 'import' })).status).toBe(200);
    await tick(j.jobId);
    expect(await kind(j.jobId)).toMatchObject({ kind: 'import', kind_manual: true });
    expect((await est(j.jobId)).estimate.duty).not.toBeNull();
  });

  it('temporary admission carries no duty and needs the date the goods must leave again', async () => {
    const j = await newJob();
    await D.post(`/jobs/${j.jobId}/declaration/kind`, { kind: 'temporary_admission' });
    expect((await est(j.jobId)).estimate.noDutyBecause).toBe('temporary_admission');
    expect((await check(j.jobId, 'CUSTOMS.regime.admission')).status).toBe('fail');
    await D.req('PUT', `/jobs/${j.jobId}/declaration/header`, { manifest_no: null, rotation_no: null, arrival_date: null, admission_until: '2027-03-31' });
    expect((await check(j.jobId, 'CUSTOMS.regime.admission')).status).toBe('pass');
  });

  it('the documents a regime needs are the company’s own template, empty by default', async () => {
    const j = await newJob();
    expect((await est(j.jobId)).checks.filter((c: { rule_id: string }) => c.rule_id === 'CUSTOMS.docs.required')).toHaveLength(0);
    await sql(async (t) => { const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'BH' AND region = '' ORDER BY version DESC LIMIT 1`)).rows[0].fields; await saveProfile(t, 'user:test', 'BH', { ...p, required_documents_import: { value: ['Commercial invoice', 'Packing list', 'Phantom paper'], source: 'test', as_of: '2026-11-28' } }, null); });
    await addDocument(db, T, j.shipment, 'commercial_invoice', { 'refs.invoice_no': ['I-1', 'reference'] });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line()] });
    expect((await check(j.jobId, 'CUSTOMS.docs.required', 'Commercial invoice')).status).toBe('pass');
    expect((await check(j.jobId, 'CUSTOMS.docs.required', 'Packing list')).status).toBe('fail');
    expect((await check(j.jobId, 'CUSTOMS.docs.required', 'Phantom paper')).status).toBe('na');
  });
});

describe('GCC origin', () => {
  it('with a GCC certificate of origin and direct shipment the line is duty-free; without the certificate it pays duty and a finding says why (scenario 4)', async () => {
    const without = await newJob();
    const full = (await est(without.jobId)).estimate;
    expect(full.lines[0]).toMatchObject({ dutyPercent: 5, exempt: null });
    expect(full.duty).toBe(50);
    expect((await check(without.jobId, 'CUSTOMS.origin.gcc_certificate', 'origin:AE')).status).toBe('fail');
    const withCoo = await newJob();
    await addDocument(db, T, withCoo.shipment, 'certificate_of_origin', { 'commercial.country_of_origin': ['United Arab Emirates', 'text'] });
    await D.req('PUT', `/jobs/${withCoo.jobId}/declaration/lines`, { lines: [line()] });
    const e = (await est(withCoo.jobId)).estimate;
    expect(e.lines[0].exempt).toMatch(/GCC origin \(AE\) with a GCC certificate of origin, shipped directly from AE/);
    expect(e).toMatchObject({ duty: 0 });
    expect((await check(withCoo.jobId, 'CUSTOMS.origin.gcc_certificate', 'origin:AE')).status).toBe('pass');
    expect((await check(withCoo.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).status).toBe('pass');
  });

  it('not shipped directly from the origin country, or a port that cannot be read: the exemption is not applied', async () => {
    const via = await newJob({ origin_port: 'CNSHA' });
    await addDocument(db, T, via.shipment, 'certificate_of_origin', { 'commercial.country_of_origin': ['United Arab Emirates', 'text'] });
    await D.req('PUT', `/jobs/${via.jobId}/declaration/lines`, { lines: [line()] });
    expect((await est(via.jobId)).estimate.lines[0].exempt).toBeNull();
    expect((await check(via.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).status).toBe('fail');
    const unknown = await newJob({ origin_port: 'Jebel Ali' });
    await addDocument(db, T, unknown.shipment, 'certificate_of_origin', { 'commercial.country_of_origin': ['United Arab Emirates', 'text'] });
    await D.req('PUT', `/jobs/${unknown.jobId}/declaration/lines`, { lines: [line()] });
    expect((await est(unknown.jobId)).estimate.lines[0].exempt).toBeNull();
    expect((await check(unknown.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).status).toBe('na');
  });

  it('goods first entered in another GCC state: with no rule entered nothing is assumed; with the Owner’s rule and the proof they are treated as duty paid', async () => {
    const j = await newJob({ origin_port: 'CNSHA' });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line({ origin_country: 'CN', duty_paid_in: 'AE', duty_paid_proof: 'Dubai declaration D-123' })] });
    expect((await est(j.jobId)).estimate.lines[0].exempt).toBeNull();
    const c = await check(j.jobId, 'CUSTOMS.origin.duty_paid_elsewhere', 'line:1');
    expect(c.status).toBe('fail');
    expect(c.detail).toMatch(/No rule is entered/);
    await sql(async (t) => { const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'BH' AND region = '' ORDER BY version DESC LIMIT 1`)).rows[0].fields; await saveProfile(t, 'user:test', 'BH', { ...p, gcc_duty_paid_rule_text: { value: 'Duty paid on first entry in a GCC state is not paid again (circular 4/2026, test)', source: 'test', as_of: '2026-11-28' } }, null); });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line({ origin_country: 'CN', duty_paid_in: 'AE', duty_paid_proof: 'Dubai declaration D-123' })] });
    expect((await est(j.jobId)).estimate.lines[0].exempt).toMatch(/duty was already paid on first entry in AE \(Dubai declaration D-123\); your rule: Duty paid on first entry/);
    const noProof = await newJob({ origin_port: 'CNSHA' });
    await D.req('PUT', `/jobs/${noProof.jobId}/declaration/lines`, { lines: [line({ origin_country: 'CN', duty_paid_in: 'AE' })] });
    expect((await est(noProof.jobId)).estimate.lines[0].exempt).toBeNull();
  });
});
