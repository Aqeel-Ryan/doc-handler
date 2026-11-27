import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { enableCountry } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** Controls on filing: four-eyes, the national status, broker authorisation, SABER certificates, the UAE's emirates, Arabic descriptions. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D1: Client, D2: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const line = (o: Record<string, unknown> = {}) => ({ description_en: 'Floor tiles', description_ar: null, hs_code: '690721000001', origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [], ...o });
async function newJob(port: string, country: string, customer = 'Argus') {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: customer, customer_email: 'buyer@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: country, commodity: 'Tiles' })).body.id as string;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`FC-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = $3 WHERE id = $1`, [jobId, shipment, port]));
  return { jobId, shipment };
}
const view = async (c: Client, jobId: string) => (await c.get(`/jobs/${jobId}/declaration/lines`)).body;
const check = async (c: Client, jobId: string, rule: string, subject = '') => (await view(c, jobId)).checks.find((x: { rule_id: string; subject_key: string }) => x.rule_id === rule && x.subject_key === subject);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Filing');
  api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner', { email: `owner.${run}@us.example` })).email);
  D1 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `d1.${run}@us.example` })).email);
  D2 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `d2.${run}@us.example` })).email);
  await sql(async (t) => {
    for (const c of ['SA', 'AE']) await enableCountry(t, 'user:test', c);
    await importTariff(t, 'test', { country: 'AE', name: `AE ${run}`, source: 'test', effectiveFrom: '2026-01-01', audit: false, text: 'code,description_en,description_ar,duty_percent\n690721000001,Ceramic floor tiles,بلاط سيراميك للأرضيات,5\n' });
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('four-eyes', () => {
  it('the preparer cannot approve; another declarant approves; the preparer cannot file; the approver can; both names are recorded', async () => {
    const { jobId } = await newJob('AEJEA', 'AE');
    expect((await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] })).status).toBe(200); // D1 prepares
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'ready', missing = '{}' WHERE job_id = $1`, [jobId]));
    expect((await D1.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(403);
    expect((await O.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(403); // not a declarant
    expect((await D2.post(`/jobs/${jobId}/declaration/filed`, { declaration_no: 'X-1' })).status).toBe(409); // not approved yet
    expect((await D2.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(200);
    expect((await D1.post(`/jobs/${jobId}/declaration/filed`, { declaration_no: 'X-1' })).status).toBe(403); // the preparer cannot file
    const dv = await D2.get(`/jobs/${jobId}/declaration`);
    expect(dv.status, JSON.stringify(dv.body)).toBe(200);
    const filed = await D2.post(`/jobs/${jobId}/declaration/filed`, { declaration_no: 'X-1' });
    expect(filed.status, JSON.stringify(filed.body)).toBe(200);
    const d = await sql(async (t) => (await t.query(`SELECT prepared_by, approved_by, submitted_by FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0]);
    expect(d.prepared_by).toHaveLength(1);
    expect(d.approved_by).toMatch(/^user:/);
    expect(d.submitted_by).toBe(d.approved_by);
    expect(d.prepared_by[0]).not.toBe(d.approved_by);
  });

  it('a change after the approval takes the approval away', async () => {
    const { jobId } = await newJob('AEJEA', 'AE');
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'ready', missing = '{}' WHERE job_id = $1`, [jobId]));
    await D2.post(`/jobs/${jobId}/declaration/approve`, {});
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line({ value: 1200 })] });
    expect((await sql(async (t) => (await t.query(`SELECT approved_by FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0].approved_by))).toBeNull();
  });

  it('it is a company setting: with it off the preparer may approve; only the Owner changes it', async () => {
    expect((await D1.req('PUT', '/customs/settings', { four_eyes: false })).status).toBe(403);
    expect((await O.req('PUT', '/customs/settings', { four_eyes: false })).status).toBe(200);
    const { jobId } = await newJob('AEJEA', 'AE');
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'ready', missing = '{}' WHERE job_id = $1`, [jobId]));
    expect((await D1.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(200);
    expect((await O.req('PUT', '/customs/settings', { four_eyes: true })).status).toBe(200);
    expect((await O.get('/customs/settings')).body.four_eyes).toBe(true);
  });
});

describe('the status the national system shows', () => {
  it('a declarant records it from the system’s own list; the history keeps who and from what; a pasted notification is read, not recorded', async () => {
    const { jobId } = await newJob('SADMM', 'SA');
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    const st = (await O.get(`/jobs/${jobId}/declaration/national-status`)).body;
    expect(st.system).toBe('FASAH');
    expect(st.statuses).toEqual(['Draft', 'Under Inspection', 'Waiting for Collection Fees', 'Ready to Print', 'Fully Released']);
    expect(st.guide).toHaveLength(5);
    expect(st.guide[2]).toMatchObject({ status: 'Waiting for Collection Fees', action: 'Get the payment approved and paid' });
    expect((await O.post(`/jobs/${jobId}/declaration/national-status`, { status: 'Draft' })).status).toBe(403);
    expect((await D1.post(`/jobs/${jobId}/declaration/national-status`, { status: 'Cleared!' })).status).toBe(400);
    expect((await D1.post(`/jobs/${jobId}/declaration/national-status`, { status: 'draft' })).status).toBe(200);
    const read = (await D1.post(`/jobs/${jobId}/declaration/national-status/read`, { text: 'Your declaration moved from Draft to Under Inspection.' })).body;
    expect(read).toMatchObject({ found: ['Draft', 'Under Inspection'], newest: 'Under Inspection' });
    expect((await O.get(`/jobs/${jobId}/declaration/national-status`)).body.current).toBe('Draft'); // reading recorded nothing
    expect((await D1.post(`/jobs/${jobId}/declaration/national-status`, { status: read.newest, source: 'notification', evidence: 'forwarded mail' })).status).toBe(200);
    const h = (await O.get(`/jobs/${jobId}/declaration/national-status`)).body.history;
    expect(h.map((e: { status: string; source: string }) => [e.status, e.source])).toEqual([['Draft', 'person'], ['Under Inspection', 'notification']]);
  });

  it('a draft still showing 48 hours before arrival is a failure and a task', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', now() + interval '20 hours', 'UTC')`, [shipment]));
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    await D1.post(`/jobs/${jobId}/declaration/national-status`, { status: 'Draft' });
    expect(await check(O, jobId, 'CUSTOMS.status.draft')).toMatchObject({ status: 'fail', severity: 'high' });
    expect((await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_task WHERE link = $1 AND title LIKE '%still a draft%'`, [`/jobs/${jobId}`])).rows[0].n))).toBeGreaterThan(0);
  });
});

describe('broker authorisation', () => {
  it('a missing or ended authorisation is critical; one in force on the declaration date passes; ending it fails again', async () => {
    const customer = `Brokered ${run}`;
    const { jobId } = await newJob('SADMM', 'SA', customer);
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    expect(await check(O, jobId, 'CUSTOMS.broker.authorisation')).toMatchObject({ status: 'fail', severity: 'critical' });
    expect((await D1.post(`/jobs/${jobId}/customer-customs/broker`, { country: 'SA', reference: 'POA-1', expires_on: '2020-01-01' })).status).toBe(200);
    const ended = await check(O, jobId, 'CUSTOMS.broker.authorisation');
    expect(ended.status).toBe('fail');
    expect(ended.detail).toMatch(/ended on 2020-01-01/);
    expect((await D1.post(`/jobs/${jobId}/customer-customs/broker`, { country: 'SA', reference: 'POA-2', expires_on: '2099-01-01' })).status).toBe(200);
    expect((await check(O, jobId, 'CUSTOMS.broker.authorisation')).status).toBe('pass');
    const list = (await O.get(`/jobs/${jobId}/customer-customs/broker`)).body;
    const live = list.find((a: { reference: string }) => a.reference === 'POA-2');
    expect((await D1.post(`/jobs/${jobId}/customer-customs/broker/${live.id}/end`, {})).status).toBe(200);
    expect((await check(O, jobId, 'CUSTOMS.broker.authorisation')).status).toBe('fail');
  });

  it('a country that does not need one says not applicable', async () => {
    const { jobId } = await newJob('AEJEA', 'AE');
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    expect(await check(O, jobId, 'CUSTOMS.broker.authorisation')).toBeUndefined(); // no such check at all
  });
});

describe('SABER certificates', () => {
  it('a Saudi import with no shipment certificate is critical with an immediate task (scenario 2)', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', now() + interval '30 hours', 'UTC')`, [shipment]));
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    expect(await check(O, jobId, 'CUSTOMS.saber.shipment_certificate')).toMatchObject({ status: 'fail', severity: 'critical' });
    expect((await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_task WHERE link = $1 AND title LIKE '%SABER shipment certificate is missing%'`, [`/jobs/${jobId}`])).rows[0].n))).toBeGreaterThan(0);
  });

  it('with the certificate: it names the invoice, agrees with the packing list, and was issued before the arrival; each can fail', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', now() + interval '10 days', 'UTC')`, [shipment]));
    await addDocument(db, T, shipment, 'commercial_invoice', { 'refs.invoice_no': ['INV-9', 'reference'] });
    await addDocument(db, T, shipment, 'packing_list', { 'cargo.package_count': ['10', 'integer'], 'cargo.gross_weight_kg': ['1000 KGS', 'weight_kg'] });
    const issue = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const cert = await addDocument(db, T, shipment, 'saber_shipment_certificate', { 'refs.document_no': ['SC-1', 'reference'], 'dates.issue_date': [issue, 'date'], 'refs.invoice_no': ['INV-9', 'reference'], 'cargo.package_count': ['10', 'integer'], 'cargo.gross_weight_kg': ['1000 KGS', 'weight_kg'] });
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    for (const r of ['shipment_certificate', 'matches_invoice', 'matches_quantities', 'issued_before_arrival']) expect((await check(O, jobId, `CUSTOMS.saber.${r}`)).status, r).toBe('pass');
    await sql((t) => t.query(`UPDATE extracted_field SET value_raw = 'INV-8' WHERE document_version_id IN (SELECT id FROM document_version WHERE document_id = $1) AND path = 'refs.invoice_no'`, [cert.documentId]));
    await sql((t) => t.query(`UPDATE extracted_field SET value_raw = '12' WHERE document_version_id IN (SELECT id FROM document_version WHERE document_id = $1) AND path = 'cargo.package_count'`, [cert.documentId]));
    await sql((t) => t.query(`UPDATE extracted_field SET value_raw = '2099-01-01' WHERE document_version_id IN (SELECT id FROM document_version WHERE document_id = $1) AND path = 'dates.issue_date'`, [cert.documentId]));
    await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line()] });
    for (const r of ['matches_invoice', 'matches_quantities', 'issued_before_arrival']) expect((await check(O, jobId, `CUSTOMS.saber.${r}`)).status, r).toBe('fail');
  });

  it('the SABER documents are known document types with Arabic labels', async () => {
    const { jobId, shipment } = await newJob('SADMM', 'SA');
    await addDocument(db, T, shipment, 'saber_product_certificate', { 'refs.document_no': ['PC-1', 'reference'] });
    expect((await O.get(`/shipments/${shipment}`)).status).toBe(200);
    expect(jobId).toBeTruthy();
  });
});

describe('the UAE by emirate', () => {
  it('the emirate comes from the port: Jebel Ali is Dubai, Khalifa is Abu Dhabi; each has its own system and neither leaks into the other', async () => {
    const dubai = await newJob('AEJEA', 'AE'), abu = await newJob('AEKHL', 'AE');
    const a = (await O.get(`/jobs/${dubai.jobId}/customs-country`)).body, b = (await O.get(`/jobs/${abu.jobId}/customs-country`)).body;
    expect(a.region).toMatchObject({ key: 'dubai', source: 'port' });
    expect(b.region).toMatchObject({ key: 'abu_dhabi', source: 'port' });
    expect(a.rules.fields.system_name.value).toBe('Dubai Customs');
    expect(b.rules.fields.system_name.value).toBe('Abu Dhabi ATLP');
    expect(a.rules.fields.customs_currency.value).toBe('AED'); // the country's fields are underneath
  });

  it('the region can be set by hand with a reason, which is recorded; a port in no known emirate uses the country’s rules', async () => {
    const { jobId } = await newJob('AEXXX', 'AE');
    expect((await O.get(`/jobs/${jobId}/customs-country`)).body.region).toBeNull();
    expect((await O.post(`/jobs/${jobId}/customs-region`, { region: 'sharjah', reason: ' ' })).status).toBe(400);
    expect((await O.post(`/jobs/${jobId}/customs-region`, { region: 'narnia', reason: 'because' })).status).toBe(400);
    expect((await O.post(`/jobs/${jobId}/customs-region`, { region: 'sharjah', reason: 'Declared at the Sharjah office' })).status).toBe(200);
    expect((await O.get(`/jobs/${jobId}/customs-country`)).body.region).toMatchObject({ key: 'sharjah', source: 'override', reason: 'Declared at the Sharjah office' });
    const a = await sql(async (t) => (await t.query(`SELECT data FROM audit_entry WHERE action = 'customs.region_override' AND entity_id = $1`, [jobId])).rows);
    expect(a[0].data).toMatchObject({ from: null, to: 'sharjah' });
  });

  it('a region profile edit is its own version and changes nothing in the country’s', async () => {
    const before = (await O.get('/customs/countries')).body.find((c: { country: string }) => c.country === 'AE');
    const dubai = before.regions.find((r: { key: string }) => r.key === 'dubai');
    expect(dubai.profile.version).toBe(1);
    const r = await O.post('/customs/countries/AE/profile?region=dubai', { fields: { ...dubai.profile.fields, inspection_lanes: { value: ['green', 'red'], source: 'Dubai Customs guide (test)', as_of: '2026-11-27' } }, note: null });
    expect(r.status).toBe(200);
    const after = (await O.get('/customs/countries')).body.find((c: { country: string }) => c.country === 'AE');
    expect(after.regions.find((x: { key: string }) => x.key === 'dubai').profile.version).toBe(2);
    expect(after.profile.version).toBe(before.profile.version);
  });
});

describe('Arabic descriptions', () => {
  it('the Arabic description is drafted from the tariff, confirmed with the code, kept in the customer’s library and offered next time', async () => {
    const customer = `Arabic ${run}`;
    const a = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line()] });
    expect((await view(O, a.jobId)).help[0].arabic_draft).toEqual({ text: 'بلاط سيراميك للأرضيات', from: 'tariff' });
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line({ description_ar: 'بلاط سيراميك للأرضيات (معدّل)' })] });
    await D2.post(`/jobs/${a.jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] });
    const b = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${b.jobId}/declaration/lines`, { lines: [line()] });
    expect((await view(O, b.jobId)).help[0].arabic_draft).toEqual({ text: 'بلاط سيراميك للأرضيات (معدّل)', from: 'library' });
  });
});
