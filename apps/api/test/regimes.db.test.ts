import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { customsTick, enableCountry, reExportTick, saveProfile } from '@marsa/module-workflow';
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

async function newJob(o: { direction?: string; origin_port?: string; free_zone?: boolean; transit?: boolean; mode?: string } = {}) {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'AE', destination_country: 'BH', commodity: 'Tiles' })).body.id as string;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, is_free_zone, transit_through_country) VALUES (app_current_tenant(), $1, 'import', 'FCL', $2, $3) RETURNING id`, [`RG-${randomUUID().slice(0, 8)}`, !!o.free_zone, !!o.transit])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = 'BHKBS', origin_port = $3, mode = COALESCE($4, mode) WHERE id = $1`, [jobId, shipment, o.origin_port ?? 'AEJEA', o.mode ?? null]));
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
    await saveProfile(t, 'user:test', 'BH', { customs_currency: { value: 'BHD', source: 'test', as_of: '2026-11-28' }, bloc_name: { value: 'GCC', source: 'test', as_of: '2026-11-28' }, bloc_countries: { value: ['QA', 'AE', 'SA', 'KW', 'BH', 'OM'], source: 'test', as_of: '2026-11-28' } }, null);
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

describe('direct shipment by air and by road', () => {
  const coo = (j: { shipment: string }) => addDocument(db, T, j.shipment, 'certificate_of_origin', { 'commercial.country_of_origin': ['United Arab Emirates', 'text'] });
  it('air: the airport of departure on the air waybill decides; an airport in the origin country passes, one elsewhere fails, one MARSA cannot place is not applicable and applies no exemption', async () => {
    const dxb = await newJob({ mode: 'AIR', origin_port: 'CNSHA' }); // the sea port field is not what an air job is judged by
    await coo(dxb); await addDocument(db, T, dxb.shipment, 'air_waybill', { 'routing.airport_departure': ['DXB', 'text'] });
    await D.req('PUT', `/jobs/${dxb.jobId}/declaration/lines`, { lines: [line()] });
    expect((await check(dxb.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).status).toBe('pass');
    expect((await est(dxb.jobId)).estimate.lines[0].exempt).toMatch(/shipped directly from AE/);
    const jfk = await newJob({ mode: 'AIR' });
    await coo(jfk); await addDocument(db, T, jfk.shipment, 'air_waybill', { 'routing.airport_departure': ['JFK', 'text'] });
    await D.req('PUT', `/jobs/${jfk.jobId}/declaration/lines`, { lines: [line()] });
    const c = await check(jfk.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE');
    expect(c.status).toBe('fail');
    expect(c.detail).toMatch(/By air, the airport of departure \(JFK\) is in US, not in AE/);
    expect((await est(jfk.jobId)).estimate.lines[0].exempt).toBeNull();
    const unknown = await newJob({ mode: 'AIR' });
    await coo(unknown); await addDocument(db, T, unknown.shipment, 'air_waybill', { 'routing.airport_departure': ['Somewhere airstrip', 'text'] });
    await D.req('PUT', `/jobs/${unknown.jobId}/declaration/lines`, { lines: [line()] });
    expect((await check(unknown.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).status).toBe('na');
    expect((await est(unknown.jobId)).estimate.lines[0].exempt).toBeNull();
    const none = await newJob({ mode: 'AIR' });
    await coo(none);
    await D.req('PUT', `/jobs/${none.jobId}/declaration/lines`, { lines: [line()] });
    const n = await check(none.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE');
    expect(n.status).toBe('na');
    expect(n.detail).toMatch(/no air waybill with an airport of departure/);
  });
  it('road: the place the goods were taken over on the CMR decides', async () => {
    const ok = await newJob({ mode: 'FTL' });
    await coo(ok); await addDocument(db, T, ok.shipment, 'cmr', { 'routing.place_of_receipt': ['Dubai, United Arab Emirates', 'text'] });
    await D.req('PUT', `/jobs/${ok.jobId}/declaration/lines`, { lines: [line()] });
    expect((await check(ok.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).status).toBe('pass');
    const via = await newJob({ mode: 'LTL' });
    await coo(via); await addDocument(db, T, via.shipment, 'cmr', { 'routing.place_of_receipt': ['Istanbul, Turkey', 'text'] });
    await D.req('PUT', `/jobs/${via.jobId}/declaration/lines`, { lines: [line()] });
    const c = await check(via.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE');
    expect(c.status).toBe('fail');
    expect(c.detail).toMatch(/By road, where the goods were taken over \(Istanbul, Turkey\) is in TR, not in AE/);
    const missing = await newJob({ mode: 'FTL' });
    await coo(missing);
    await D.req('PUT', `/jobs/${missing.jobId}/declaration/lines`, { lines: [line()] });
    expect((await check(missing.jobId, 'CUSTOMS.origin.gcc_direct', 'origin:AE')).detail).toMatch(/no CMR with a place of taking over/);
  });
});

describe('the regime is suggested until a declarant confirms it', () => {
  it('a free-zone shipment is suggested as a free-zone entry; approval is refused until a declarant confirms; the Owner cannot; changing it takes the confirmation away', async () => {
    const j = await newJob({ free_zone: true });
    await tick(j.jobId);
    await sql((t) => t.query(`UPDATE declaration_header SET zone_name = 'JAFZA' WHERE job_id = $1`, [j.jobId]).catch(() => undefined));
    await D.req('PUT', `/jobs/${j.jobId}/declaration/header`, { manifest_no: 'M1', rotation_no: null, arrival_date: null, zone_name: 'JAFZA' });
    expect((await kind(j.jobId)).kind).toBe('free_zone_entry');
    const r = (await O.get(`/jobs/${j.jobId}/declaration/regime`)).body;
    expect(r).toMatchObject({ kind: 'free_zone_entry', suggested: true, confirmed_by: null });
    expect((await check(j.jobId, 'CUSTOMS.regime.confirmed')).status).toBe('fail');
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'ready', missing = '{}' WHERE job_id = $1`, [j.jobId]));
    const refused = await D.post(`/jobs/${j.jobId}/declaration/approve`, {});
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/only suggested from the shipment/);
    expect((await O.post(`/jobs/${j.jobId}/declaration/regime/confirm`, {})).status).toBe(403);
    expect((await D.post(`/jobs/${j.jobId}/declaration/regime/confirm`, {})).status).toBe(200);
    expect((await O.get(`/jobs/${j.jobId}/declaration/regime`)).body).toMatchObject({ suggested: false });
    expect((await check(j.jobId, 'CUSTOMS.regime.confirmed')).status).toBe('pass');
    await D.post(`/jobs/${j.jobId}/declaration/kind`, { kind: 'import' }); // a person changing it takes the confirmation away
    expect((await sql((t) => t.query(`SELECT regime_confirmed_by FROM customs_declaration WHERE job_id = $1`, [j.jobId]))).rows[0].regime_confirmed_by).toBeNull();
  });
  it('a plain import needs no confirmation of its regime', async () => {
    const j = await newJob();
    expect((await O.get(`/jobs/${j.jobId}/declaration/regime`)).body).toMatchObject({ kind: 'import', suggested: false });
    expect(await check(j.jobId, 'CUSTOMS.regime.confirmed')).toBeUndefined();
  });
});

describe('a guarantee for the regimes that suspend duty, and the re-export deadline', () => {
  async function admitted(until: string) {
    const j = await newJob();
    await D.post(`/jobs/${j.jobId}/declaration/kind`, { kind: 'temporary_admission' });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/header`, { manifest_no: 'M2', rotation_no: null, arrival_date: null, admission_until: until });
    return j;
  }
  it('temporary admission needs a guarantee valid until the goods must leave; none, one that ends too soon, and a good one', async () => {
    const j = await admitted('2027-06-30');
    expect((await check(j.jobId, 'CUSTOMS.regime.guarantee')).status).toBe('fail');
    expect((await O.get(`/jobs/${j.jobId}/declaration/regime`)).body.guarantee_required).toBe(true);
    const bad = await D.req('PUT', `/jobs/${j.jobId}/declaration/guarantee`, { kind: 'bank_guarantee', reference: 'BG-1', issuer: 'Doha Bank', amount: 500, currency: 'BHD', valid_until: '2027-03-31' });
    expect(bad.status).toBe(200);
    const short = await check(j.jobId, 'CUSTOMS.regime.guarantee');
    expect(short.status).toBe('fail');
    expect(short.detail).toMatch(/valid until 2027-03-31, but the goods must leave by 2027-06-30/);
    await D.req('PUT', `/jobs/${j.jobId}/declaration/guarantee`, { kind: 'bank_guarantee', reference: 'BG-1', issuer: 'Doha Bank', amount: 500, currency: 'BHD', valid_until: '2027-07-31' });
    expect((await check(j.jobId, 'CUSTOMS.regime.guarantee')).status).toBe('pass');
    // beside the guarantee: what duty the loaded tariff would charge if the goods were released (1000 at 5%), for information only
    expect((await O.get(`/jobs/${j.jobId}/declaration/regime`)).body.duty_secured).toEqual({ duty: 50, vat: null, total: 50, currency: 'BHD', guarantee_amount: 500, guarantee_currency: 'BHD', covered_percent: 1000 });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/guarantee`, { kind: 'bank_guarantee', reference: 'BG-1', issuer: 'Doha Bank', amount: 20, currency: 'BHD', valid_until: '2027-07-31' });
    expect((await O.get(`/jobs/${j.jobId}/declaration/regime`)).body.duty_secured).toMatchObject({ total: 50, guarantee_amount: 20, covered_percent: 40 });
    expect((await check(j.jobId, 'CUSTOMS.regime.guarantee')).status).toBe('pass'); // information only: a smaller guarantee changes no check
    await D.req('PUT', `/jobs/${j.jobId}/declaration/guarantee`, { kind: 'bank_guarantee', reference: 'BG-1', issuer: 'Doha Bank', amount: 500, currency: 'BHD', valid_until: '2027-07-31' });
    expect((await D.req('PUT', `/jobs/${j.jobId}/declaration/guarantee`, { kind: 'bank_guarantee', reference: '', amount: 1, currency: 'BHD', valid_until: '2027-07-31' })).status).toBe(400);
    expect((await D.post(`/jobs/${j.jobId}/declaration/guarantee/clear`, {})).status).toBe(200);
    expect((await check(j.jobId, 'CUSTOMS.regime.guarantee')).status).toBe('fail');
  });
  it('a plain import has no guarantee check; the profile may list other regimes', async () => {
    const j = await newJob();
    expect(await check(j.jobId, 'CUSTOMS.regime.guarantee')).toBeUndefined();
  });
  it('the re-export alert: 30, 7 and 1 days before and once it has passed, each once; recording that the goods left stops it', async () => {
    const j = await admitted('2026-12-31');
    const titles = async () => (await sql(async (t) => (await t.query(`SELECT title FROM user_task WHERE link = $1 ORDER BY created_at`, [`/jobs/${j.jobId}`])).rows)).map((r) => r.title as string).filter((x) => /leave again|re-export date/.test(x));
    const at = (day: string) => new Date(`${day}T09:00:00Z`);
    expect(await sql((t) => reExportTick(t, j.jobId, at('2026-11-01')))).toEqual([]);                  // 60 days: nothing yet
    expect(await sql((t) => reExportTick(t, j.jobId, at('2026-12-02')))).toEqual(['re-export alert at 30 days']);
    expect(await sql((t) => reExportTick(t, j.jobId, at('2026-12-05')))).toEqual([]);                  // same threshold, already raised
    expect(await sql((t) => reExportTick(t, j.jobId, at('2026-12-25')))).toEqual(['re-export alert at 7 days']);
    expect(await sql((t) => reExportTick(t, j.jobId, at('2026-12-30')))).toEqual(['re-export alert at 1 days']);
    expect(await sql((t) => reExportTick(t, j.jobId, at('2027-01-03')))).toEqual(['re-export overdue']);
    expect((await titles()).length).toBeGreaterThanOrEqual(4);
    expect((await D.post(`/jobs/${j.jobId}/declaration/reexported`, { on: '2026-12-20' })).status).toBe(200);
    expect(await sql((t) => reExportTick(t, j.jobId, at('2027-01-10')))).toEqual([]);
  });
  it('the profile can set its own reminder days (they win over 30, 7 and 1), and a call can override them', async () => {
    await sql((t) => saveProfile(t, 'user:test', 'BH', { customs_currency: { value: 'BHD', source: 'test', as_of: '2026-11-28' }, bloc_countries: { value: ['QA', 'AE', 'SA', 'KW', 'BH', 'OM'], source: 'test', as_of: '2026-11-28' }, reexport_alert_days: { value: ['21'], source: 'test', as_of: '2026-11-28' } }, null));
    const k = await admitted('2026-12-31');
    expect(await sql((t) => reExportTick(t, k.jobId, new Date('2026-12-05T09:00:00Z')))).toEqual([]);                                // 26 days left: the default would alert, the profile's 21 does not yet
    expect(await sql((t) => reExportTick(t, k.jobId, new Date('2026-12-12T09:00:00Z')))).toEqual(['re-export alert at 21 days']);
    const j = await admitted('2026-12-31');
    expect(await sql((t) => reExportTick(t, j.jobId, new Date('2026-12-18T09:00:00Z'), [14]))).toEqual(['re-export alert at 14 days']);
  });
});

describe('a release from a free zone is taxed as an import', () => {
  it('free_zone_release has a duty and VAT estimate like an import, and says so; the entry into the zone has none', async () => {
    const rel = await newJob();
    await D.post(`/jobs/${rel.jobId}/declaration/kind`, { kind: 'free_zone_release' });
    const e = (await est(rel.jobId)).estimate;
    expect(e.noDutyBecause).toBeNull();
    expect(e.duty).toBe(50);
    expect(e.notes.join(' ')).toMatch(/taxed as an import|released into free circulation/i);
    const entry = await newJob();
    await D.post(`/jobs/${entry.jobId}/declaration/kind`, { kind: 'free_zone_entry' });
    expect((await est(entry.jobId)).estimate.noDutyBecause).toBe('free_zone_entry');
  });
});
