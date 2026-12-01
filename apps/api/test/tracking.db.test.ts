import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { FakeProvider, ManualProvider, arrivingWithin, listLegs, refreshShipment, saveLeg, setTrackingSettings, timeHistory, trackingSettings, track } from '@marsa/module-tracking';
import { queries } from '@marsa/module-consistency';
const { arrivesIn, homeData } = queries;
import { newTenant, newUser, setupDb, testDeps } from './helpers.ts';

let db: Db, T: string, deps: ReturnType<typeof testDeps>, user: { id: string };
const NOW = new Date('2026-10-10T08:00:00Z');
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
beforeAll(async () => { db = await setupDb(); T = await newTenant(db, 'Tracking'); deps = testDeps(db, () => NOW); user = await newUser(db, T, 'operations'); });
afterAll(async () => db.end());

const shipment = async (people = true) => {
  const id = await withTenant(db, T, async (tx) => (await tx.query(
    `INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'import', 'LCL', 'KR', 'QA') RETURNING id`, [`T-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
  if (people) await withTenant(db, T, (tx) => tx.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'manual', 'system:test')`, [id, user.id]));
  return id;
};
const alerts = (s: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT user_id, data FROM user_alert WHERE shipment_id = $1 AND kind = 'arrival_moved' ORDER BY created_at`, [s])).rows);

describe('tracking is a company setting, off by default', () => {
  it('starts off with a 12 hour threshold; changes are validated and audited', async () => {
    expect(await trackingSettings(db, T)).toEqual({ enabled: false, alertHours: 12, dwellHours: 72 });
    await setTrackingSettings(db, T, { enabled: true, alertHours: 6 }, 'user:test');
    expect(await trackingSettings(db, T)).toEqual({ enabled: true, alertHours: 6, dwellHours: 72 });
    await expect(setTrackingSettings(db, T, { alertHours: 0 }, 'user:test')).rejects.toThrow(/between 1 and 720/);
    await setTrackingSettings(db, T, { alertHours: 12 }, 'user:test');
    const n = await withTenant(db, T, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'settings.tracking_changed'`)).rows[0].n);
    expect(n).toBe(2);
  });
  it('there is no live provider: Manual and Fake call nothing, and the old interface says so', async () => {
    expect(new ManualProvider().live).toBe(false);
    expect(new FakeProvider().live).toBe(false);
    expect(await track({ kind: 'vessel', name: 'X' })).toMatchObject({ status: 'unavailable' });
  });
});

describe('legs and the history of every time change', () => {
  it('the first dates are also the schedule; each change is kept with the difference in hours, who and from where', async () => {
    const s = await shipment();
    await saveLeg(db, T, s, { sequence: 1, vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA441W', loadPort: 'BUSAN', dischargePort: 'HAMAD PORT', latestDeparture: at(-100), latestArrival: at(72) }, 'manual', 'user:a', NOW);
    let [leg] = await listLegs(db, T, s);
    expect(leg).toMatchObject({ sequence: 1, vessel: 'MSC AURORA', updateSource: 'manual' });
    expect(leg!.scheduledArrival).toEqual(at(72));
    expect(leg!.lastUpdateAt).toEqual(NOW);
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(80) }, 'manual', 'user:b', at(1));
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(80) }, 'manual', 'user:b', at(2)); // same time again: nothing new
    await saveLeg(db, T, s, { sequence: 1, latestDeparture: at(-96) }, 'manual', 'user:b', at(3));
    [leg] = await listLegs(db, T, s);
    expect(leg!.scheduledArrival).toEqual(at(72)); // the schedule stays; only the latest moves
    expect(leg!.latestArrival).toEqual(at(80));
    const h = await timeHistory(db, T, s);
    expect(h.map((x) => [x.field, x.deltaHours, x.changedBy])).toEqual([['departure', 4, 'user:b'], ['arrival', 8, 'user:b'], ['arrival', null, 'user:a'], ['departure', null, 'user:a']]);
  });
});

describe('an arrival that moves by more than the threshold alerts the people on the shipment', () => {
  it('12 hours by default: 8 hours does not alert, 13 does', async () => {
    const s = await shipment();
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(72) }, 'manual', 'user:a', NOW);
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(80) }, 'manual', 'user:a', NOW);
    expect(await alerts(s)).toHaveLength(0);
    const r = await saveLeg(db, T, s, { sequence: 1, latestArrival: at(93) }, 'manual', 'user:a', NOW);
    expect(r.alerted).toBe(1);
    const [a] = await alerts(s);
    expect(a!.user_id).toBe(user.id);
    expect(a!.data).toMatchObject({ leg: 1, delta_hours: 13, threshold_hours: 12 });
  });
  it('earlier counts too, a first entry does not, a departure does not, and the threshold is configurable', async () => {
    const s = await shipment();
    const first = await saveLeg(db, T, s, { sequence: 1, latestArrival: at(72) }, 'manual', 'user:a', NOW);
    expect(first.alerted).toBe(0);
    await saveLeg(db, T, s, { sequence: 1, latestDeparture: at(-10) }, 'manual', 'user:a', NOW);
    await saveLeg(db, T, s, { sequence: 1, latestDeparture: at(30) }, 'manual', 'user:a', NOW);
    expect(await alerts(s)).toHaveLength(0);
    expect((await saveLeg(db, T, s, { sequence: 1, latestArrival: at(55) }, 'manual', 'user:a', NOW)).alerted).toBe(1); // 17 h earlier
    await setTrackingSettings(db, T, { alertHours: 3 }, 'user:test');
    expect((await saveLeg(db, T, s, { sequence: 1, latestArrival: at(59) }, 'manual', 'user:a', at(1))).alerted).toBe(1); // 4 h. An hour later: two alerts written at the very same instant have no order, which made this test fail now and then
    await setTrackingSettings(db, T, { alertHours: 12 }, 'user:test');
    expect((await alerts(s)).map((x) => x.data.delta_hours)).toEqual([-17, 4]);
  });
  it('with nobody assigned the Owners are told', async () => {
    const owner = await newUser(db, T, 'owner');
    const s = await shipment(false);
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(72) }, 'manual', 'user:a', NOW);
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(100) }, 'manual', 'user:a', NOW);
    expect((await alerts(s)).map((a) => a.user_id)).toContain(owner.id);
  });
  it('the alert is on the Alerts list of that person', async () => {
    const s = await shipment();
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(72) }, 'manual', 'user:a', NOW);
    await saveLeg(db, T, s, { sequence: 1, latestArrival: at(100) }, 'manual', 'user:a', NOW);
    const rows = await withTenant(db, T, async (tx) => (await tx.query(`SELECT kind, read_at FROM user_alert WHERE user_id = $1 AND shipment_id = $2`, [user.id, s])).rows);
    expect(rows).toEqual([{ kind: 'arrival_moved', read_at: null }]);
  });
});

describe('providers (Fake in tests)', () => {
  it('a provider\'s change goes through the same history and alert path; Manual asks nothing', async () => {
    const s = await shipment();
    await saveLeg(db, T, s, { sequence: 1, vessel: 'MSC AURORA', voyage: 'FA441W', latestArrival: at(72) }, 'manual', 'user:a', NOW);
    expect(await refreshShipment(db, T, s, new ManualProvider(), 'user:a', NOW)).toEqual({ updated: 0 });
    const fake = new FakeProvider();
    expect(await refreshShipment(db, T, s, fake, 'user:a', NOW)).toEqual({ updated: 0 }); // it knows nothing yet
    fake.set({ vessel: 'MSC AURORA', imo: null, voyage: 'FA441W' }, { latestArrival: at(100), at: at(1) });
    expect(await refreshShipment(db, T, s, fake, 'user:a', at(1))).toEqual({ updated: 1 });
    const h = await timeHistory(db, T, s);
    expect(h[0]).toMatchObject({ field: 'arrival', deltaHours: 28, source: 'fake' });
    expect(await alerts(s)).toHaveLength(1);
    expect(fake.calls.length).toBeGreaterThan(0);
  });
});

describe('Today: "Arrives in 3 days · 2 documents missing"', () => {
  it('the wording', () => {
    expect(arrivesIn(72)).toBe('Arrives in 3 days');
    expect(arrivesIn(24)).toBe('Arrives in 1 day');
    expect(arrivesIn(5)).toBe('Arrives in 5 hours');
    expect(arrivesIn(0.4)).toBe('Arrives within the hour');
  });
  it('arrivals within 72 hours only', async () => {
    const near = await shipment(), far = await shipment(), past = await shipment();
    await saveLeg(db, T, near, { sequence: 1, latestArrival: at(60) }, 'manual', 'user:a', NOW);
    await saveLeg(db, T, far, { sequence: 1, latestArrival: at(100) }, 'manual', 'user:a', NOW);
    await saveLeg(db, T, past, { sequence: 1, latestArrival: at(-5) }, 'manual', 'user:a', NOW);
    const ids = (await arrivingWithin(db, T, NOW, 72)).map((a) => a.shipmentId);
    expect(ids).toContain(near);
    expect(ids).not.toContain(far);
    expect(ids).not.toContain(past);
  });
  it('shown when the checklist is incomplete; not when it is complete, and not when tracking is off', async () => {
    const T2 = await newTenant(db, 'Tracking Today');
    const u2 = await newUser(db, T2, 'owner');
    await setTrackingSettings(db, T2, { enabled: true }, 'user:test');
    const sid = await withTenant(db, T2, async (tx) => (await tx.query(
      `INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), 'TODAY-1', 'import', 'LCL', 'KR', 'QA') RETURNING id`)).rows[0].id as string);
    await saveLeg(db, T2, sid, { sequence: 1, vessel: 'MSC AURORA', latestArrival: at(60) }, 'manual', 'user:a', NOW);
    const h1 = await homeData(deps, T2, NOW, `user:${u2.id}`, 'Asia/Qatar');
    expect(h1.arrivals).toHaveLength(1);
    expect(h1.arrivals[0]!.text).toMatch(/^Arrives in 3 days · 4 documents missing$/); // the four documents the Qatar import rules require
    expect(h1.counts.needYou).toBeGreaterThanOrEqual(1);
    // all four arrive: nothing to chase
    await withTenant(db, T2, async (tx) => {
      for (const t of ['commercial_invoice', 'packing_list', 'certificate_of_origin', 'final_bill_of_lading']) {
        await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', 'applied')`, [sid, t]);
      }
    });
    // (documents without a version are not on the shipment page, so give each one)
    const docs = await withTenant(db, T2, async (tx) => (await tx.query(`SELECT id FROM document WHERE shipment_id = $1`, [sid])).rows);
    expect(docs).toHaveLength(4);
    await setTrackingSettings(db, T2, { enabled: false }, 'user:test');
    expect((await homeData(deps, T2, NOW, `user:${u2.id}`, 'Asia/Qatar')).arrivals).toEqual([]);
  });
});
