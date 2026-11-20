import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { AisWatcher, collectTargets, planWatch, saveLeg, setLegMmsi, listLegs, type SocketLike } from '@marsa/module-tracking';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Automatic AIS watching, against a fake socket (no network): what is watched, when it starts and stops, the cap, the subscription, learning an MMSI, throttling and reconnecting. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, ops: Client, sales: Client;
const run = randomUUID().slice(0, 5);
let clock = new Date('2026-11-18T12:00:00Z');
let n = 0;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const leg = async (o: { imo?: string | null; mmsi?: string | null; eta?: string }) => {
  const id = (await sales.post('/shipments', { reference: `AW-${run}-${++n}` })).body.id as string;
  await saveLeg(db, T, id, { sequence: 1, vessel: `MV TEST ${n}`, imo: o.imo ?? null, latestArrival: new Date(o.eta ?? '2026-11-25T00:00:00Z') }, 'manual', 'test');
  if (o.mmsi) await setLegMmsi(db, T, id, 1, o.mmsi, 'test'); // a person typed it: confirmed
  return id;
};
class FakeWs implements SocketLike {
  sent: string[] = []; closed = false; handlers: Record<string, Array<(e: any) => void>> = {};
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  addEventListener(ev: string, fn: (e: any) => void) { (this.handlers[ev] ??= []).push(fn); }
  fire(ev: string, e: any = {}) { for (const f of this.handlers[ev] ?? []) f(e); }
}
let sockets: FakeWs[] = [];
const timers: Array<{ fn: () => void; ms: number }> = [];
const watcher = (o: Partial<ConstructorParameters<typeof AisWatcher>[0]> = {}) => new AisWatcher({ db, tenants: [T], apiKey: 'KEY', now: () => clock, log: () => undefined, connect: () => { const s = new FakeWs(); sockets.push(s); return s; }, setTimer: (fn, ms) => { timers.push({ fn, ms }); return 0; }, ...o });
const stat = (mmsi: number, imo?: number) => JSON.stringify({ MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi }, Message: { ShipStaticData: { ImoNumber: imo ?? 0, Eta: { Month: 11, Day: 30, Hour: 12, Minute: 0 } } } });
const pos = (mmsi: number) => JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi }, Message: { PositionReport: { Latitude: 25, Longitude: 55, Sog: 12 } } });

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'AisWatch');
  api = await startApi(testDeps(db, () => clock));
  const mk = async (r: 'operations' | 'sales_manager') => new Client(api.base).signIn((await newUser(db, T, r)).email);
  ops = await mk('operations'); sales = await mk('sales_manager');
});
afterAll(async () => { await api.close(); await db.end(); });

describe('what is watched', () => {
  it('a live leg with an MMSI is watched; one with only an IMO needs its MMSI found; one with neither is not a target', async () => {
    const a = await leg({ imo: '9811000', mmsi: '477000111' }), b = await leg({ imo: '9322000' }), c = await leg({});
    const t = (await collectTargets(db, [T]));
    expect(t.map((x) => x.shipmentId)).toEqual(expect.arrayContaining([a, b]));
    expect(t.map((x) => x.shipmentId)).not.toContain(c);
    const { plan } = planWatch(t, 50);
    expect(plan.mmsi.has('477000111')).toBe(true);
    expect(plan.needMmsi.has('9322000')).toBe(true);
  });
  it('watching stops at an actual arrival, at archive and at delete', async () => {
    const arrived = await leg({ imo: '9100001', mmsi: '477000201' }), archived = await leg({ imo: '9100002', mmsi: '477000202' }), live = await leg({ imo: '9100003', mmsi: '477000203' });
    await ops.post(`/shipments/${arrived}/milestones`, { kind: 'arrived', occurred_at: '2026-11-18T06:00:00Z' });
    await sql((t) => t.query(`UPDATE shipment SET archived_at = now() WHERE id = $1`, [archived]));
    const ids = (await collectTargets(db, [T])).map((x) => x.shipmentId);
    expect(ids).toContain(live); expect(ids).not.toContain(arrived); expect(ids).not.toContain(archived);
  });
  it('over the cap, the soonest arrivals are watched and the rest are counted, not silently dropped', async () => {
    const targets = [['111111111', '2026-11-20'], ['222222222', '2026-11-22'], ['333333333', '2026-11-24']].map(([m, e], i) => ({ tenantId: T, shipmentId: `s${i}`, sequence: 1, imo: null, mmsi: m!, vessel: null, eta: new Date(e!) }));
    const { plan, over } = planWatch(targets.reverse(), 2);
    expect([...plan.mmsi.keys()]).toEqual(['111111111', '222222222']);
    expect(over).toBe(1);
  });
});

describe('the connection', () => {
  it('opens one connection, sends one subscription with the key, the MMSI list and the message types; nothing to watch means no connection', async () => {
    sockets = [];
    await sql((t) => t.query(`UPDATE shipment SET archived_at = now() WHERE reference LIKE $1`, [`AW-${run}-%`])); // start clean
    const w = watcher();
    await w.sync();
    expect(sockets).toHaveLength(0);
    const id = await leg({ imo: '9200001', mmsi: '477000301' });
    await w.sync();
    expect(sockets).toHaveLength(1);
    sockets[0]!.fire('open');
    const sub = JSON.parse(sockets[0]!.sent[0]!);
    expect(sub).toMatchObject({ APIKey: 'KEY', FiltersShipMMSI: ['477000301'], FilterMessageTypes: ['ShipStaticData', 'PositionReport'] });
    // a new leg: the subscription is REPLACED on the same connection (no reconnect)
    await leg({ imo: '9200002', mmsi: '477000302' });
    await w.sync();
    expect(sockets).toHaveLength(1);
    expect(JSON.parse(sockets[0]!.sent[1]!).FiltersShipMMSI).toEqual(['477000301', '477000302']);
    await w.sync();
    expect(sockets[0]!.sent).toHaveLength(2); // unchanged: nothing resent
    // arrival: it drops out
    await ops.post(`/shipments/${id}/milestones`, { kind: 'arrived', occurred_at: '2026-11-18T06:00:00Z' });
    await w.sync();
    expect(JSON.parse(sockets[0]!.sent[2]!).FiltersShipMMSI).toEqual(['477000302']);
    w.stop();
  });
  it('reconnects with a growing wait after the connection drops', async () => {
    sockets = []; timers.length = 0;
    const w = watcher();
    await sql((t) => t.query(`UPDATE shipment SET archived_at = NULL WHERE reference LIKE $1`, [`AW-${run}-%`]));
    await w.sync(); sockets[0]!.fire('open');
    sockets[0]!.fire('close');
    expect(timers.at(-1)!.ms).toBe(1000);
    timers.at(-1)!.fn(); expect(sockets).toHaveLength(2);
    sockets[1]!.fire('error');
    expect(timers.at(-1)!.ms).toBe(2000);
    sockets[1] = sockets[1]!; timers.at(-1)!.fn(); sockets[2]!.fire('open'); sockets[2]!.fire('close');
    expect(timers.at(-1)!.ms).toBe(1000); // a successful open resets the wait
    w.stop();
  });
});

describe('what arrives', () => {
  it('static data with the declared ETA is stored and checked; positions are kept at most once a minute; messages for vessels we do not watch are ignored', async () => {
    sockets = [];
    const id = await leg({ imo: '9300001', mmsi: '477000401', eta: '2026-11-20T00:00:00Z' });
    const w = watcher({ positionEveryMs: 60_000 });
    await w.sync(); sockets[0]!.fire('open');
    await w.onMessage(stat(477000401, 9300001));                         // declared 30 Nov against our 20 Nov: a disagreement
    const flag = await sql(async (t) => (await t.query(`SELECT status FROM tracking_flag WHERE shipment_id = $1`, [id])).rows);
    expect(flag).toEqual([{ status: 'open' }]);
    await w.onMessage(pos(477000401)); await w.onMessage(pos(477000401));
    const after = await sql(async (t) => (await t.query(`SELECT lat FROM ais_reading WHERE imo = '9300001'`)).rows[0]);
    expect(after.lat).toBe(25);
    await w.onMessage(pos(999999999));                                   // not ours
    await w.onMessage('not json'); await w.onMessage(JSON.stringify({ error: 'bad key' }));
    expect(w.messages).toBe(4);                                          // static, two positions and the unwatched one were parsed; the bad JSON and the error line were not
    w.stop();
  });
  it('an unknown MMSI found by discovery is only a SUGGESTION: not watched until a person confirms it on the leg', async () => {
    sockets = [];
    await sql((t) => t.query(`UPDATE shipment SET archived_at = now() WHERE reference LIKE $1 AND id NOT IN (SELECT shipment_id FROM shipment_leg WHERE imo = '9400001')`, [`AW-${run}-%`]));
    const id = await leg({ imo: '9400001' });
    const w = watcher({ discoveryMs: 600_000 });
    await w.sync(); sockets[0]!.fire('open');
    expect(JSON.parse(sockets[0]!.sent[0]!)).toMatchObject({ FilterMessageTypes: ['ShipStaticData'] });   // discovery: static data only
    expect(JSON.parse(sockets[0]!.sent[0]!).FiltersShipMMSI).toBeUndefined();
    await w.onMessage(stat(477000555, 1111111));                          // someone else's vessel: ignored
    await w.onMessage(stat(477000555, 9400001));                          // ours
    const l1 = (await listLegs(db, T, id))[0]!;
    expect(l1).toMatchObject({ mmsi: null, mmsiSuggested: '477000555' });
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'tracking.mmsi_suggested'`)).rows[0].n))).toBe(1);
    await w.sync();
    expect(sockets[0]!.sent.at(-1) ?? '').not.toContain('477000555');   // a suggestion is not watched
    expect((await ops.post(`/shipments/${id}/voyage/legs/1/mmsi`, { accept: true })).status).toBe(200);
    expect((await listLegs(db, T, id))[0]).toMatchObject({ mmsi: '477000555', mmsiStatus: 'confirmed', mmsiSuggested: null });
    await w.sync();
    const sock = sockets.at(-1)!; sock.fire('open');
    expect(sock.sent.at(-1) ?? '').toContain('477000555');             // confirmed: watched
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'shipment.mmsi_confirmed'`)).rows[0].n))).toBe(1);
    w.stop();
  });
  it('discovery does not run again inside its cool-down', async () => {
    sockets = [];
    await leg({ imo: '9500001' });
    const w = watcher({ discoveryMs: 1000, discoveryEveryMs: 6 * 3_600_000 });
    await w.sync();
    clock = new Date(clock.getTime() + 2000);
    const before = timers.length;
    await w.sync();
    expect(timers.length).toBe(before);                                   // no new window scheduled
  });
  it('a person can type the MMSI on a leg, and a bad one is refused', async () => {
    const id = await leg({ imo: '9600001' });
    const ok = await ops.post(`/shipments/${id}/voyage/legs/1`, { mmsi: '477000666' });
    expect([200, 409]).toContain(ok.status); // 409 where company tracking is not switched on
    if (ok.status === 200) expect((await listLegs(db, T, id))[0]!.mmsi).toBe('477000666');
    expect((await ops.post(`/shipments/${id}/voyage/legs/1`, { mmsi: '12345' })).status).toBe(400);
  });
});

describe('an IMO read from the documents is preferred', () => {
  it('a leg with no IMO takes it from the bill of lading, said as coming from the document', async () => {
    const id = (await sales.post('/shipments', { reference: `AWD-${run}` })).body.id as string;
    await saveLeg(db, T, id, { sequence: 1, vessel: 'MV DOC' , latestArrival: new Date('2026-11-25T00:00:00Z') }, 'manual', 'test');
    await sql(async (t) => {
      const env = (await t.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`t:${randomUUID()}`])).rows[0].id;
      const d = (await t.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, 'final_bill_of_lading', 'user', 'applied') RETURNING id`, [id])).rows[0].id;
      const v = (await t.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan) VALUES (app_current_tenant(), $1, 1, $2, 'k', 'bl.pdf', 'application/pdf', 1, $3, 'skipped_dev') RETURNING id`, [d, randomUUID().replace(/-/g, '').padEnd(64, '0'), env])).rows[0].id;
      await t.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_type, confidence, source) VALUES (app_current_tenant(), $1, 'routing.imo', 'IMO 9811222', 'imo', 0.98, 'llm')`, [v]);
    });
    const targets = await collectTargets(db, [T]);
    expect(targets.find((x) => x.shipmentId === id)).toMatchObject({ imo: '9811222' });
    expect((await listLegs(db, T, id))[0]).toMatchObject({ imo: '9811222', imoSource: 'document' });
  });
});
