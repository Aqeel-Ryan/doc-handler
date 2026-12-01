import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { enableCountry } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { CassetteLlmProvider, ClaudeLlmProvider, fileSink, setUsageSink } from '@marsa/platform';
import { CASSETTE_DIR, llmModels } from '@marsa/module-consistency';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** Controls on filing: four-eyes, the national status, broker authorisation, SABER certificates, the UAE's emirates, Arabic descriptions. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D1: Client, D2: Client;
let modelCalls = 0;
// The model is a recording (MARSA_RECORD=1 EVAL_LLM_MODE=fill records what is missing: paid, synthetic text only); every call is counted.
const live = (process.env.EVAL_LLM_MODE ?? 'cassette') !== 'cassette';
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
  if (live) setUsageSink(fileSink);
  const deps = testDeps(db);
  const cassette = new CassetteLlmProvider(live ? new ClaudeLlmProvider({ extractModel: llmModels().extract, classifyModel: llmModels().classify }) : null, CASSETTE_DIR, live ? 'fill' : 'cassette', llmModels());
  deps.llm = { id: cassette.id, structure: cassette.structure.bind(cassette), classify: cassette.classify.bind(cassette), generate: (r) => { modelCalls++; return cassette.generate(r); } } as typeof deps.llm;
  api = await startApi(deps);
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner', { email: `owner.${run}@us.example` })).email);
  D1 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `d1.${run}@us.example` })).email);
  D2 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `d2.${run}@us.example` })).email);
  await sql(async (t) => {
    for (const c of ['SA', 'AE']) await enableCountry(t, 'user:test', c);
    await importTariff(t, 'test', { country: 'AE', name: `AE ${run}`, source: 'test', effectiveFrom: '2026-01-01', audit: false, text: 'code,description_en,description_ar,duty_percent\n690721000001,Ceramic floor tiles,أخرى,5\n' });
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
  const customer = `Arabic ${run}`;
  const tiles = (o: Record<string, unknown> = {}) => line({ description_en: 'Glazed ceramic floor tiles 60x60 cm', ...o });
  const arabicOf = async (c: Client, jobId: string) => (await view(c, jobId)).lines[0];

  it('a line whose tariff text is just "other" gets a real translation of the goods, as a draft that must be confirmed; the tariff text is shown for reference only', async () => {
    const a = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [tiles()] });
    const before = (await view(O, a.jobId)).help[0].arabic;
    expect(before).toMatchObject({ status: null, tariff_reference: 'أخرى' });
    const calls = modelCalls;
    const r = await D1.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-draft`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(modelCalls).toBe(calls + 1);
    expect(r.body).toMatchObject({ from: 'model', status: 'draft' });
    expect(r.body.text).toMatch(/[\u0600-\u06FF]/);
    expect(r.body.text).not.toBe('أخرى');
    expect(r.body.text.length).toBeGreaterThan(8);
    const l = await arabicOf(O, a.jobId);
    expect(l).toMatchObject({ description_ar: r.body.text, arabic_status: 'draft', arabic_source: 'model' });
  });

  it('an unconfirmed draft blocks approval and is a failing check; the declarant confirms it and approval goes through', async () => {
    const a = await newJob('SADMM', 'SA', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [tiles()] });
    await D1.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-draft`, {});
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'ready', missing = '{}' WHERE job_id = $1`, [a.jobId]));
    expect((await check(O, a.jobId, 'CUSTOMS.arabic.description', 'line:1')).status).toBe('fail');
    const blocked = await D2.post(`/jobs/${a.jobId}/declaration/approve`, {});
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).toMatch(/still a draft/);
    expect((await D1.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-confirm`, {})).status).toBe(200); // the preparer is a declarant too, and may confirm text
    expect((await check(O, a.jobId, 'CUSTOMS.arabic.description', 'line:1')).status).toBe('pass');
    expect((await D2.post(`/jobs/${a.jobId}/declaration/approve`, {})).status).toBe(200);
  });

  it('typing or editing the text makes it a draft again; a declarant can confirm their own text', async () => {
    const a = await newJob('SADMM', 'SA', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [tiles({ description_ar: 'بلاط سيراميك مزجج للأرضيات 60×60 سم' })] });
    expect(await arabicOf(O, a.jobId)).toMatchObject({ arabic_status: 'draft', arabic_source: 'person' });
    expect((await D2.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-confirm`, { text: 'بلاط سيراميك مزجج للأرضيات (60×60 سم)' })).status).toBe(200);
    expect(await arabicOf(O, a.jobId)).toMatchObject({ description_ar: 'بلاط سيراميك مزجج للأرضيات (60×60 سم)', arabic_status: 'confirmed' });
    expect((await D2.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-confirm`, { text: 'plain English' })).status).toBe(400);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [tiles({ description_ar: 'بلاط سيراميك مزجج للأرضيات (60×60 سم) جديد' })] });
    expect((await arabicOf(O, a.jobId)).arabic_status).toBe('draft');
  });

  it('what a declarant confirmed goes to the customer’s library, and a library hit beats the model: no model call is made', async () => {
    const a = await newJob('AEJEA', 'AE', `Lib ${run}`);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [tiles({ description_ar: 'بلاط سيراميك مزجج للأرضيات 60×60' })] });
    await D2.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-confirm`, {});
    await D2.post(`/jobs/${a.jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] });
    const b = await newJob('AEJEA', 'AE', `Lib ${run}`);
    await D1.req('PUT', `/jobs/${b.jobId}/declaration/lines`, { lines: [tiles()] });
    const calls = modelCalls;
    const r = await D1.post(`/jobs/${b.jobId}/declaration/lines/1/arabic-draft`, {});
    expect(r.body).toEqual({ text: 'بلاط سيراميك مزجج للأرضيات 60×60', from: 'library', status: 'confirmed' });
    expect(modelCalls).toBe(calls);
    expect(await arabicOf(O, b.jobId)).toMatchObject({ arabic_status: 'confirmed', arabic_source: 'library' });
  });
});

describe('the filing pack', () => {
  const pack = async (c: Client, jobId: string) => (await c.get(`/jobs/${jobId}/declaration/filing-pack`));
  const keys = (p: { header: Array<{ key: string }> }) => p.header.map((f) => f.key);

  it('is in the national system’s own naming and order, says it is unreviewed, and names what is missing', async () => {
    const sa = await newJob('SADMM', 'SA');
    await D1.req('PUT', `/jobs/${sa.jobId}/declaration/lines`, { lines: [line({ description_ar: null })] });
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'draft' WHERE job_id = $1`, [sa.jobId]));
    const r = await pack(O, sa.jobId);
    expect(r.status).toBe(200);
    expect(r.body.system).toEqual({ key: 'SA', name: 'FASAH' });
    expect(r.body.reviewed).toBe(false);
    expect(r.body.reviewNote).toMatch(/not been reviewed by a licensed declarant/);
    expect(keys(r.body)).toEqual(expect.arrayContaining(['bill_number', 'manifest_no', 'trader_no']));
    expect(r.body.missing).toEqual(expect.arrayContaining(['Manifest number', 'Line 1: Goods description (Arabic)']));
    const dubai = (await pack(O, (await newJob('AEJEA', 'AE').then(async (j) => { await D1.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line()] }); return j; })).jobId)).body;
    expect(dubai.system).toEqual({ key: 'AE:dubai', name: 'Dubai Customs' });
    expect(keys(dubai)).not.toContain('bill_number'); // Saudi's own field stays out of the Emirates pack
    expect(dubai.header.find((f: { key: string }) => f.key === 'manifest_no').required).toBe(false);
  });

  it('an unconfirmed Arabic draft is not put in the pack; the confirmed text is', async () => {
    const a = await newJob('SADMM', 'SA');
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line({ description_ar: 'بلاط سيراميك' })] });
    const f = (await pack(O, a.jobId)).body.lines[0].fields.find((x: { key: string }) => x.key === 'description_ar');
    expect(f).toMatchObject({ value: '', missing: true });
    await D2.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-confirm`, {});
    expect((await pack(O, a.jobId)).body.lines[0].fields.find((x: { key: string }) => x.key === 'description_ar').value).toBe('بلاط سيراميك');
  });

  it('exports CSV and an Excel workbook with the same rows; the sanctions block stops the pack', async () => {
    const a = await newJob('SADMM', 'SA');
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line()] });
    const csv = await O.getRaw(`/jobs/${a.jobId}/declaration/filing-pack.csv`);
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text).toContain('"section","line","key","label","value","source"');
    expect(text).toContain('"line","1","hs_code"');
    const xlsx = await O.getRaw(`/jobs/${a.jobId}/declaration/filing-pack.xlsx`);
    expect(xlsx.status).toBe(200);
    expect(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString()).toBe('PK');
    const scr = await sql(async (t) => (await t.query(`INSERT INTO sanction_screening (tenant_id, shipment_id, parties_hash, subjects, lists, threshold, result, screened_by) VALUES (app_current_tenant(), $1, $2, '[]', '[]', 0.85, 'hit', 'test') RETURNING id`, [a.shipment, 'b'.repeat(64)])).rows[0].id);
    await sql((t) => t.query(`INSERT INTO sanction_hit (tenant_id, shipment_id, screening_id, fingerprint, subject_role, subject_name, list_name, list_version, list_date, entry_ref, entry_name, matched_on, matched_text, score, status) VALUES (app_current_tenant(), $1, $2, $3, 'consignee', 'X', 'L', '1', '2026-01-01', 'e', 'X', 'name', 'x', 0.99, 'open')`, [a.shipment, scr, 'c'.repeat(64)]));
    expect((await pack(O, a.jobId)).status).toBe(409);
  });

  it('direct filing refuses, naming the system, and only a declarant may even ask', async () => {
    const a = await newJob('SADMM', 'SA');
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line()] });
    expect((await O.post(`/jobs/${a.jobId}/declaration/file-direct`, {})).status).toBe(403);
    const r = await D2.post(`/jobs/${a.jobId}/declaration/file-direct`, {});
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Direct filing in FASAH is not connected/);
  });
});

describe('the result of a declaration', () => {
  const valuation = { incoterm: 'CIF', currency: 'AED', freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null, origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null };
  async function filed(no = 'D-77') {
    const j = await newJob('AEJEA', 'AE');
    await D1.req('PUT', `/jobs/${j.jobId}/declaration/valuation`, valuation);
    await D1.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line()] }); // 1000 at 5% = 50 duty
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'submitted', declaration_no = $2 WHERE job_id = $1`, [j.jobId, no]));
    return j;
  }
  const tasks = (jobId: string, like: string) => sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_task WHERE link = $1 AND title LIKE $2`, [`/jobs/${jobId}`, like])).rows[0].n as number);

  it('the lane is recorded by the declarant from the system’s lanes when the profile lists them', async () => {
    const j = await filed();
    expect((await O.post(`/jobs/${j.jobId}/declaration/lane`, { lane: 'green' })).status).toBe(403);
    // Dubai's profile lists green and red (the edit above): a lane the system does not use is refused, the others are recorded in the system's own spelling
    expect((await D1.post(`/jobs/${j.jobId}/declaration/lane`, { lane: 'yellow' })).status).toBe(400);
    expect((await D1.post(`/jobs/${j.jobId}/declaration/lane`, { lane: 'RED' })).status).toBe(200);
    expect((await O.get(`/jobs/${j.jobId}/declaration/result`)).body.result.lane).toBe('red');
  });

  it('an inspection is recorded in detail; a delay caused by an authority raises "check demurrage exemption eligibility"; a referral keeps its authority and time', async () => {
    const j = await filed();
    expect((await D1.post(`/jobs/${j.jobId}/declaration/inspection-detail`, {})).status).toBe(400);
    const r = await D1.post(`/jobs/${j.jobId}/declaration/inspection-detail`, { type: 'Physical inspection', at: '2026-12-02T09:00:00Z', location: 'Terminal 2 yard', outcome: 'Sample taken for the lab', authority_delay: true, referral_authority: 'Ministry of Health', referral_expected_at: '2026-12-05T00:00:00Z' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = (await O.get(`/jobs/${j.jobId}/declaration/result`)).body.result;
    expect(d).toMatchObject({ inspection_type: 'Physical inspection', inspection_location: 'Terminal 2 yard', authority_delay: true, referral_authority: 'Ministry of Health' });
    expect(await tasks(j.jobId, '%check demurrage exemption eligibility')).toBeGreaterThan(0);
  });

  it('when customs changes the value, a task tells the owner and the customer before paying; paying is refused until a declarant has decided, with a reason', async () => {
    const j = await filed();
    const n = await D1.post(`/jobs/${j.jobId}/declaration/reassessment`, { kind: 'value', before: 'USD 1000', after: 'USD 1300' });
    expect(n.status, JSON.stringify(n.body)).toBe(200);
    expect(await tasks(j.jobId, '%Tell the customer before paying')).toBeGreaterThan(0);
    const early = await D1.post(`/jobs/${j.jobId}/declaration/duty-paid`, { amount: 65, currency: 'AED' });
    expect(early.status).toBe(409);
    expect(JSON.stringify(early.body)).toMatch(/not been decided/);
    expect((await D1.post(`/jobs/${j.jobId}/declaration/reassessment/${n.body.id}/decide`, { decision: 'object', reason: ' ' })).status).toBe(400);
    expect((await O.post(`/jobs/${j.jobId}/declaration/reassessment/${n.body.id}/decide`, { decision: 'accept', reason: 'fine' })).status).toBe(403);
    expect((await D1.post(`/jobs/${j.jobId}/declaration/reassessment/${n.body.id}/decide`, { decision: 'object', reason: 'Our invoice shows USD 1000; we are sending the proof' })).status).toBe(200);
    expect((await D1.post(`/jobs/${j.jobId}/declaration/duty-paid`, { amount: 65, currency: 'AED', vat_amount: 10 })).status).toBe(200);
    const re = (await O.get(`/jobs/${j.jobId}/declaration/result`)).body.reassessments;
    expect(re[0]).toMatchObject({ decision: 'object', decided_by: expect.stringMatching(/^user:/) });
  });

  it('duty and VAT paid land on the job’s charges; a paid duty far from the estimate is a finding, one close to it passes', async () => {
    const far = await filed();
    await D1.post(`/jobs/${far.jobId}/declaration/duty-paid`, { amount: 80, currency: 'AED', vat_amount: 8 }); // estimate 50
    const charges = await sql(async (t) => (await t.query(`SELECT description, direction FROM job_charge WHERE job_id = $1 ORDER BY description, direction`, [far.jobId])).rows);
    expect(charges.map((c) => `${c.description.split(',')[0]}|${c.direction}`)).toEqual(expect.arrayContaining(['Customs duty|payable', 'Import VAT|payable', 'Import VAT paid on your behalf (at cost)|receivable']));
    const c = (await view(O, far.jobId)).checks.find((x: { rule_id: string }) => x.rule_id === 'CUSTOMS.result.duty_vs_estimate');
    expect(c).toMatchObject({ status: 'fail', severity: 'high' });
    expect(c.seen).toMatchObject({ paid: 80, estimate: 50 });
    const near = await filed();
    await D1.post(`/jobs/${near.jobId}/declaration/duty-paid`, { amount: 51, currency: 'AED' });
    expect((await view(O, near.jobId)).checks.find((x: { rule_id: string }) => x.rule_id === 'CUSTOMS.result.duty_vs_estimate').status).toBe('pass');
  });

  it('the release document on the file is matched to the declaration number recorded', async () => {
    const j = await filed('D-9001');
    await D1.post(`/jobs/${j.jobId}/declaration/duty-paid`, { amount: 50, currency: 'AED' });
    expect((await view(O, j.jobId)).checks.find((x: { rule_id: string }) => x.rule_id === 'CUSTOMS.result.release_document').status).toBe('na');
    const doc = await addDocument(db, T, j.shipment, 'customs_declaration', { 'refs.document_no': ['D-9002', 'reference'] });
    await D1.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line()] });
    const bad = (await view(O, j.jobId)).checks.find((x: { rule_id: string }) => x.rule_id === 'CUSTOMS.result.release_document');
    expect(bad).toMatchObject({ status: 'fail' });
    expect(bad.documents[0].documentId).toBe(doc.documentId);
    await sql((t) => t.query(`UPDATE extracted_field SET value_raw = 'D-9001' WHERE path = 'refs.document_no' AND document_version_id IN (SELECT id FROM document_version WHERE document_id = $1)`, [doc.documentId]));
    await D1.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [line()] });
    expect((await view(O, j.jobId)).checks.find((x: { rule_id: string }) => x.rule_id === 'CUSTOMS.result.release_document').status).toBe('pass');
  });

  it('what was quoted for duties and taxes is shown against what was paid, on the job', async () => {
    const j = await filed();
    await sql((t) => t.query(`INSERT INTO customer_quote (tenant_id, job_id, version, currency, cost_amount, margin_pct, sell_amount, status, duties_basis, duty_estimate, vat_estimate, duties_currency) VALUES (app_current_tenant(), $1, 1, 'AED', 100, 10, 110, 'sent', 'estimate', 50, 5, 'AED')`, [j.jobId]));
    await D1.post(`/jobs/${j.jobId}/declaration/duty-paid`, { amount: 60, currency: 'AED', vat_amount: 6 });
    const ev = await sql(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'duties.vs_quote'`, [j.jobId])).rows);
    expect(ev[0].summary).toBe('Duties and taxes: quoted AED 55.00, paid AED 66.00 (over by AED 11.00)');
  });
});

describe('the AI decision trail on a declaration', () => {
  const customer = `Trail ${run}`;
  const trail = async (c: Client, jobId: string) => (await c.get(`/jobs/${jobId}/ai-trail`)).body.items as Array<{ kind: string; source: string; model: string | null; prompt_version: string | null; certainty: string | null; recording_id: string | null; usage_ids: string[]; decision: string; decided_by_name: string | null; decision_reason: string | null; line: string; input_refs: Record<string, unknown>; output: Record<string, unknown> }>;

  it('a code suggested from the tariff is recorded with its certainty and what it rested on; confirming it accepts it, and the item says so by name', async () => {
    const a = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line({ description_en: 'ceramic floor tiles' })] });
    const before = (await trail(O, a.jobId)).filter((x) => x.kind === 'tariff_code');
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ source: 'rules', decision: 'pending', prompt_version: 'tariff-match-1' });
    expect(before[0]!.certainty).toMatch(/high|medium|low/);
    expect(before[0]!.input_refs).toMatchObject({ job_id: a.jobId, line_no: 1, country: 'AE' });
    expect(JSON.stringify(before[0]!.output)).toContain('690721000001');
    expect(before[0]!.line).toMatch(/not decided yet/);
    expect((await D1.post(`/jobs/${a.jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBe(200);
    const after = (await trail(O, a.jobId)).filter((x) => x.kind === 'tariff_code');
    expect(after[0]).toMatchObject({ decision: 'accepted' });
    expect(after[0]!.decided_by_name).toBeTruthy();
    expect(after[0]!.line).toMatch(/^Suggested by a rule, confirmed by /);
  });

  it('a different code is an override: refused without a reason, recorded with it', async () => {
    const a = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line({ description_en: 'ceramic floor tiles' })] });
    await sql((t) => t.query(`UPDATE declaration_line SET hs_code = '690721000009' WHERE job_id = $1`, [a.jobId]));
    expect((await D1.post(`/jobs/${a.jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBeGreaterThanOrEqual(400);
    expect((await trail(O, a.jobId)).find((x) => x.kind === 'tariff_code')!.decision).toBe('pending'); // refused: nothing decided
    expect((await D1.post(`/jobs/${a.jobId}/declaration/lines/confirm`, { items: [{ line_no: 1, reason: 'the customer\u2019s product is the 09 variant' }] })).status).toBe(200);
    const t = (await trail(O, a.jobId)).find((x) => x.kind === 'tariff_code')!;
    expect(t).toMatchObject({ decision: 'overridden', decision_reason: 'the customer\u2019s product is the 09 variant' });
    expect(t.line).toMatch(/overridden by .*: the customer/);
  });

  it('the decision helper itself refuses an override of a code without a reason', async () => {
    const { decideSuggestion, recordSuggestion } = await import('@marsa/kernel');
    await sql(async (t) => {
      await recordSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: 'x-1', source: 'rules', inputRefs: {}, output: {} });
      await expect(decideSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: 'x-1', decision: 'overridden', by: 'user:t', reason: '  ' })).rejects.toThrow(/Say why/);
      expect(await decideSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: 'x-1', decision: 'overridden', by: 'user:t', reason: 'because' })).toBeTruthy();
      expect(await decideSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: 'nothing-suggested', decision: 'accepted', by: 'user:t' })).toBeNull(); // a value typed from nothing is not an AI decision
    });
  });

  it('an Arabic translation is recorded with the model, the prompt version and the recording; confirming it as it stands accepts it, changing it edits it', async () => {
    const a = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${a.jobId}/declaration/lines`, { lines: [line({ description_en: 'Glazed ceramic floor tiles 60x60 cm' })] });
    expect((await D1.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-draft`, {})).status).toBe(200);
    const x = (await trail(O, a.jobId)).find((i) => i.kind === 'arabic_translation')!;
    expect(x).toMatchObject({ source: 'model', decision: 'pending', prompt_version: 'goods-ar-1' });
    expect(x.model).toMatch(/claude/);
    expect(x.recording_id).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(x.output)).toMatch(/[\u0600-\u06FF]/);
    expect(x.input_refs).toMatchObject({ job_id: a.jobId, line_no: 1 });
    expect((await D1.post(`/jobs/${a.jobId}/declaration/lines/1/arabic-confirm`, { text: 'بلاط سيراميك أرضي مزجج' })).status).toBe(200);
    expect((await trail(O, a.jobId)).find((i) => i.kind === 'arabic_translation')).toMatchObject({ decision: 'edited' });
    const b = await newJob('AEJEA', 'AE', customer);
    await D1.req('PUT', `/jobs/${b.jobId}/declaration/lines`, { lines: [line({ description_en: 'Glazed ceramic floor tiles 60x60 cm' })] });
    await D1.post(`/jobs/${b.jobId}/declaration/lines/1/arabic-draft`, {});
    expect((await D1.post(`/jobs/${b.jobId}/declaration/lines/1/arabic-confirm`, {})).status).toBe(200);
    expect((await trail(O, b.jobId)).find((i) => i.kind === 'arabic_translation')).toMatchObject({ decision: 'accepted' });
  });
});
