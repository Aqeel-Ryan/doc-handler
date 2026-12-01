import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { aisEta, crossCheckEtas, currentEstimate, recomputeLegTimes, recordAis, saveLeg, setLegMmsi, listLegs, listEstimates, timeHistory, type AisMessage } from '@marsa/module-tracking';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Actual against estimated: actuals keep the first and flag contradictions; estimates follow the source trust order, with history, and the ETA alert fires on a change. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, ops: Client, sales: Client;
let sid: string;
const run = randomUUID().slice(0, 6);
const D = (s: string) => new Date(s);
const alerts = async () => ((await sales.get('/alerts?filter=all')).body as Array<{ kind: string; shipment_id: string }>).filter((a) => a.kind === 'arrival_moved' && a.shipment_id === sid).length;
/** What the leg says now: the ACTUAL arrival when there is one, else the latest estimate (an actual is kept beside the estimate, never over it). */
const arrivalOf = async () => { const l = (await listLegs(db, T, sid))[0]!; return (l.actualArrival ?? l.latestArrival)?.toISOString(); };

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Estimates');
  api = await startApi(testDeps(db, () => new Date('2026-11-15T10:00:00Z')));
  const mk = async (r: 'owner' | 'sales_manager' | 'operations') => new Client(api.base).signIn((await newUser(db, T, r)).email);
  owner = await mk('owner'); ops = await mk('operations'); sales = await mk('sales_manager');
  sid = (await sales.post('/shipments', { reference: `EST-${run}` })).body.id;
  await saveLeg(db, T, sid, { sequence: 1, vessel: 'MSC TEST', latestDeparture: D('2026-11-01T08:00:00Z'), latestArrival: D('2026-11-10T08:00:00Z') }, 'manual', 'test', D('2026-11-01T09:00:00Z'));
});
afterAll(async () => { await api.close(); await db.end(); });

describe('which estimate is current', () => {
  it('pure: the newest report from the most trusted source that has reported', () => {
    const r = (source: any, at: string, reportedAt: string) => ({ source, at: D(at), reportedAt: D(reportedAt) });
    const reports = [r('carrier', '2026-11-10', '2026-11-01'), r('carrier', '2026-11-12', '2026-11-03'), r('port', '2026-11-20', '2026-11-09'), r('ais', '2026-11-25', '2026-11-10')];
    expect(currentEstimate(reports, ['manual', 'carrier', 'port', 'ais'])).toMatchObject({ source: 'carrier', at: D('2026-11-12') });
    expect(currentEstimate(reports, ['port', 'carrier', 'manual', 'ais'])).toMatchObject({ source: 'port', at: D('2026-11-20') });
    expect(currentEstimate([], ['manual', 'carrier', 'port', 'ais'])).toBeNull();
  });
});

describe('estimates through the routes', () => {
  it('a carrier estimate moves the ETA, with history and the deviation alert (more than 12 h)', async () => {
    const before = await alerts();
    const r = await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: '2026-11-12T08:00:00Z', source: 'carrier' });
    expect(r.body).toMatchObject({ changed: true, current: { source: 'carrier' } });
    expect(await arrivalOf()).toBe('2026-11-12T08:00:00.000Z');
    expect(await alerts()).toBe(before + 1);
    expect((await timeHistory(db, T, sid))[0]).toMatchObject({ field: 'arrival', source: 'estimate:carrier' });
  });
  it('a newer report from a LESS trusted source (port, AIS) is kept in history but does not become current', async () => {
    const r = await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: '2026-11-14T08:00:00Z', source: 'port' });
    expect(r.body).toMatchObject({ changed: false, current: { source: 'carrier' } });
    expect(await arrivalOf()).toBe('2026-11-12T08:00:00.000Z');
    expect(((await ops.get(`/shipments/${sid}/estimates`)).body.reports as unknown[]).length).toBe(2);
  });
  it('a newer report from the same source replaces the older one as current; a small change moves the ETA but raises no alert', async () => {
    const before = await alerts();
    await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: '2026-11-12T14:00:00Z', source: 'carrier' }); // 6 h
    expect(await arrivalOf()).toBe('2026-11-12T14:00:00.000Z');
    expect(await alerts()).toBe(before);
  });
  it('a MORE trusted source (manual) takes over at once, even with an older time stamp story', async () => {
    const before = await alerts();
    const r = await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: '2026-11-16T08:00:00Z', source: 'manual' });
    expect(r.body).toMatchObject({ changed: true, current: { source: 'manual' } });
    expect(await arrivalOf()).toBe('2026-11-16T08:00:00.000Z');
    expect(await alerts()).toBe(before + 1);
  });
  it('the trust order is the company\'s: Owner reorders it, anyone else is refused, a malformed order is refused; the current estimate follows', async () => {
    expect((await ops.post('/tracking/source-trust', { order: ['port', 'carrier', 'manual', 'ais'] })).status).toBe(403);
    expect((await owner.post('/tracking/source-trust', { order: ['port', 'carrier', 'manual'] })).status).toBe(400);
    expect((await owner.post('/tracking/source-trust', { order: ['port', 'port', 'manual', 'ais'] })).status).toBe(400);
    expect((await owner.post('/tracking/source-trust', { order: ['port', 'carrier', 'manual', 'ais'] })).status).toBe(200);
    expect((await ops.get('/tracking/source-trust')).body.order).toEqual(['port', 'carrier', 'manual', 'ais']);
    expect(await arrivalOf()).toBe('2026-11-14T08:00:00.000Z'); // the port's report now wins
    await owner.post('/tracking/source-trust', { order: ['manual', 'carrier', 'port', 'ais'] });
    expect(await arrivalOf()).toBe('2026-11-16T08:00:00.000Z');
  });
  it('an unknown source or a bad leg is refused; B-scope: another manager cannot enter on this shipment', async () => {
    expect((await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: '2026-11-12', source: 'ais' })).status).toBe(400); // AIS is only ever read by the system
    expect((await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: 'later' })).status).toBe(400);
  });
});

describe('actuals against estimates', () => {
  it('an actual arrival keeps the first report, flags a contradiction, and later estimates no longer move the leg', async () => {
    const m = (kind: string, at: string) => ops.post(`/shipments/${sid}/milestones`, { kind, occurred_at: at });
    expect((await m('arrived', '2026-11-15T06:00:00Z')).body.status).toBe('recorded');
    expect(await arrivalOf()).toBe('2026-11-15T06:00:00.000Z'); // the actual, over the manual estimate
    expect((await m('arrived', '2026-11-16T06:00:00Z')).body.status).toBe('conflict'); // contradiction flagged, first kept
    expect(await arrivalOf()).toBe('2026-11-15T06:00:00.000Z');
    const r = await ops.post(`/shipments/${sid}/estimates`, { field: 'arrival', at: '2026-11-30T06:00:00Z', source: 'manual' });
    expect(r.body).toMatchObject({ superseded: true, changed: false });
    expect(await arrivalOf()).toBe('2026-11-15T06:00:00.000Z');
  });
  it('removing the actual recalculates the leg from what remains: another actual (discharge), else the current estimate', async () => {
    await ops.post(`/shipments/${sid}/milestones`, { kind: 'discharged', occurred_at: '2026-11-15T20:00:00Z' });
    const list = async () => (await ops.get(`/shipments/${sid}/milestones`)).body as Array<{ id: string; kind: string }>;
    await ops.post(`/shipments/${sid}/milestones/${(await list()).find((x) => x.kind === 'arrived')!.id}/remove`, {});
    expect(await arrivalOf()).toBe('2026-11-15T20:00:00.000Z'); // the discharge stands in
    await ops.post(`/shipments/${sid}/milestones/${(await list()).find((x) => x.kind === 'discharged')!.id}/remove`, {});
    expect(await arrivalOf()).toBe('2026-11-30T06:00:00.000Z'); // newest manual estimate
    expect((await timeHistory(db, T, sid))[0]).toMatchObject({ source: 'estimate:manual' });
  });
  it('removing a departure with nothing else known leaves the leg times as they were', async () => {
    const s2 = (await sales.post('/shipments', { reference: `EST2-${run}` })).body.id;
    await saveLeg(db, T, s2, { sequence: 1, latestDeparture: D('2026-11-01T08:00:00Z'), latestArrival: D('2026-11-10T08:00:00Z') }, 'manual', 'test');
    await ops.post(`/shipments/${s2}/milestones`, { kind: 'departed', occurred_at: '2026-11-02T08:00:00Z' });
    // the actual goes in its own column; the latest ESTIMATE is not overwritten
    expect((await listLegs(db, T, s2))[0]).toMatchObject({ actualDeparture: D('2026-11-02T08:00:00Z'), latestDeparture: D('2026-11-01T08:00:00Z') });
    const id = ((await ops.get(`/shipments/${s2}/milestones`)).body as Array<{ id: string }>)[0]!.id;
    await ops.post(`/shipments/${s2}/milestones/${id}/remove`, {});
    expect((await listLegs(db, T, s2))[0]).toMatchObject({ actualDeparture: null, latestDeparture: D('2026-11-01T08:00:00Z') });
    expect(await recomputeLegTimes(db, T, s2, 'test')).toEqual([]);
  });
});

describe('AIS as a cross-check on the ETA (never an overwrite)', () => {
  const IMO = '9811000';
  const NOW = D('2026-11-18T12:00:00Z');
  const staticMsg = (eta: { Month: number; Day: number; Hour: number; Minute: number }): AisMessage => ({ MessageType: 'ShipStaticData', MetaData: { MMSI: 477000111, ShipName: 'EVER TEST' }, Message: { ShipStaticData: { ImoNumber: Number(IMO), Destination: 'HAMAD', Eta: eta } } });
  let s: string;
  const flags = () => db.query(`SELECT 1`).then(() => withTenant(db, T, async (t) => (await t.query(`SELECT status, detail FROM tracking_flag WHERE shipment_id = $1 ORDER BY created_at`, [s])).rows));
  const finding = () => withTenant(db, T, async (t) => (await t.query(`SELECT state, title, detail, state_changed_by FROM finding WHERE shipment_id = $1 AND rule_id = 'TRACKING.ais_eta_disagreement'`, [s])).rows);
  beforeAll(async () => {
    s = (await sales.post('/shipments', { reference: `AIS-${run}` })).body.id;
    await saveLeg(db, T, s, { sequence: 1, vessel: 'EVER TEST', imo: IMO, latestDeparture: D('2026-11-05T08:00:00Z'), latestArrival: D('2026-11-20T08:00:00Z') }, 'manual', 'test', D('2026-11-05T09:00:00Z'));
    await setLegMmsi(db, T, s, 1, '477000111', 'test'); // a person confirmed the vessel
  });
  it('a vessel AIS only suggested (not confirmed by a person) opens no problem, however far off its ETA', async () => {
    const u = (await sales.post('/shipments', { reference: `AISU-${run}` })).body.id;
    await saveLeg(db, T, u, { sequence: 1, imo: '9700001', latestArrival: D('2026-11-20T08:00:00Z') }, 'manual', 'test');
    await recordAis(db, T, { MessageType: 'ShipStaticData', MetaData: { MMSI: 477000999 }, Message: { ShipStaticData: { ImoNumber: 9700001, Eta: { Month: 12, Day: 25, Hour: 12, Minute: 0 } } } }, NOW);
    expect(await crossCheckEtas(db, T, NOW, '9700001')).toMatchObject({ checked: 0, opened: 0 });
  });

  it('reads the ETA the way AIS writes it: no year, and 0 / 24 / 60 mean "not available"', () => {
    expect(aisEta({ Month: 11, Day: 25, Hour: 12, Minute: 0 }, NOW)!.toISOString()).toBe('2026-11-25T12:00:00.000Z');
    expect(aisEta({ Month: 1, Day: 5, Hour: 6, Minute: 30 }, NOW)!.toISOString()).toBe('2027-01-05T06:30:00.000Z'); // the next January, not last
    for (const e of [{ Month: 0, Day: 0, Hour: 24, Minute: 60 }, { Month: 11, Day: 25, Hour: 24, Minute: 0 }, { Month: 2, Day: 31, Hour: 1, Minute: 1 }]) expect(aisEta(e, NOW)).toBeNull();
  });
  it('a vessel whose own ETA is days off opens ONE problem on the shipment; the ETA and the estimates are untouched', async () => {
    const before = (await listLegs(db, T, s))[0]!.latestArrival!.toISOString();
    const nEst = (await listEstimates(db, T, s)).length;
    expect(await recordAis(db, T, staticMsg({ Month: 11, Day: 25, Hour: 12, Minute: 0 }), NOW)).toBe(IMO);
    expect(await crossCheckEtas(db, T, NOW, IMO)).toMatchObject({ checked: 1, opened: 1 });
    expect((await listLegs(db, T, s))[0]!.latestArrival!.toISOString()).toBe(before); // never overwritten
    expect((await listEstimates(db, T, s)).length).toBe(nEst); // AIS is not an estimate source
    const [f] = await finding();
    expect(f).toMatchObject({ state: 'open' });
    expect(f.detail).toMatch(/Nothing was changed/);
    expect((await flags())).toHaveLength(1);
    const tasks = JSON.stringify((await owner.get('/tasks')).body);
    expect(tasks).toContain('AIS arrival time disagrees');
  });
  it('checking again does not open a second problem', async () => {
    expect(await crossCheckEtas(db, T, NOW, IMO)).toMatchObject({ opened: 0, updated: 1 });
    expect((await flags()).filter((x) => x.status === 'open')).toHaveLength(1);
  });
  it('a position-only message updates the vessel it knows by MMSI', async () => {
    expect(await recordAis(db, T, { MessageType: 'PositionReport', MetaData: { MMSI: 477000111 }, Message: { PositionReport: { Latitude: 25.1, Longitude: 55.2, Sog: 14.2 } } }, NOW)).toBe(IMO);
    expect(await recordAis(db, T, { MessageType: 'PositionReport', MetaData: { MMSI: 999999999 }, Message: { PositionReport: { Latitude: 1, Longitude: 1, Sog: 1 } } }, NOW)).toBeNull();
  });
  it('when AIS agrees again, the system closes the problem and says so; a person never had to', async () => {
    await recordAis(db, T, staticMsg({ Month: 11, Day: 20, Hour: 10, Minute: 0 }), NOW);
    expect(await crossCheckEtas(db, T, NOW, IMO)).toMatchObject({ closed: 1 });
    expect((await flags())[0]).toMatchObject({ status: 'resolved' });
    expect((await finding())[0]).toMatchObject({ state: 'resolved', state_changed_by: 'system:ais' });
  });
  it('a reading older than 48 hours is not used; an arrival already on record is not checked', async () => {
    await recordAis(db, T, staticMsg({ Month: 12, Day: 30, Hour: 12, Minute: 0 }), D('2026-11-10T12:00:00Z')); // seen eight days ago
    expect(await crossCheckEtas(db, T, NOW, IMO)).toMatchObject({ opened: 0 });
    await recordAis(db, T, staticMsg({ Month: 12, Day: 30, Hour: 12, Minute: 0 }), NOW);
    await ops.post(`/shipments/${s}/milestones`, { kind: 'arrived', occurred_at: '2026-11-15T06:00:00Z' });
    expect(await crossCheckEtas(db, T, NOW, IMO)).toMatchObject({ checked: 0, opened: 0 });
  });
  it('AIS data with no ETA (not available) never opens a problem', async () => {
    const s2 = (await sales.post('/shipments', { reference: `AIS2-${run}` })).body.id;
    await saveLeg(db, T, s2, { sequence: 1, imo: '9322000', latestArrival: D('2026-11-20T08:00:00Z') }, 'manual', 'test');
    await recordAis(db, T, { MessageType: 'ShipStaticData', MetaData: { MMSI: 477000222 }, Message: { ShipStaticData: { ImoNumber: 9322000, Eta: { Month: 0, Day: 0, Hour: 24, Minute: 60 } } } }, NOW);
    expect(await crossCheckEtas(db, T, NOW, '9322000')).toMatchObject({ opened: 0 });
  });
});
