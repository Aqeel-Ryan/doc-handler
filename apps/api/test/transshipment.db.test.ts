import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { codify } from '@marsa/kernel';
import * as tracking from '@marsa/module-tracking';
import { collectTargets, listLegs, listMilestones, parseStatusMail, recordMilestone, saveLeg, setTrackingSettings } from '@marsa/module-tracking';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Transshipment, scenarios 1-10 (docs/plans/TRANSSHIPMENT.md). A shipment is a chain of legs; an event at a hub is not an arrival. Each scenario is written against the
 * behaviour the product must have. A scenario that does not hold yet is marked `it.fails` (never skipped), and flips to a plain `it` when the fix is in.
 * Document-level scenarios (the B/L, booking and arrival notice read together) are in packages/module-consistency/test/transshipment.unit.test.ts and
 * packages/module-workflow/test/transshipment-docs.unit.test.ts.
 */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, ops: Client, opsId: string;
const NOW = new Date('2026-11-15T10:00:00Z');
const run = randomUUID().slice(0, 6);
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const C1 = 'MSKU1234565', C2 = 'TGHU3456780';
const d = (s: string) => new Date(s);
const T_ = (m: string) => (tracking as Record<string, any>)[m] as (...a: any[]) => Promise<any>;

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Transship');
  api = await startApi(testDeps(db, () => NOW));
  const u = await newUser(db, T, 'operations');
  opsId = u.id;
  ops = await new Client(api.base).signIn(u.email);
  await setTrackingSettings(db, T, { enabled: true }, 'user:test');
});
afterAll(async () => { await api.close(); await db.end(); });

interface LegSpec { sequence: number; mode?: string; kind?: string; vessel?: string; imo?: string; voyage?: string; loadPort: string; dischargePort: string; dep?: string; arr?: string }
/** A shipment with its job (a customer to tell), the people on it, and its planned legs. */
async function shipment(legs: LegSpec[], opts: { dest?: string } = {}) {
  const id = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'import', 'FCL', 'CN', 'QA') RETURNING id`, [`TS-${run}-${randomUUID().slice(0, 5)}`])).rows[0].id as string);
  await sql((t) => t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_email, customer_name, shipment_id, destination_port) VALUES (app_current_tenant(), $1, 'operations', 'in_transit', 'test', 'buyer@argus.example', 'Argus', $2, $3)`, [`JOB-${randomUUID().slice(0, 6)}`, id, opts.dest ?? 'Hamad']));
  await sql((t) => t.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'manual', 'system:test')`, [id, opsId]));
  for (const l of legs) {
    await saveLeg(db, T, id, { sequence: l.sequence, mode: l.mode, kind: l.kind, vessel: l.vessel, imo: l.imo, voyage: l.voyage, loadPort: l.loadPort, dischargePort: l.dischargePort,
      latestDeparture: l.dep ? d(l.dep) : undefined, latestArrival: l.arr ? d(l.arr) : undefined } as never, 'manual', 'user:test', NOW);
  }
  return id;
}
const drafts = (s: string) => sql(async (t) => (await t.query(`SELECT m.body, m.subject FROM job_message m JOIN job j ON j.id = m.job_id WHERE j.shipment_id = $1 AND m.kind = 'status_update' AND m.status = 'draft'`, [s])).rows as Array<{ body: string; subject: string }>);
const milestoneAlerts = (s: string) => sql(async (t) => (await t.query(`SELECT data FROM user_alert WHERE shipment_id = $1 AND kind = 'milestone'`, [s])).rows);
const tasks = (like: string, s: string) => sql(async (t) => (await t.query(`SELECT title, detail FROM user_task WHERE link = $2 AND (title ILIKE $1 OR detail ILIKE $1)`, [`%${like}%`, `/shipments/${s}`])).rows as Array<{ title: string; detail: string | null }>);
const check = (s: string, now: Date) => T_('checkTransshipments')(db, T, now, { shipmentId: s });
const rec = (s: string, m: Record<string, unknown>, now = NOW) => recordMilestone(db, T, s, { source: 'manual', ...m } as never, 'user:test', now) as Promise<any>;
const SHA_JEA_HAMAD: LegSpec[] = [
  { sequence: 1, kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: 'Jebel Ali', dep: '2026-11-01T08:00:00Z', arr: '2026-11-10T06:00:00Z' },
  { sequence: 2, kind: 'feeder', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port' },
];

describe('1. Shanghai → Jebel Ali (mother) → Hamad (feeder), FCL, 2 containers', () => {
  it('a discharge at Jebel Ali is a transshipment event on leg 1: it is not an arrival, and no customer draft or alert is made', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    const r = await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), containerNo: C1, location: 'Jebel Ali' });
    expect(r).toMatchObject({ status: 'recorded', kind: 'transshipment_discharged', legSequence: 1, notifiable: false });
    const kinds = (await listMilestones(db, T, s)).map((m) => m.kind);
    expect(kinds).not.toContain('discharged');
    expect(await drafts(s)).toHaveLength(0);
    expect(await milestoneAlerts(s)).toHaveLength(0);
  });
  it('through the real route too: the customer draft is false for the hub, true for the final port', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    const hub = await ops.post(`/shipments/${s}/milestones`, { kind: 'discharged', occurred_at: '2026-11-10T07:00:00Z', container_no: C1, location: 'Jebel Ali' });
    expect(hub.body).toMatchObject({ status: 'recorded', customer_draft: false });
    const fin = await ops.post(`/shipments/${s}/milestones`, { kind: 'discharged', occurred_at: '2026-11-15T07:00:00Z', container_no: C1, location: 'Hamad Port' });
    expect(fin.body).toMatchObject({ status: 'recorded', customer_draft: true });
    expect(await drafts(s)).toHaveLength(1);
  });
  it('the current leg follows the events, and the final ETA is "pending connection" until the feeder has an ETA of its own (never the mother vessel\'s)', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    const voyage = (n: Date) => T_('voyageState')(db, T, s, n);
    expect(await voyage(NOW)).toMatchObject({ currentLeg: 1, finalEta: { at: null, state: 'pending_connection' } });
    await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), location: 'Jebel Ali' });
    expect(await voyage(NOW)).toMatchObject({ currentLeg: 2, finalEta: { at: null, state: 'pending_connection' } });
    await saveLeg(db, T, s, { sequence: 2, vessel: 'X-PRESS FEED', voyage: 'V77', latestDeparture: d('2026-11-12T08:00:00Z'), latestArrival: d('2026-11-15T09:00:00Z') }, 'manual', 'user:test', NOW);
    expect(await voyage(NOW)).toMatchObject({ currentLeg: 2, finalEta: { at: d('2026-11-15T09:00:00Z'), state: 'known' } });
  });
  it('AIS watches the vessel of the current leg: the mother vessel before the hub, the feeder after it', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    await saveLeg(db, T, s, { sequence: 2, vessel: 'X-PRESS FEED', imo: '9345678', latestArrival: d('2026-11-15T09:00:00Z') }, 'manual', 'user:test', NOW);
    const names = async () => (await collectTargets(db, [T])).filter((x) => x.shipmentId === s).map((x) => x.vessel);
    expect(await names()).toEqual(['MSC AURORA']);
    await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), location: 'Jebel Ali' });
    expect(await names()).toEqual(['X-PRESS FEED']);
  });
  it('actual times do not overwrite the estimates: the leg keeps its latest estimate beside the actual', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), location: 'Jebel Ali' });
    const [leg1] = await listLegs(db, T, s);
    expect(leg1).toMatchObject({ actualArrival: d('2026-11-10T07:00:00Z'), latestArrival: d('2026-11-10T06:00:00Z') });
  });
});

describe('2. one container rolled at Jebel Ali onto a feeder 5 days later', () => {
  it('"possibly rolled" is raised as a task for the container with no LOAD on the connecting vessel (never assumed), and not for the one that did load', async () => {
    const s = await shipment([...SHA_JEA_HAMAD.slice(0, 1), { sequence: 2, kind: 'feeder', vessel: 'X-PRESS FEED', voyage: 'V77', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port', dep: '2026-11-12T08:00:00Z', arr: '2026-11-15T09:00:00Z' }]);
    for (const c of [C1, C2]) await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), containerNo: c, location: 'Jebel Ali' });
    await rec(s, { kind: 'transshipment_loaded', occurredAt: d('2026-11-11T20:00:00Z'), containerNo: C1, location: 'Jebel Ali' });
    const out = await check(s, d('2026-11-13T12:00:00Z'));
    expect(out).toMatchObject({ rolled: 1 });
    const t = await tasks('possibly rolled', s);
    expect(t).toHaveLength(1);
    expect(JSON.stringify(t)).toContain(C2);
    expect(JSON.stringify(t)).not.toContain(C1);
    // a second run does not make a second task
    await check(s, d('2026-11-13T18:00:00Z'));
    expect(await tasks('possibly rolled', s)).toHaveLength(1);
  });
  it('a container put on a later feeder by a person gets its own ETA, and a delay draft for the customer is made (drafted, never sent)', async () => {
    const s = await shipment([...SHA_JEA_HAMAD.slice(0, 1), { sequence: 2, kind: 'feeder', vessel: 'X-PRESS FEED', voyage: 'V77', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port', dep: '2026-11-12T08:00:00Z', arr: '2026-11-15T09:00:00Z' }]);
    const put = await ops.post(`/shipments/${s}/voyage/legs/2/containers/${C2}`, { vessel: 'X-PRESS SECOND', voyage: 'V81', latest_departure: '2026-11-17T08:00:00Z', latest_arrival: '2026-11-20T09:00:00Z' });
    expect(put.body).toMatchObject({ delay: true, customer_draft: true });
    const state = await T_('voyageState')(db, T, s, NOW);
    expect(state.containers.find((c: any) => c.containerNo === C2)).toMatchObject({ vessel: 'X-PRESS SECOND', eta: d('2026-11-20T09:00:00Z') });
    const dr = await drafts(s);
    expect(dr).toHaveLength(1);
    expect(dr[0]!.body).toMatch(/delay|later/i);
    expect(dr[0]!.body).toContain(C2);
    // the timeline line that says the draft was made is a message template with an Arabic entry (the web shows it in Arabic on an Arabic screen)
    const ev = await sql(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = (SELECT id FROM job WHERE shipment_id = $1) AND kind = 'tracking.notice_drafted'`, [s])).rows as Array<{ summary: string }>);
    expect(ev).toHaveLength(1);
    expect(codify(ev[0]!.summary)).toMatchObject({ code: 'The connection changed: a status update to the customer is drafted for you to review and send.' });
  });
});

describe('3. two containers on one B/L connect on different feeders and arrive on different days', () => {
  it('each container has its own connecting vessel and ETA, and arrives on its own day; the final ETA is the last one', async () => {
    const s = await shipment(SHA_JEA_HAMAD.slice(0, 1).concat([{ sequence: 2, kind: 'feeder', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port' }]));
    await T_('saveLegContainer')(db, T, s, 2, C1, { vessel: 'FEEDER A', voyage: 'A1', latestArrival: d('2026-11-15T09:00:00Z') }, 'manual', 'user:test', NOW);
    await T_('saveLegContainer')(db, T, s, 2, C2, { vessel: 'FEEDER B', voyage: 'B1', latestArrival: d('2026-11-20T09:00:00Z') }, 'manual', 'user:test', NOW);
    const st = await T_('voyageState')(db, T, s, NOW);
    expect(st.containers.map((c: any) => [c.containerNo, c.vessel])).toEqual([[C1, 'FEEDER A'], [C2, 'FEEDER B']]);
    expect(st.finalEta).toMatchObject({ at: d('2026-11-20T09:00:00Z'), state: 'known' });
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-15T10:00:00Z'), containerNo: C1, location: 'Hamad Port' })).toMatchObject({ status: 'recorded', kind: 'arrived', legSequence: 2, notifiable: true });
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-20T10:00:00Z'), containerNo: C2, location: 'Hamad Port' }, d('2026-11-21T00:00:00Z'))).toMatchObject({ status: 'recorded', kind: 'arrived', legSequence: 2 });
  });
});

describe('4. double transshipment: Rotterdam → Algeciras → Jebel Ali → Hamad', () => {
  it('two hub discharges are two facts on two legs (neither a duplicate of the other), and only the last port is an arrival', async () => {
    const s = await shipment([
      { sequence: 1, kind: 'main', vessel: 'MAERSK A', loadPort: 'Rotterdam', dischargePort: 'Algeciras' },
      { sequence: 2, kind: 'main', vessel: 'MAERSK B', loadPort: 'Algeciras', dischargePort: 'Jebel Ali' },
      { sequence: 3, kind: 'feeder', vessel: 'FEEDER C', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port' },
    ]);
    const a = await rec(s, { kind: 'discharged', occurredAt: d('2026-11-05T07:00:00Z'), containerNo: C1, location: 'Algeciras' });
    const b = await rec(s, { kind: 'discharged', occurredAt: d('2026-11-12T07:00:00Z'), containerNo: C1, location: 'Jebel Ali' });
    expect(a).toMatchObject({ status: 'recorded', kind: 'transshipment_discharged', legSequence: 1 });
    expect(b).toMatchObject({ status: 'recorded', kind: 'transshipment_discharged', legSequence: 2 });
    const st = await T_('voyageState')(db, T, s, NOW);
    expect(st.currentLeg).toBe(3);
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-15T07:00:00Z'), containerNo: C1, location: 'Hamad Port' })).toMatchObject({ kind: 'discharged', legSequence: 3, notifiable: true });
  });
});

describe('5. the carrier changes the hub mid-voyage (Jebel Ali → Salalah) and says so in a status mail', () => {
  it('the mail reader returns the place of the discharge, so the event can be matched to a leg', () => {
    const ev = parseStatusMail({ subject: 'MSKU1234565 update', body: 'Container MSKU1234565 was discharged at Salalah for transshipment on 2026-11-10.', date: d('2026-11-10T09:00:00Z') });
    expect(ev[0]).toMatchObject({ kind: 'transshipment_discharged', location: 'Salalah', containerNo: C1 });
  });
  it('a hub that is not the planned one is recorded, flagged for a person, and makes a task and a delay draft; the planned leg is not rewritten on a guess', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    const post = await ops.post(`/shipments/${s}/milestones`, { kind: 'transshipment_discharged', occurred_at: '2026-11-10T07:00:00Z', container_no: C1, location: 'Salalah' });
    expect(post.body).toMatchObject({ status: 'recorded', hubChanged: { planned: 'AEJEA', actual: 'OMSLL' }, notifiable: false, customer_draft: true });
    expect((await tasks('hub', s))).toHaveLength(1);
    const dr = await drafts(s);
    expect(dr).toHaveLength(1);
    expect(dr[0]!.body).toMatch(/Salalah/);
    expect((await listLegs(db, T, s))[0]).toMatchObject({ dischargePort: 'Jebel Ali' });
  });
});

describe('7. through Hamad to Kuwait: Qatar is the hub, not the destination', () => {
  const KW: LegSpec[] = [
    { sequence: 1, kind: 'main', vessel: 'MSC AURORA', loadPort: 'Shanghai', dischargePort: 'Hamad Port', arr: '2026-11-10T06:00:00Z' },
    { sequence: 2, kind: 'feeder', vessel: 'MILAHA FEEDER', loadPort: 'Hamad Port', dischargePort: 'Shuwaikh' },
  ];
  it('a discharge at Hamad is a hub event (no arrived, no draft); the arrival is at Shuwaikh', async () => {
    const s = await shipment(KW, { dest: 'Shuwaikh' });
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), containerNo: C1, location: 'Hamad Port' })).toMatchObject({ kind: 'transshipment_discharged', notifiable: false });
    expect(await drafts(s)).toHaveLength(0);
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-14T07:00:00Z'), containerNo: C1, location: 'Shuwaikh' })).toMatchObject({ kind: 'arrived', notifiable: true });
  });
  it('the shipment can be marked as passing THROUGH Qatar, separate from an import into it', async () => {
    const s = await shipment(KW, { dest: 'Shuwaikh' });
    const col = await sql(async (t) => (await t.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'shipment' AND column_name = 'transit_through_country'`)).rows);
    expect(col).toHaveLength(1);
    await sql((t) => t.query(`UPDATE shipment SET transit_through_country = true WHERE id = $1`, [s]));
  });
});

describe('8. Arabic status mail: discharged at the hub for transshipment', () => {
  it('reads as a transshipment discharge at the named hub, not as an arrival', () => {
    const ev = parseStatusMail({ subject: 'تحديث الحاوية MSKU1234565', body: 'تم تفريغ الحاوية MSKU1234565 في ميناء جبل علي للترانزيت بتاريخ 2026-11-10.', date: d('2026-11-10T09:00:00Z') });
    expect(ev[0]).toMatchObject({ kind: 'transshipment_discharged', containerNo: C1 });
    expect(String(ev[0]!.location)).toContain('جبل علي');
  });
});

describe('9. air: Incheon → Dubai → Doha, two flights on the AWB routing', () => {
  const AIR: LegSpec[] = [
    { sequence: 1, mode: 'air', kind: 'main', voyage: 'EK323', loadPort: 'ICN', dischargePort: 'DXB', dep: '2026-11-10T01:00:00Z', arr: '2026-11-10T06:30:00Z' },
    { sequence: 2, mode: 'air', kind: 'main', voyage: 'QR1011', loadPort: 'DXB', dischargePort: 'DOH', dep: '2026-11-10T14:00:00Z', arr: '2026-11-10T15:15:00Z' },
  ];
  it('legs carry mode = air; landing at Dubai is a hub event; landing at Doha is the arrival', async () => {
    const s = await shipment(AIR);
    expect((await listLegs(db, T, s)).map((l: any) => l.mode)).toEqual(['air', 'air']);
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T06:40:00Z'), location: 'DXB' })).toMatchObject({ kind: 'transshipment_discharged', legSequence: 1, notifiable: false });
    expect((await T_('voyageState')(db, T, s, NOW)).currentLeg).toBe(2);
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-10T15:20:00Z'), location: 'DOH' })).toMatchObject({ kind: 'arrived', legSequence: 2, notifiable: true });
  });
});

describe('10. long dwell: a container sits at the hub beyond the threshold with no connecting vessel', () => {
  it('raises one task when the dwell passes the company threshold (72 h by default), and none before', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    await rec(s, { kind: 'discharged', occurredAt: d('2026-11-05T07:00:00Z'), containerNo: C1, location: 'Jebel Ali' });
    expect(await check(s, d('2026-11-07T07:00:00Z'))).toMatchObject({ dwell: 0 });
    expect(await check(s, d('2026-11-09T07:00:00Z'))).toMatchObject({ dwell: 1 });
    expect(await check(s, d('2026-11-10T07:00:00Z'))).toMatchObject({ dwell: 0 }); // already raised
    expect(await tasks('for over 72 hours', s)).toHaveLength(1);
  });
  it('the threshold is a company setting', async () => {
    const t0 = await T_('trackingSettings')(db, T);
    expect(t0).toMatchObject({ dwellHours: 72 });
    await setTrackingSettings(db, T, { dwellHours: 24 } as never, 'user:test');
    expect(await T_('trackingSettings')(db, T)).toMatchObject({ dwellHours: 24 });
    await setTrackingSettings(db, T, { dwellHours: 72 } as never, 'user:test');
  });
});

describe('the old behaviour is kept for events with no known leg', () => {
  it('a plain arrived with no location is still the arrival of the shipment, a duplicate is still a duplicate and a different time is still a conflict', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-14T08:00:00Z') })).toMatchObject({ status: 'recorded' });
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-14T09:00:00Z') })).toMatchObject({ status: 'duplicate' });
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-12T09:00:00Z') })).toMatchObject({ status: 'conflict' });
  });
});

describe('a place that is named but is not the final port is never an arrival', () => {
  it('"Atlantis Harbour" (in no table, on no leg): recorded as an unrecognised discharge with the place as written and no code, a task, and no arrival, alert or draft', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    const r = await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), containerNo: C1, location: 'Atlantis Harbour' });
    expect(r).toMatchObject({ status: 'recorded', kind: 'unrecognised_discharge', unrecognised: true, notifiable: false, legSequence: null });
    const [m] = await listMilestones(db, T, s);
    expect(m).toMatchObject({ kind: 'unrecognised_discharge', location: 'Atlantis Harbour', locationCode: null });
    expect((await listMilestones(db, T, s)).some((x) => ['arrived', 'discharged'].includes(x.kind))).toBe(false);
    expect(await drafts(s)).toHaveLength(0);
    expect(await milestoneAlerts(s)).toHaveLength(0);
    expect(await tasks('Unrecognised port', s)).toHaveLength(1);
    expect((await T_('voyageState')(db, T, s, NOW)).arrived).toBe(false);
  });
  it('"Port Klang" is a known port (MYPKG) that is not the final port and on no leg: still no arrival, with its code kept', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), location: 'Port Klang' })).toMatchObject({ kind: 'unrecognised_discharge', notifiable: false });
    expect((await listMilestones(db, T, s))[0]).toMatchObject({ kind: 'unrecognised_discharge', location: 'Port Klang', locationCode: 'MYPKG' });
    expect(await drafts(s)).toHaveLength(0);
  });
  it('through the real route the customer draft is false; the AIS watcher still has the vessel (nothing arrived)', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    const r = await ops.post(`/shipments/${s}/milestones`, { kind: 'arrived', occurred_at: '2026-11-10T07:00:00Z', location: 'Port Klang' });
    expect(r.body).toMatchObject({ status: 'recorded', kind: 'unrecognised_discharge', customer_draft: false });
    expect(await drafts(s)).toHaveLength(0);
    expect(await milestoneAlerts(s)).toHaveLength(0);
  });
  it('a known port that is neither the final port nor on any leg is the same: Dubai is not Hamad', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    expect(await rec(s, { kind: 'arrived', occurredAt: d('2026-11-10T07:00:00Z'), location: 'Dubai' })).toMatchObject({ kind: 'unrecognised_discharge', notifiable: false });
  });
  it('with no legs saved, the job\'s destination is the final port: Hamad is the arrival, Port Klang is not', async () => {
    const s = await shipment([]);
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z'), location: 'Port Klang' })).toMatchObject({ kind: 'unrecognised_discharge' });
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-11T07:00:00Z'), location: 'Hamad Port' })).toMatchObject({ kind: 'discharged', notifiable: true });
  });
  it('an event with NO place at all keeps today\'s behaviour: it is the arrival of the shipment', async () => {
    const s = await shipment(SHA_JEA_HAMAD);
    expect(await rec(s, { kind: 'discharged', occurredAt: d('2026-11-10T07:00:00Z') })).toMatchObject({ kind: 'discharged', notifiable: true });
  });
});
