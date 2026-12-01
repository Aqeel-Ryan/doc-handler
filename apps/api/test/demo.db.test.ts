import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { CASSETTE_DIR, llmModels, ocrFromEnv, visionFromEnv, type Deps } from '@marsa/module-consistency';
import { CassetteLlmProvider } from '@marsa/platform';
import { SCENARIOS } from '../src/modules/demo/scenarios.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The demo company and the scenario player, through the real routes and the real pipeline (recorded model output and OCR). Fictional data only; nothing is ever sent. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, deps: Deps;
const run = randomUUID().slice(0, 6);
const OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
let demo: { tenantId: string; people: Array<{ role: string; email: string; password: string }> }, owner: Client, tenantId: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, tenantId, fn);
const play = (id: string) => owner.post(`/demo/scenarios/${id}/play`, {});

beforeAll(async () => {
  db = await setupDb(); deps = testDeps(db);
  Object.assign(deps, { ocr: ocrFromEnv(), llm: new CassetteLlmProvider(null, CASSETTE_DIR, 'cassette', llmModels()), vision: visionFromEnv() });
  api = await startApi(deps);
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
  const op = new Client(api.base);
  await op.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD });
  const r = await op.post('/operator/demo', {}, { 'x-csrf-token': op.cookies.get('marsa_operator_csrf')! });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  demo = r.body; tenantId = demo.tenantId;
  const o = demo.people.find((p) => p.role === 'owner')!;
  owner = await new Client(api.base).signIn(o.email, o.password);
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

describe('the demo company', () => {
  it('is clearly fictional: its name says so, its people are (fictional), its addresses are .invalid, and the app is told', async () => {
    const me = (await owner.get('/me')).body;
    expect(me.demo).toBe(true);
    expect(me.tenant.name).toMatch(/DEMO, fictional data/);
    expect(demo.people.map((p) => p.role).sort()).toEqual(['operations', 'owner', 'sales_manager', 'staff']);
    for (const p of demo.people) expect(p.email).toMatch(/@demo\.marsa\.invalid$/);
    expect(await sql(async (t) => (await t.query(`SELECT display_name FROM app_user`)).rows.every((r) => /\(fictional\)/.test(r.display_name)))).toBe(true);
    expect(await sql(async (t) => (await t.query(`SELECT name FROM client`)).rows.every((r) => /\(fictional\)/.test(r.name)))).toBe(true);
    expect(await sql(async (t) => (await t.query(`SELECT p.code FROM tenant_plan tp JOIN plan p ON p.id = tp.plan_id`)).rows[0].code)).toBe('internal');   // no limits, never invoiced
  });
  it('lists the ten scenarios, in both languages', async () => {
    const l = (await owner.get('/demo')).body as { demo: boolean; scenarios: Array<{ id: string; en: { title: string }; ar: { title: string } }> };
    expect(l.demo).toBe(true);
    expect(l.scenarios).toHaveLength(10);
    expect(l.scenarios.map((s) => s.id)).toEqual(SCENARIOS.map((s) => s.id));
    for (const s of l.scenarios) { expect(s.en.title.length).toBeGreaterThan(5); expect(s.ar.title).toMatch(/[؀-ۿ]/); }
  });
  it('an ordinary company has no scenarios and cannot play them; only an Owner or Manager of the demo can; the operator alone makes one', async () => {
    const t = await newTenant(db, 'Ordinary'); const u = await newUser(db, t, 'owner');
    const c = await new Client(api.base).signIn(u.email);
    expect((await c.get('/demo')).body).toEqual({ demo: false, scenarios: [] });
    expect((await c.post('/demo/scenarios/rfq/play', {})).status).toBe(403);
    const ops = demo.people.find((p) => p.role === 'operations')!;
    expect((await (await new Client(api.base).signIn(ops.email, ops.password)).post('/demo/scenarios/rfq/play', {})).status).toBe(403);
    expect((await owner.post('/demo/scenarios/nope/play', {})).status).toBe(404);
    expect((await c.post('/operator/demo', {})).status).toBe(401);
  });
});

describe('the scenarios run through the real pipeline', () => {
  it('a booking request by email opens a job and drafts the rate requests, and sends nothing', async () => {
    const r = (await play('sea-fcl-booking')).body;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.steps[0].detail).toMatch(/A job .* was opened and \d+ rate request\(s\) were drafted/);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM job_message WHERE status = 'draft'`)).rows[0].n))).toBeGreaterThan(0);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM job_message WHERE status = 'sent'`)).rows[0].n))).toBe(0);
  });
  it('an RFQ by email does the same for a different lane', async () => {
    const r = (await play('rfq')).body;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.steps[0].link).toMatch(/^\/jobs\//);
  });
  for (const [id, type] of [['urgent-air', 'air_waybill'], ['gcc-road-ftl', 'cmr'], ['reefer-import', 'health_certificate']] as const) {
    it(`${id}: the document is added, read as ${type}, and its fields are on record with where they were read`, async () => {
      const r = (await play(id)).body;
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const ref = (r.steps[0].link as string).split('/').pop()!;
      const docs = await sql(async (t) => (await t.query(`SELECT d.doc_type, d.status FROM document d WHERE d.shipment_id = $1`, [ref])).rows);
      expect(docs.map((d) => d.doc_type)).toContain(type);
      expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id WHERE d.shipment_id = $1`, [ref])).rows[0].n))).toBeGreaterThan(3);
    });
  }
  it('urgent air and GCC road: after the document is read, a quote is built ONLY from the imported made-up sheet, and nothing is sent', async () => {
    const air = (await play('urgent-air')).body;
    expect(air.ok, JSON.stringify(air)).toBe(true);
    const q = air.steps.at(-1);
    expect(q.detail).toMatch(/quote built only from the imported sheet \(Air weight breaks \(demo\)\): 3506\.4 USD all-in/);
    expect(q.detail).toMatch(/Chargeable weight 720 kg/);
    const jobId = (q.link as string).split('/').pop()!;
    expect(await sql(async (t) => (await t.query(`SELECT j.mode, q.status FROM partner_quote q JOIN job j ON j.id = q.job_id WHERE j.id = $1`, [jobId])).rows.map((r) => `${r.mode}/${r.status}`))).toEqual(['AIR/received']);
    expect(await sql(async (t) => (await t.query(`SELECT rate_line_id IS NOT NULL AS from_sheet FROM partner_quote WHERE job_id = $1`, [jobId])).rows[0].from_sheet)).toBe(true);
    const road = (await play('gcc-road-ftl')).body;
    expect(road.ok, JSON.stringify(road)).toBe(true);
    expect(road.steps.at(-1).detail).toMatch(/\(GCC road \(demo\)\): .* SAR all-in/);
    // played again: the sheet is not imported twice, and the quote is built again for a new job
    expect((await play('urgent-air')).body.ok).toBe(true);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM rate_sheet WHERE name = 'Air weight breaks (demo)'`)).rows[0].n))).toBe(1);
  });
  it('export and import files: every document is read, and a full import set is checked against itself', async () => {
    const e = (await play('export-declaration')).body;
    expect(e.ok, JSON.stringify(e)).toBe(true);
    expect(e.steps.at(-1).detail).toMatch(/Kind: Export clearance/);
    expect(e.steps.at(-1).detail).toMatch(/MARSA files nothing/);
    expect(await sql(async (t) => (await t.query(`SELECT d.kind, d.status FROM customs_declaration d JOIN job j ON j.id = d.job_id WHERE j.id = $1`, [(e.steps.at(-1).link as string).split('/').pop()])).rows)).toEqual([{ kind: 'export', status: expect.stringMatching(/draft|ready/) }]);
    const i = (await play('import-file')).body;
    expect(i.ok, JSON.stringify(i)).toBe(true);
    const ship = (i.steps[0].link as string).split('/').pop()!;
    expect(await sql(async (t) => (await t.query(`SELECT d.doc_type FROM document d WHERE d.shipment_id = $1 ORDER BY d.doc_type`, [ship])).rows.map((x) => x.doc_type))).toEqual(expect.arrayContaining(['commercial_invoice', 'packing_list']));
  });
  it('a milestone drafts the customer\'s status update, which stays a draft', async () => {
    const r = (await play('status-update')).body;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.steps[1].detail).toMatch(/status update to the customer was drafted/);
    const m = await sql(async (t) => (await t.query(`SELECT status, kind FROM job_message WHERE kind = 'status_update'`)).rows);
    expect(m).toEqual([{ status: 'draft', kind: 'status_update' }]);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM shipment_milestone WHERE kind = 'arrived'`)).rows[0].n))).toBe(1);
  });
  it('the VGM declaration arrives and the checklist shows what is on file before and after', async () => {
    const r = (await play('vgm')).body;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.steps.map((s: { label: string }) => s.label)).toEqual(['Shipment DEMO-VGM-01-' + (r.steps[0].label.match(/-([0-9a-f]{4}) /)?.[1] ?? '') + ' opened', 'Booking confirmation on file', 'Before the VGM: what is on file', 'VGM declaration received', 'After the VGM: what is on file']);
  });
  it('a photo sent on WhatsApp is held, then filed on the named shipment, cleaned and read as a scan', async () => {
    const r = (await play('scanned-bl-whatsapp')).body;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const ship = (r.steps[0].link as string).split('/').pop()!;
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM document WHERE shipment_id = $1`, [ship])).rows[0].n))).toBe(1);
    expect(r.steps[1].detail).toMatch(/cleaned and read like any scan/);
  });
  it('playing a scenario again is a new run (a new shipment), never a duplicate of the last; it is audited; every scenario ran', async () => {
    const a = (await play('urgent-air')).body, b = (await play('urgent-air')).body;
    expect(a.steps[0].link).not.toBe(b.steps[0].link);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'demo.scenario_played'`)).rows[0].n))).toBeGreaterThanOrEqual(10);
  });
  it('nothing the scenarios did was sent to anyone', async () => {
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM job_message WHERE status IN ('sent', 'sending')`)).rows[0].n))).toBe(0);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM outbound_message`)).rows[0].n))).toBe(0);
  });
});
