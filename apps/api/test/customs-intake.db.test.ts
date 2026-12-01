import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import { handleInboundMail, manifestTick, clearanceTimeline, enableCountry, followupTick, saveProfile, type MailText } from '@marsa/module-workflow';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Customs alone (no Sales, no Operations): a customs request by email opens a job in Customs and lands in the declarants' Tasks under Needs review, with its deadline (scenario 16, the intake part). */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, T: string, D: Client, O: Client, dId: string;
const NOW = new Date('2026-11-28T09:00:00Z');
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withoutViewer(() => withTenant(db, T, fn));
const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'sara@argus.example', fromName: 'Sara Khan', to: ['customs@gulf.test'], date: NOW, inReplyTo: [], references: [], ...o } as MailText);
const inbound = (m: MailText) => handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox: { address: 'customs@gulf.test', userId: null } } as never);

beforeAll(async () => {
  db = await setupDb(); api = await startApi(testDeps(db));
  T = randomUUID();
  await seedTenant(db, T, `Customs only ${randomUUID().slice(0, 6)}`, { modules: ['customs'] });
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  const u = await newUser(db, T, 'customs_declarant', { department: 'customs' }); dId = u.id;
  D = await new Client(api.base).signIn(u.email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('a customs request by email', () => {
  it('opens a job in Customs and tells the declarants, with the deadline, as a task to review', async () => {
    const out = await inbound(mail({ subject: 'Please clear our container at Dammam', body: 'Dear team, we need customs clearance for 1x40HC of ceramic tiles arriving next week. Bill of lading attached.' }));
    expect(out).toMatchObject({ kind: 'enquiry', note: 'customs request', drafted: 0 });
    const jobId = (out as { jobId: string }).jobId;
    const job = (await sql((t) => t.query(`SELECT current_department, stage, source FROM job WHERE id = $1`, [jobId]))).rows[0];
    expect(job).toMatchObject({ current_department: 'customs', source: 'email' });
    const tasks = (await D.get('/tasks')).body.items ?? (await D.get('/tasks')).body.tasks ?? [];
    const t = (Array.isArray(tasks) ? tasks : []).find((x: { title: string }) => x.title.startsWith('New customs request'));
    expect(t, JSON.stringify(Object.keys((await D.get('/tasks')).body))).toBeTruthy();
    expect(t.module).toBe('customs');
    expect(t.deadline).toMatch(/^2026-11-29/);
    const own = await sql(async (tx) => (await tx.query(`SELECT user_id, due_on FROM user_task WHERE title LIKE 'New customs request%' AND link = $1`, [`/jobs/${jobId}`])).rows);
    expect(own.map((r) => r.user_id)).toEqual([dId]);
  });

  it('a second mail that names the job by its reference lands on that job, not on a new one', async () => {
    const first = await inbound(mail({ subject: 'Customs clearance for container MSKU1234565', body: 'Please clear this import shipment through customs.' })) as { jobId: string; reference: string };
    const again = await inbound(mail({ subject: `[${first.reference}] more documents`, body: 'Here are the customs documents you asked for: the packing list and the invoice.' })) as { jobId: string };
    expect(again.jobId).toBe(first.jobId);
    expect(Number((await sql((t) => t.query(`SELECT count(*) AS n FROM job WHERE source = 'email'`))).rows[0].n)).toBe(2);
  });

  it('a mail that is not about a shipment or customs is left alone', async () => {
    const out = await inbound(mail({ subject: 'Lunch on Thursday?', body: 'Are you free for lunch?' }));
    expect(out.kind).not.toBe('enquiry');
  });
});

describe('the clearance timeline, the manifest step and the document deadlines', () => {
  async function saJob(etaHours: number, origin = 'CN') {
    await sql(async (t) => { await enableCountry(t, 'user:test', 'SA').catch(() => undefined); });
    const jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: origin, destination_country: 'SA', commodity: 'Tiles' })).body.id as string;
    const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`TL-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
    await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = 'SADMM', origin_port = $3 WHERE id = $1`, [jobId, shipment, `${origin}SHA`]));
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', $2, 'UTC')`, [shipment, new Date(NOW.getTime() + etaHours * 3_600_000)]));
    return { jobId, shipment };
  }
  const step = (t: Awaited<ReturnType<typeof clearanceTimeline>>, key: string) => t.steps.find((s) => s.key === key)!;

  it('steps are counted back from the arrival with the profile’s figures; nothing is assumed where the profile has none', async () => {
    const j = await saJob(10 * 24);
    const t = await sql((tx) => clearanceTimeline(tx, j.jobId, NOW));
    expect(t.eta).toBe(new Date(NOW.getTime() + 240 * 3_600_000).toISOString());
    expect(step(t, 'pack').due).toBe(new Date(NOW.getTime() + 5 * 24 * 3_600_000).toISOString()); // ETA minus 5 days (the Saudi profile)
    expect(step(t, 'declaration').due).toBe(new Date(NOW.getTime() + 168 * 3_600_000).toISOString()); // ETA minus 72 h
    expect(step(t, 'manifest').due).toBe(new Date(NOW.getTime() + 168 * 3_600_000).toISOString()); // distant origin: 72 h
    expect(t.warnings).toEqual([]);
    expect(step(t, 'gate_out').due).toBeNull();
  });

  it('a nearby origin whose manifest exists later than the declaration is due: a warning, never a block', async () => {
    await sql(async (tx) => { const p = (await tx.query(`SELECT fields FROM country_profile_version WHERE country = 'SA' AND region = '' ORDER BY version DESC LIMIT 1`)).rows[0].fields; await saveProfile(tx, 'user:test', 'SA', { ...p, near_origin_countries: { value: ['AE'], source: 'test', as_of: '2026-11-28' } }, null); });
    const j = await saJob(10 * 24, 'AE');
    const t = await sql((tx) => clearanceTimeline(tx, j.jobId, NOW));
    expect(t.warnings[0]).toMatch(/the declaration is due 72 hours before arrival, but from this origin the manifest only exists 24 hours before arrival: the deadline cannot be met/i);
    expect(step(t, 'manifest').due).toBe(new Date(NOW.getTime() + (240 - 24) * 3_600_000).toISOString());
  });

  it('from three days before arrival a task every day until the manifest is found; at one day it goes to the Owners too; a manifest number stops it', async () => {
    const j = await saJob(60); // 2.5 days away
    expect(await sql((tx) => manifestTick(tx, j.jobId, NOW))).toEqual(['manifest task']);
    expect(await sql((tx) => manifestTick(tx, j.jobId, NOW))).toEqual([]); // once a day
    const near = await saJob(20);
    expect(await sql((tx) => manifestTick(tx, near.jobId, NOW))).toEqual(['manifest task', 'manifest escalated']);
    const far = await saJob(120);
    expect(await sql((tx) => manifestTick(tx, far.jobId, NOW))).toEqual([]);
    await D.req('PUT', `/jobs/${j.jobId}/declaration/header`, { manifest_no: 'MAN-77', rotation_no: null, arrival_date: null });
    expect(await sql((tx) => manifestTick(tx, j.jobId, new Date(NOW.getTime() + 86_400_000)))).toEqual([]);
  });

  it('the release chain records the delivery order, the port invoices and the gate-out; a truck appointment before they are in is a recorded warning', async () => {
    const j = await saJob(48);
    const before = (await D.get(`/jobs/${j.jobId}/timeline`)).body.chain;
    expect(before.truck_problems.join(' ')).toMatch(/delivery order is not recorded/);
    expect((await D.post(`/jobs/${j.jobId}/chain/truck_appointment`, { at: '2026-12-01T08:00:00Z' })).status).toBe(200);
    expect((await sql((tx) => tx.query(`SELECT count(*)::int AS n FROM job_event WHERE job_id = $1 AND kind = 'chain.warning'`, [j.jobId]))).rows[0].n).toBe(1);
    for (const s of ['delivery_order', 'port_invoices', 'gate_out']) expect((await D.post(`/jobs/${j.jobId}/chain/${s}`, {})).status).toBe(200);
    expect((await D.post(`/jobs/${j.jobId}/chain/bogus`, {})).status).toBe(400);
    const t = (await D.get(`/jobs/${j.jobId}/timeline`)).body;
    expect(t.timeline.steps.find((s: { key: string }) => s.key === 'gate_out').state).toBe('done');
  });

  it('the follow-up asks for missing documents by the pack deadline, and two days before arrival tells the Owners', async () => {
    const j = await saJob(40); // the pack deadline (ETA minus 5 days) is already behind us
    await sql((tx) => tx.query(`INSERT INTO job_document_item (tenant_id, job_id, doc_type, status, requested_at, next_followup_at, created_by) VALUES (app_current_tenant(), $1, 'packing_list', 'requested', $2, $3, 'test')`, [j.jobId, NOW, new Date(NOW.getTime() + 10 * 86_400_000)]));
    await sql((tx) => followupTick(tx, NOW));
    const next = (await sql((tx) => tx.query(`SELECT next_followup_at FROM job_document_item WHERE job_id = $1`, [j.jobId]))).rows[0].next_followup_at as Date;
    expect(next.getTime()).toBeLessThanOrEqual(NOW.getTime()); // brought forward from ten days away: the pack deadline has passed
    expect(Number((await sql((tx) => tx.query(`SELECT count(*) AS n FROM user_task WHERE link = $1 AND title LIKE '%2 days before arrival%'`, [`/jobs/${j.jobId}`]))).rows[0].n)).toBeGreaterThan(0);
    const far = await saJob(24 * 12); // twelve days out: the pack is due in seven, so the reminder is brought forward to then, not to now
    await sql((tx) => tx.query(`INSERT INTO job_document_item (tenant_id, job_id, doc_type, status, requested_at, next_followup_at, created_by) VALUES (app_current_tenant(), $1, 'packing_list', 'requested', $2, $3, 'test')`, [far.jobId, NOW, new Date(NOW.getTime() + 20 * 86_400_000)]));
    await sql((tx) => followupTick(tx, NOW));
    const n2 = (await sql((tx) => tx.query(`SELECT next_followup_at FROM job_document_item WHERE job_id = $1`, [far.jobId]))).rows[0].next_followup_at as Date;
    expect(n2.toISOString()).toBe(new Date(NOW.getTime() + 7 * 86_400_000).toISOString());
  });

  it('the Customs home shows my declarations by status, what is due in 48 hours, audit findings waiting and the clearance board; the Insights report carries the measures', async () => {
    const j = await saJob(30);
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [{ description_en: 'Tiles', description_ar: null, hs_code: null, origin_country: 'CN', quantity: 1, unit: null, value: 100, net_weight_kg: null, permits: [] }] });
    await sql((t) => t.query(`INSERT INTO job_free_time (tenant_id, job_id, kind, start_event, start_date, free_days, source, set_by) VALUES (app_current_tenant(), $1, 'port_storage', 'Discharge', $2, 4, 'entered', 'test')`, [j.jobId, new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)])); // two days ago with four free days: one left today (the API runs on the real clock)
    const home = (await D.get('/modules/customs/home')).body;
    expect(home.customs.by_status.find((x: { status: string }) => x.status === 'draft').n).toBeGreaterThan(0);
    const row = home.customs.board.find((b: { job_id: string }) => b.job_id === j.jobId);
    expect(row).toMatchObject({ free_days_left: 1, stage: expect.any(String) });
    expect(row.next_action).toBeTruthy();
    expect(home.customs.deadlines.some((x: { job_id: string; what: string }) => x.job_id === j.jobId && /Free time/.test(x.what))).toBe(true);
    expect(home.customs.audit_open).toBe(0);
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'submitted', submitted_at = $2 WHERE job_id = $1`, [j.jobId, NOW]));
    const rep = (await O.get('/insights/customs')).body;
    expect(rep.filed).toBeGreaterThanOrEqual(1);
    expect(rep.preArrivalDeclarationRate.percent).toBe(100);
    expect(rep.definitions.preArrivalDeclarationRate).toMatch(/before the arrival/);
    expect(rep.avoidableStorageAndDemurrageAmount.amount).toBeNull();
    expect((await O.get('/insights')).body.reports).toContain('customs');
  });
});
