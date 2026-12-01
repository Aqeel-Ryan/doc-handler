import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { parseStatusMail, proposeEvents, saveLeg } from '@marsa/module-tracking';
import { statusMailToInbox } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Phase 5 through the real routes: milestones, the port-event queue (mail, CSV, sandbox), alerts, customer drafts, visibility, and pre-notifications. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, deps: ReturnType<typeof testDeps>;
let owner: Client, A: Client, B: Client, ops: Client, fin: Client;
const ids: Record<string, string> = {};
const run = randomUUID().slice(0, 6);
const form = (csv: string, name = 'events.csv') => { const f = new FormData(); f.set('file', new Blob([csv]), name); return f; };
const C1 = 'MSKU1234565', C2 = 'TGHU3456780';
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const alertsOf = async (c: Client, kind: string) => ((await c.get('/alerts?filter=all')).body as Array<{ kind: string; shipment_id: string }>).filter((a) => a.kind === kind);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'TrackingPort');
  deps = testDeps(db, () => new Date('2026-11-15T10:00:00Z'));
  api = await startApi(deps);
  const mk = async (r: 'owner' | 'sales_manager' | 'operations' | 'finance') => new Client(api.base).signIn((await newUser(db, T, r)).email);
  owner = await mk('owner'); A = await mk('sales_manager'); B = await mk('sales_manager'); ops = await mk('operations'); fin = await mk('finance');
  ids.a = (await A.post('/shipments', { reference: `TP-A-${run}` })).body.id;
  ids.b = (await B.post('/shipments', { reference: `TP-B-${run}` })).body.id;
  await sql((t) => t.query(`UPDATE shipment SET booking_no = '249871553', bl_no = 'HBL-A-9001' WHERE id = $1`, [ids.a]));
  await sql((t) => t.query(`UPDATE shipment SET booking_no = '777000111', bl_no = 'HBL-B-9002' WHERE id = $1`, [ids.b]));
  await sql((t) => t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_email, customer_name, shipment_id) VALUES (app_current_tenant(), $1, 'operations', 'in_transit', 'test', 'buyer@argus.example', 'Argus', $2)`, [`JOB-${run}`, ids.a]));
});
afterAll(async () => { await api.close(); await db.end(); });

describe('milestones entered by a person', () => {
  it('records a fact once; the same fact again is a duplicate; a different time is a conflict that is not written over', async () => {
    const post = (b: object) => ops.post(`/shipments/${ids.a}/milestones`, b);
    const first = await post({ kind: 'departed', occurred_at: '2026-11-05T08:00:00Z' });
    expect(first.body).toMatchObject({ status: 'recorded' });
    expect((await post({ kind: 'departed', occurred_at: '2026-11-05T09:00:00Z' })).body).toMatchObject({ status: 'duplicate' });
    const conflict = await post({ kind: 'departed', occurred_at: '2026-11-08T09:00:00Z' });
    expect(conflict.body).toMatchObject({ status: 'conflict', existing: { source: 'manual' } });
    const list = (await ops.get(`/shipments/${ids.a}/milestones`)).body as Array<{ kind: string; occurredAt: string }>;
    expect(list.filter((m) => m.kind === 'departed')).toHaveLength(1);
    expect(list[0]!.occurredAt).toBe('2026-11-05T08:00:00.000Z');
  });
  it('a recorded departure moves a job waiting at "Awaiting departure" to "In transit"; a job anywhere else is left alone', async () => {
    const sh = (await A.post('/shipments', { reference: `TP-D-${run}` })).body.id as string;
    await sql((t) => t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_email, customer_name, shipment_id) VALUES (app_current_tenant(), $1, 'operations', 'awaiting_departure', 'test', 'd@argus.example', 'Argus', $2)`, [`JOB-D-${run}`, sh]));
    const stage = () => sql(async (t) => (await t.query(`SELECT stage FROM job WHERE shipment_id = $1`, [sh])).rows[0].stage as string);
    expect(await stage()).toBe('awaiting_departure');
    expect((await ops.post(`/shipments/${sh}/milestones`, { kind: 'departed', occurred_at: '2026-11-10T08:00:00Z' })).body.status).toBe('recorded');
    expect(await stage()).toBe('in_transit');
    const ev = await sql(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = (SELECT id FROM job WHERE shipment_id = $1) AND kind = 'job.stage'`, [sh])).rows);
    expect(JSON.stringify(ev)).toMatch(/the vessel departed on 10 Nov 2026/);
    // a job already past that step does not move back
    await sql((t) => t.query(`UPDATE job SET stage = 'arrival_notice' WHERE shipment_id = $1`, [sh]));
    await ops.post(`/shipments/${sh}/milestones`, { kind: 'gate_in', occurred_at: '2026-11-09T08:00:00Z' });
    expect(await stage()).toBe('arrival_notice');
  });
  it('each container has its own gate-out; a date a week ahead, an unknown kind and a bad date are refused', async () => {
    expect((await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'gate_out', occurred_at: '2026-11-14T08:00:00Z', container_no: C1 })).body.status).toBe('recorded');
    expect((await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'gate_out', occurred_at: '2026-11-14T09:00:00Z', container_no: C2 })).body.status).toBe('recorded');
    expect((await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'delivered', occurred_at: '2027-01-01T00:00:00Z' })).status).toBe(400);
    expect((await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'teleported', occurred_at: '2026-11-14' })).status).toBe(400);
    expect((await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'delivered', occurred_at: 'soon' })).status).toBe(400);
  });
  it('a fact out of order is recorded, with a warning', async () => {
    const r = await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'booking_confirmed', occurred_at: '2026-11-10T08:00:00Z' }); // after the departure
    expect(r.body.status).toBe('recorded');
    expect(r.body.warnings.join(' ')).toMatch(/dated after departed/);
  });
  it('an arrival moves the leg through the same history and the ETA-deviation alert', async () => {
    await saveLeg(db, T, ids.a!, { sequence: 1, vessel: 'MSC AURORA', latestDeparture: new Date('2026-11-05T08:00:00Z'), latestArrival: new Date('2026-11-12T08:00:00Z') }, 'manual', 'test', new Date('2026-11-05T09:00:00Z'));
    const before = (await alertsOf(A, 'arrival_moved')).length;
    const r = await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'arrived', occurred_at: '2026-11-14T08:00:00Z' }); // two days later than expected
    expect(r.body.status).toBe('recorded');
    const leg = await sql(async (t) => (await t.query(`SELECT latest_arrival, actual_arrival, update_source FROM shipment_leg WHERE shipment_id = $1`, [ids.a])).rows[0]);
    expect(leg.actual_arrival.toISOString()).toBe('2026-11-14T08:00:00.000Z'); // the actual, beside the estimate
    expect(leg.latest_arrival.toISOString()).toBe('2026-11-12T08:00:00.000Z'); // the estimate is not written over
    expect(leg.update_source).toBe('milestone');
    expect((await alertsOf(A, 'arrival_moved')).length).toBe(before + 1);
  });
  it('a hold alerts the people on the shipment at once; a release tells them too; the other manager is not told', async () => {
    await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'customs_held', occurred_at: '2026-11-15T07:00:00Z', cause: 'documents under review' });
    await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'customs_released', occurred_at: '2026-11-15T09:00:00Z' });
    const hold = await alertsOf(A, 'customs_hold');
    expect(hold).toHaveLength(1);
    expect(((await A.get('/alerts?filter=all')).body as Array<{ kind: string; data: { cause?: string } }>).find((a) => a.kind === 'customs_hold')!.data.cause).toBe('documents under review');
    expect((await alertsOf(A, 'milestone')).length).toBeGreaterThanOrEqual(1);
    expect(await alertsOf(B, 'customs_hold')).toHaveLength(0);
  });
  it('a milestone the customer cares about makes ONE draft status update (never sent), however many follow', async () => {
    const drafts = async () => sql(async (t) => (await t.query(`SELECT m.body, m.status FROM job_message m JOIN job j ON j.id = m.job_id WHERE j.shipment_id = $1 AND m.kind = 'status_update'`, [ids.a])).rows);
    const d = await drafts();
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ status: 'draft' });
    expect(d[0].body).toMatch(/Latest: /);
    // The state of the cargo is the milestone just recorded, not the (older) stage of the job: an arrival never says "on its way".
    expect(d[0].body).not.toMatch(/on its way/);
    expect(d[0].body).toMatch(/Where it stands: Your cargo has (arrived|been discharged)/);
    await ops.post(`/shipments/${ids.a}/milestones`, { kind: 'delivered', occurred_at: '2026-11-15T09:30:00Z' });
    expect(await drafts()).toHaveLength(1);
  });
  it('visibility and rights: B cannot see or enter on A\'s shipment (404); Finance reads but cannot enter (403)', async () => {
    expect((await B.get(`/shipments/${ids.a}/milestones`)).status).toBe(404);
    expect((await B.post(`/shipments/${ids.a}/milestones`, { kind: 'arrived', occurred_at: '2026-11-14' })).status).toBe(403); // a Sales manager does not enter milestones at all
    expect((await fin.get(`/shipments/${ids.a}/milestones`)).status).toBe(200);
    expect((await fin.post(`/shipments/${ids.a}/milestones`, { kind: 'arrived', occurred_at: '2026-11-14' })).status).toBe(403);
  });
  it('a wrong fact can be removed (audited)', async () => {
    const m = ((await ops.get(`/shipments/${ids.a}/milestones`)).body as Array<{ id: string; kind: string }>).find((x) => x.kind === 'booking_confirmed')!;
    expect((await ops.post(`/shipments/${ids.a}/milestones/${m.id}/remove`, {})).status).toBe(200);
    expect(((await ops.get(`/shipments/${ids.a}/milestones`)).body as Array<{ kind: string }>).some((x) => x.kind === 'booking_confirmed')).toBe(false);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'shipment.milestone_removed'`)).rows[0].n))).toBe(1);
  });
});

describe('the queue of port events', () => {
  const CSV = `Event,Date,Container,B/L,Booking\nDischarge,2026-11-12,${C1},,\nGate out,2026-11-13,,HBL-B-9002,\nDischarge,2026-11-12,TGHU9999995,,\nNonsense,2026-11-12,${C1},,\n`;
  it('a CSV: matched events wait for a person, unknown ones are kept unmatched, bad rows are explained, and the same file twice adds nothing', async () => {
    const r = await ops.req('POST', '/tracking/port-events/import', form(CSV));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ read: 3, problems: [{ line: 5 }] });
    expect(r.body.added + r.body.unmatched).toBe(3);
    const again = await ops.req('POST', '/tracking/port-events/import', form(CSV));
    expect(again.body).toMatchObject({ added: 0, unmatched: 0, duplicates: 3 });
  });
  it('a person confirms a proposed event: it becomes a milestone; confirming twice is refused; an unmatched one is assigned first', async () => {
    const proposed = (await ops.get('/tracking/port-events')).body as Array<{ id: string; kind: string; shipment_id: string }>;
    const ev = proposed.find((e) => e.shipment_id === ids.b)!;
    expect(ev).toMatchObject({ kind: 'gate_out' });
    const r = await ops.post(`/tracking/port-events/${ev.id}/confirm`, {});
    expect(r.body).toMatchObject({ status: 'recorded' });
    expect(((await ops.get(`/shipments/${ids.b}/milestones`)).body as Array<{ kind: string; source: string }>).find((m) => m.kind === 'gate_out')).toMatchObject({ source: 'csv' });
    expect((await ops.post(`/tracking/port-events/${ev.id}/confirm`, {})).status).toBe(400);
    const unmatched = ((await ops.get('/tracking/port-events?status=unmatched')).body as Array<{ id: string; container_no: string }>).find((e) => e.container_no === 'TGHU9999995')!;
    expect((await ops.post(`/tracking/port-events/${unmatched.id}/confirm`, {})).status).toBe(400); // choose the shipment first
    expect((await ops.post(`/tracking/port-events/${unmatched.id}/assign`, { shipment_id: ids.b })).status).toBe(200);
    expect((await ops.post(`/tracking/port-events/${unmatched.id}/confirm`, {})).body.status).toBe('recorded');
  });
  it('a status mail is read for facts and queued; confirming a fact already on record adds nothing and says so', async () => {
    const events = parseStatusMail({ subject: 'Status', body: `Booking no 249871553: the vessel has sailed on 5 Nov 2026.`, date: new Date('2026-11-15T08:00:00Z') });
    expect(events).toHaveLength(1);
    const r = await proposeEvents(db, T, events, 'email', 'system:status-mail');
    expect(r.added).toBe(1);
    const ev = ((await ops.get('/tracking/port-events')).body as Array<{ id: string; source: string; kind: string }>).find((e) => e.source === 'email')!;
    expect(ev.kind).toBe('departed');
    const c = await ops.post(`/tracking/port-events/${ev.id}/confirm`, {});
    expect(c.body.status).toBe('duplicate'); // the departure was entered by hand earlier
    expect(((await ops.get('/tracking/port-events?status=all')).body as Array<{ id: string; note: string }>).find((e) => e.id === ev.id)!.note).toMatch(/Already on record/);
  });
  it('a status read from a mail leaves a trail: confirming accepts it, dismissing overrides it', async () => {
    const calls = [{ label: 'status_mail', model: 'claude-haiku-5-5', promptVersion: null, recordingId: 'a'.repeat(32), usageIds: [] }];
    await proposeEvents(db, T, [{ kind: 'discharged', occurredAt: new Date('2026-11-15T10:00:00Z'), bookingNo: '777000111' }, { kind: 'arrived', occurredAt: new Date('2026-11-16T10:00:00Z'), bookingNo: '777000111' }], 'email', 'system:status-mail-model', new Date(), { via: 'model', calls, mailRef: '<m-1@carrier.test>' });
    const list = (await ops.get('/tracking/port-events')).body as Array<{ id: string; kind: string; occurred_at: string }>;
    const dis = list.find((e) => e.kind === 'discharged' && e.occurred_at.startsWith('2026-11-15'))!, arr = list.find((e) => e.kind === 'arrived' && e.occurred_at.startsWith('2026-11-16'))!;
    const rec = async (id: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM ai_suggestion WHERE kind = 'status_reading' AND subject_id = $1`, [id])).rows[0]);
    expect(await rec(dis.id)).toMatchObject({ source: 'model', model: 'claude-haiku-5-5', recording_id: 'a'.repeat(32), decision: 'pending', subject_type: 'port_event' });
    expect((await rec(dis.id)).input_refs).toMatchObject({ mail_message_id: '<m-1@carrier.test>' });
    await ops.post(`/tracking/port-events/${dis.id}/confirm`, {});
    await ops.post(`/tracking/port-events/${arr.id}/dismiss`, {});
    expect(await rec(dis.id)).toMatchObject({ decision: 'accepted' });
    expect(await rec(arr.id)).toMatchObject({ decision: 'overridden' });
  });
  it('a person can dismiss an event', async () => {
    await proposeEvents(db, T, [{ kind: 'discharged', occurredAt: new Date('2026-11-14T10:00:00Z'), bookingNo: '777000111' }], 'email', 'system:status-mail');
    const ev = ((await ops.get('/tracking/port-events')).body as Array<{ id: string; kind: string }>).find((e) => e.kind === 'discharged')!;
    expect((await ops.post(`/tracking/port-events/${ev.id}/dismiss`, {})).status).toBe(200);
    expect((await ops.post(`/tracking/port-events/${ev.id}/dismiss`, {})).status).toBe(400);
  });
  it('the queue follows shipment scope: A sees A\'s events, not B\'s, and never an unmatched one', async () => {
    await proposeEvents(db, T, [{ kind: 'arrived', occurredAt: new Date('2026-11-14T10:00:00Z'), bookingNo: '777000111' }, { kind: 'arrived', occurredAt: new Date('2026-11-14T10:00:00Z'), containerNo: 'ZZZU0000005' }], 'email', 'system:status-mail');
    const seen = async (c: Client) => ((await c.get('/tracking/port-events?status=all')).body as Array<{ shipment_id: string | null }>);
    expect((await seen(A)).some((e) => e.shipment_id === ids.b)).toBe(false);
    expect((await seen(A)).some((e) => e.shipment_id === null)).toBe(false);
    expect((await seen(B)).some((e) => e.shipment_id === ids.b)).toBe(true);
    expect((await seen(ops)).some((e) => e.shipment_id === null)).toBe(true);
  });
  it('the sandbox plays its script into the same queue, but only once the company chooses it', async () => {
    expect((await ops.post('/tracking/port-events/sandbox', { container_no: C1, bl_no: 'HBL-A-9001' })).status).toBe(409);
    expect((await owner.post('/tracking/port-settings', { adapter: 'sandbox', settings: {} })).status).toBe(200);
    const r = await ops.post('/tracking/port-events/sandbox', { container_no: 'MSKU7654328', bl_no: 'HBL-B-9002' });
    expect(r.body).toMatchObject({ added: 4 });
    expect(((await ops.get('/tracking/port-events')).body as Array<{ source: string }>).filter((e) => e.source === 'sandbox')).toHaveLength(4);
  });
});

describe('the port adapter settings', () => {
  it('only Owner may change them; credentials are named, never stored; the real port system says it is not connected', async () => {
    expect((await ops.post('/tracking/port-settings', { adapter: 'pcs', settings: {} })).status).toBe(403);
    expect((await owner.post('/tracking/port-settings', { adapter: 'pcs', settings: { username_env: 'hunter2-secret' } })).status).toBe(400);
    expect((await owner.post('/tracking/port-settings', { adapter: 'pcs', settings: { url: 'https://pcs.example', username_env: 'PCS_USER', password_env: 'PCS_PASS' } })).status).toBe(200);
    expect((await ops.get('/tracking/port-settings')).body).toMatchObject({ adapter: 'pcs', connected: false, note: expect.stringMatching(/not connected/) });
  });
});

describe('pre-notifications', () => {
  const pre = (c: Client, b: object = {}) => c.post(`/shipments/${ids.a}/prenotifications`, { direction: 'pickup', container_no: C1, terminal: 'Hamad Port', ...b });
  it('prepared, then updated: a change after export makes a new version that must be exported again', async () => {
    await owner.post('/tracking/port-settings', { adapter: 'manual', settings: {} });
    const p = await pre(ops, { pin: '1234', truck_plate: 'TRK 4471', slot_at: '2026-11-18T09:00:00Z' });
    expect(p.body.row).toMatchObject({ version: 1, status: 'prepared', pin: '1234' });
    const id = p.body.row.id;
    expect((await A.post(`/shipments/${ids.a}/prenotifications/${id}/export`, { version: 1 })).status).toBe(403); // only Owner, Manager, Operations export
    expect((await ops.post(`/shipments/${ids.a}/prenotifications/${id}/export`, { version: 7 })).status).toBe(400); // not the version that was shown
    const ex = await ops.post(`/shipments/${ids.a}/prenotifications/${id}/export`, { version: 1 });
    expect(ex.status).toBe(200);
    expect(ex.body).toMatchObject({ exported: true, note: expect.stringMatching(/Nothing was sent/) });
    expect(ex.body.pack).toContain('Container: MSKU1234565');
    expect(ex.body.pack).toContain('PIN: 1234');
    expect((await ops.post(`/shipments/${ids.a}/prenotifications/${id}/export`, { version: 1 })).status).toBe(400); // already exported
    const upd = await pre(ops, { slot_at: '2026-11-18T14:00:00Z' });
    expect(upd.body).toMatchObject({ changed: ['slot_at'], needsReexport: true, row: { version: 2, status: 'prepared' } });
    const unchanged = await pre(ops, { slot_at: '2026-11-18T14:00:00Z' });
    expect(unchanged.body).toMatchObject({ changed: [], row: { version: 2 } });
    const re = await ops.post(`/shipments/${ids.a}/prenotifications/${id}/export`, { version: 2 });
    expect(re.status).toBe(200);
    const list = (await ops.get(`/shipments/${ids.a}/prenotifications`)).body;
    expect(list.history.map((h: { what: string }) => h.what)).toEqual(['prepared', expect.stringMatching(/exported through manual/), expect.stringMatching(/updated after it was exported/), expect.stringMatching(/exported through manual/)]);
  });
  it('the sandbox accepts it with a made-up reference; the real port system refuses with a plain message and nothing is exported', async () => {
    await owner.post('/tracking/port-settings', { adapter: 'sandbox', settings: {} });
    const p = await pre(ops, { direction: 'delivery', container_no: C2 });
    const ok = await ops.post(`/shipments/${ids.a}/prenotifications/${p.body.row.id}/export`, { version: 1 });
    expect(ok.body.reference).toMatch(/^SANDBOX-[0-9A-F]{8}$/);
    await owner.post('/tracking/port-settings', { adapter: 'pcs', settings: {} });
    const q = await pre(ops, { direction: 'pickup', container_no: C2 });
    const no = await ops.post(`/shipments/${ids.a}/prenotifications/${q.body.row.id}/export`, { version: 1 });
    expect(no.status).toBe(400);
    expect(JSON.stringify(no.body)).toMatch(/not connected/);
    expect(((await ops.get(`/shipments/${ids.a}/prenotifications`)).body.rows as Array<{ id: string; status: string }>).find((r) => r.id === q.body.row.id)!.status).toBe('prepared');
  });
  it('a bad container number is refused; B cannot see A\'s; a cancelled one leaves the list', async () => {
    expect((await pre(ops, { container_no: 'NOPE' })).status).toBe(400);
    expect((await B.get(`/shipments/${ids.a}/prenotifications`)).status).toBe(404);
    const p = await pre(ops, { direction: 'delivery', container_no: C1 });
    expect((await ops.post(`/shipments/${ids.a}/prenotifications/${p.body.row.id}/cancel`, {})).status).toBe(200);
    expect(((await ops.get(`/shipments/${ids.a}/prenotifications`)).body.rows as Array<{ id: string }>).some((r) => r.id === p.body.row.id)).toBe(false);
  });
});

describe('a status mail with no usable reference', () => {
  it('becomes an Inbox item for a person (once per mail), never dropped', async () => {
    const mail = { messageId: `<nr-${run}@carrier.example>`, from: 'ops@carrier.example', date: new Date('2026-11-14T08:00:00Z'), subject: 'Discharge update', body: 'Your shipment was discharged yesterday.' };
    const id = await statusMailToInbox(db, T, mail, 'it states a status but gives no container, B/L or booking number we can tie to a shipment');
    expect(id).toBeTruthy();
    expect(await statusMailToInbox(db, T, mail, 'again')).toBeNull(); // the same mail is not made twice
    const items = (await owner.get('/inbox/items?scope=all')).body as Array<{ id: string; subject: string; reason: string }>;
    const it = items.find((x) => x.id === id)!;
    expect(it.subject).toBe('Discharge update');
    expect(it.reason).toMatch(/could not tie to a shipment/);
  });
});
