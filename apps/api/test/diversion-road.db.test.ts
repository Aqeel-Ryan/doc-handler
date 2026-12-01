import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { countryOfPort, loadPortResolver } from '@marsa/kernel';
import { checkTransshipments, listLegs, listMilestones, parseStatusMail, proposeEvents, saveLeg, setTrackingSettings, voyageState } from '@marsa/module-tracking';
import { addCharge, arrivalNoticeMessage, clearanceCountry, destinationTariffFor, saveTariffLine, clearanceTimeline, clocksOf, customsTick, draftInvoice, enableCountry, etaOf, freeTimeTick, getOrder, importHauliers, ledger, listCharges, setDeliveryDetails } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Diversion and road delivery, round 1 (docs/plans/DIVERSION-ROAD.md). Scenarios A and B end to end (a sea journey that ends at one port and goes on by road across the GCC), and C up to where round 2
 * starts (a carrier's notice that ends the voyage at another port: it is still read as an unrecognised discharge, the release names whose customs it was, and the diversion surcharge waits for a decision).
 * Everything a person does goes through the real routes; the things the routes do not cover (a deadline read from a document, the job's department) are set in SQL.
 */
const run = randomUUID().slice(0, 6);
const NOW = new Date('2026-11-29T12:00:00Z');   // before the real clock, so the sessions are valid; every date below is before it
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, ops: Client, opsId: string, owner: Client, ownerId: string, staff: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const ownerActor = () => ({ label: `user:${ownerId}`, userId: ownerId, role: 'owner', functions: [] as string[] }) as never;
const C1 = 'MSKU1234565';
const d = (s: string) => new Date(s);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'DiversionRoad');
  api = await startApi(testDeps(db, () => NOW));
  const u = await newUser(db, T, 'operations'); opsId = u.id; ops = await new Client(api.base).signIn(u.email);
  const o = await newUser(db, T, 'owner'); ownerId = o.id; owner = await new Client(api.base).signIn(o.email);
  staff = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'operations' })).email);
  await setTrackingSettings(db, T, { enabled: true }, 'user:test');
  await sql(async (t) => { await enableCountry(t, 'user:test', 'QA'); await enableCountry(t, 'user:test', 'AE'); });
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

interface Leg { sequence: number; mode: string; kind: string; vessel?: string; imo?: string; voyage?: string; loadPort: string; dischargePort: string; carrier?: string; latestDeparture?: Date; latestArrival?: Date }
/** A shipment with its job (a customer to tell), the person on it, and the legs a person saved. */
async function shipment(o: { destPort: string | null; legs: Leg[]; dept?: string }) {
  const sid = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'import', 'FCL', 'CN', 'QA') RETURNING id`, [`DR-${run}-${randomUUID().slice(0, 4)}`])).rows[0].id as string);
  const jid = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_email, customer_name, shipment_id, destination_port, destination_country, origin_country, direction, mode, container_count, container_type, status, assignee_user_id)
    VALUES (app_current_tenant(), $1, $2, 'in_transit', 'test', 'buyer@argus.example', 'Argus Trading', $3, $4, 'QA', 'CN', 'import', 'FCL', 1, '40HC', 'open', $5) RETURNING id`, [`J-${run}-${randomUUID().slice(0, 4)}`, o.dept ?? 'operations', sid, o.destPort, opsId])).rows[0].id as string);
  await sql((t) => t.query(`INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'manual', 'system:test')`, [sid, opsId]));
  for (const l of o.legs) await saveLeg(db, T, sid, l as never, 'manual', 'user:test', NOW);
  return { sid, jid };
}
const post = (sid: string, m: Record<string, unknown>) => ops.post(`/shipments/${sid}/milestones`, { container_no: C1, ...m }).then((r) => ({ http: r.status, ...(r.body as Record<string, any>) }) as Record<string, any>);
const kinds = async (sid: string) => (await listMilestones(db, T, sid)).map((m) => `${m.kind}${m.legSequence ? `@${m.legSequence}` : ''}`);
const drafts = (jid: string) => sql(async (t) => (await t.query(`SELECT body, status FROM job_message WHERE job_id = $1 AND kind = 'status_update' AND status = 'draft' ORDER BY created_at DESC`, [jid])).rows.map((r) => r.body as string));
const dropDrafts = (jid: string) => sql((t) => t.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'status_update' AND status = 'draft'`, [jid]));
const alerts = (sid: string) => sql(async (t) => (await t.query(`SELECT data->>'milestone' AS m FROM user_alert WHERE shipment_id = $1 AND kind = 'milestone'`, [sid])).rows.map((r) => r.m as string));
const tasks = (like: string) => sql(async (t) => (await t.query(`SELECT title FROM user_task WHERE title ILIKE $1 AND status = 'open'`, [`%${like}%`])).rows.map((r) => r.title as string));

describe('the port data', () => {
  it('Fujairah and the road terminals of the four countries are known, with the country of each; the posts the data does not hold stay unknown', async () => {
    await sql(async (t) => {
      const r = await loadPortResolver(t);
      for (const [name, code] of [['Fujairah', 'AEFJR'], ['AEFJR', 'AEFJR'], ['Al Fujayrah', 'AEFJR'], ['Abu Samra', 'QAABS'], ['Salwa', 'SASAL'], ['Sila', 'AESIL'], ['Hatta', 'AEHAT'], ['Sohar', 'OMSOH'], ['Doha', 'QADOH'], ['Hamad Port', 'QAHMD']] as const) {
        const x = r.resolve(name, null, 'sea');
        expect(x.status, name).toBe('known');
        expect(x.status === 'known' && x.code, name).toBe(code);
        expect(countryOfPort(code), name).toBe(code.slice(0, 2));
      }
      // not in UN/LOCODE (release 2025-1), so not invented: the declarant supplies them (END-CHECKLIST)
      for (const name of ['Ghuwaifat', 'Al Ghuwaifat', 'Batha', 'Al Batha']) expect(r.resolve(name, null, 'sea').status, name).toBe('uncertain');
    });
  });
  it('a road terminal is not mistaken for a sea port when a name has more than one place (the port wins)', async () => {
    await sql(async (t) => {
      const r = await loadPortResolver(t);
      expect(r.ref('QAABS')?.seaPort).toBe(false);
      expect(r.ref('AEFJR')?.seaPort).toBe(true);
    });
  });
});

describe('A. planned: B/L discharge Fujairah, delivery Doha, truck via Ghuwaifat and Batha to Abu Samra', () => {
  let sid: string, jid: string, askedFor = 0;
  const ROAD_ETA = d('2026-11-28T12:00:00Z');
  beforeAll(async () => {
    ({ sid, jid } = await shipment({
      destPort: 'Doha',
      legs: [
        { sequence: 1, mode: 'sea', kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: 'Fujairah', latestDeparture: d('2026-11-05T08:00:00Z'), latestArrival: d('2026-11-24T06:00:00Z') },
        { sequence: 2, mode: 'road', kind: 'on_carriage', carrier: 'Gulf Haulage', loadPort: 'Fujairah', dischargePort: 'Doha', latestArrival: ROAD_ETA },
      ],
    }));
    // what the documents gave: the booking's ETA at the port of discharge, and the last free day on the arrival notice for Fujairah
    await sql(async (t) => {
      await t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_pod', $2, 'Asia/Dubai')`, [sid, d('2026-11-24T06:00:00Z')]);
      await t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'last_free_day', $2, 'Asia/Dubai')`, [sid, d('2026-11-29T23:59:00Z')]);
    });
  });

  it('the legs are saved with the codes of their ports (Fujairah is a known port; the road leg ends at Doha)', async () => {
    const legs = await listLegs(db, T, sid);
    expect(legs.map((l) => [l.mode, l.kind, l.loadCode, l.dischargeCode])).toEqual([['sea', 'main', 'CNSGH', 'AEFJR'], ['road', 'on_carriage', 'AEFJR', 'QADOH']]);
  });
  it('customs country is Qatar (the delivery place), the truck collects from where the sea leg ends, and the haulier that serves Fujairah to Doha is asked', async () => {
    await sql(async (t) => { await importHauliers(t, [
      { haulier: 'Gulf Haulage UAE', emails: ['uae@gulfhaulage.example'], country: 'AE', port: 'Fujairah', area: 'Doha', equipment: null, line: 2 },
      { haulier: 'Al Safa Qatar', emails: ['doha@alsafa.example'], country: 'QA', port: 'Hamad', area: 'Industrial Area', equipment: null, line: 3 }], 'user:test'); });
    await sql((t) => t.query(`UPDATE job SET current_department = 'transport', stage = 'planning' WHERE id = $1`, [jid]));
    const r = await sql((t) => setDeliveryDetails(t, ownerActor(), jid, { address: 'Warehouse 12, Industrial Area, Doha', area: 'Doha' }, NOW));
    expect(r).toEqual({ drafted: 1, hauliers: ['Gulf Haulage UAE'] });
    expect((await sql((t) => getOrder(t, jid)))?.pickup_port).toBe('Fujairah');   // not "Doha", the job's destination
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('QA');   // from where it is delivered, not where it was discharged
    await sql((t) => t.query(`UPDATE job SET current_department = 'operations', stage = 'in_transit' WHERE id = $1`, [jid]));
  });
  it('the clearance is anchored to the road leg’s ETA, not to the sea arrival the documents gave', async () => {
    expect((await sql((t) => etaOf(t, jid)))?.toISOString()).toBe(ROAD_ETA.toISOString());
    const tl = await sql((t) => clearanceTimeline(t, jid, NOW));
    expect(tl.eta).toBe(ROAD_ETA.toISOString());
    expect(tl.steps.find((s) => s.key === 'arrival')?.due).toBe(ROAD_ETA.toISOString());
    // a shipment with no road leg is as before: the documents' ETA
    const plain = await shipment({ destPort: 'Hamad Port', legs: [{ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestArrival: d('2026-11-24T06:00:00Z') }] });
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_pod', $2, 'Asia/Qatar')`, [plain.sid, d('2026-11-24T06:00:00Z')]));
    expect((await sql((t) => etaOf(t, plain.jid)))?.toISOString()).toBe('2026-11-24T06:00:00.000Z');
  });

  it('the discharge at Fujairah is the ARRIVAL of the sea leg: a customer draft, an alert, the voyage has arrived and the cargo is on the truck', async () => {
    const r = await post(sid, { kind: 'discharged', occurred_at: '2026-11-24T08:00:00Z', location: 'Fujairah' });
    expect(r).toMatchObject({ status: 'recorded', kind: 'discharged', legSequence: 1, hub: false, notifiable: true, legMode: 'sea', customer_draft: true });
    expect(await kinds(sid)).toEqual(['discharged@1']);
    expect(await alerts(sid)).toEqual(['discharged']);
    const [body] = await drafts(jid);
    expect(body).toMatch(/Where it stands: Your cargo has been discharged from the vessel\./);
    expect(await tasks('Unrecognised port')).toEqual([]);   // it was not an unrecognised place, and not a hub
    expect(await sql(async (t) => (await t.query(`SELECT actual_arrival FROM shipment_leg WHERE shipment_id = $1 AND sequence = 1`, [sid])).rows[0].actual_arrival)).not.toBeNull();
    expect(await sql(async (t) => (await t.query(`SELECT actual_arrival FROM shipment_leg WHERE shipment_id = $1 AND sequence = 2`, [sid])).rows[0].actual_arrival)).toBeNull();   // the truck has not arrived
    const v = await voyageState(db, T, sid);
    expect(v).toMatchObject({ arrived: true, currentLeg: 2 });
    expect(v.finalEta).toMatchObject({ state: 'known' });
    expect(v.finalEta!.at!.toISOString()).toBe(ROAD_ETA.toISOString());
  });
  it('and no "possibly rolled" or "long dwell" task is ever raised for the truck, however long it waits', async () => {
    expect(await checkTransshipments(db, T, d('2026-12-20T00:00:00Z'), { shipmentId: sid })).toEqual({ rolled: 0, dwell: 0 });
    expect(await tasks('possibly rolled')).toEqual([]);
    expect(await tasks('for over')).toEqual([]);
  });
  it('the free-time clocks start at Fujairah on the day of the arrival: the port storage days from the last free day on the notice, the other two waiting for their days, and a task asks for them once', async () => {
    const clocks = await sql((t) => clocksOf(t, jid, NOW));
    expect(clocks.map((c) => [c.kind, c.source, c.state, c.start_date, c.start_place, c.free_days])).toEqual([
      ['demurrage', 'milestone', 'days_needed', '2026-11-24', 'Fujairah', null],
      ['detention', 'milestone', 'days_needed', '2026-11-24', 'Fujairah', null],
      ['port_storage', 'document', 'last_days', '2026-11-24', 'Fujairah', 6],   // 24 to 29 November, both days counted (today, the 29th, is the last)
    ]);
    expect(clocks.find((c) => c.kind === 'port_storage')).toMatchObject({ last_free_day: '2026-11-29', source_ref: 'the arrival notice' });
    askedFor = (await tasks('enter the free days')).filter((x) => x.includes('demurrage, detention')).length;
    expect(askedFor).toBeGreaterThanOrEqual(1);   // one for each person on the job (the one who has it, and the Owners and Managers)
    // the tick leaves a clock with no days alone; MARSA assumes no number of days
    expect(await sql((t) => freeTimeTick(t, jid, NOW))).not.toContain('alerted: demurrage');
    // a person enters the days from the shipping line's document, through the route the screen uses
    const put = await owner.req('PUT', `/jobs/${jid}/free-time`, { kind: 'demurrage', start_event: 'Arrival at Fujairah', start_date: '2026-11-24', free_days: 7, source: 'document', source_ref: 'The line’s booking confirmation' });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect((await sql((t) => clocksOf(t, jid, NOW))).find((c) => c.kind === 'demurrage')).toMatchObject({ free_days: 7, state: 'last_days', last_free_day: '2026-11-30', start_place: 'Fujairah', source: 'document' });
    // recording the arrival again (a second container, or a report from the port) starts nothing twice
    await post(sid, { kind: 'arrived', occurred_at: '2026-11-24T09:00:00Z', location: 'Fujairah', container_no: 'TGHU3456780' });
    expect((await sql((t) => clocksOf(t, jid, NOW))).length).toBe(3);
    expect((await tasks('enter the free days')).filter((x) => x.includes('demurrage, detention')).length).toBe(askedFor);   // and nobody is asked twice
  });
  it('the truck leaves Fujairah: the on-carriage’s own departure, not the "transshipment port" departure of a vessel', async () => {
    const r = await post(sid, { kind: 'departed', occurred_at: '2026-11-25T05:00:00Z', location: 'Fujairah' });
    expect(r).toMatchObject({ status: 'recorded', kind: 'departed', legSequence: 2, hub: false, legMode: 'road' });
    expect(await sql(async (t) => (await t.query(`SELECT actual_departure FROM shipment_leg WHERE shipment_id = $1 AND sequence = 2`, [sid])).rows[0].actual_departure)).not.toBeNull();
  });
  it('three border crossings of one container are three records, each with its transit record; a fourth place is just another', async () => {
    const one = await post(sid, { kind: 'border_crossed', occurred_at: '2026-11-25T14:00:00Z', location: 'Ghuwaifat', transit: { number: 'T-AE-77001', office: 'Ghuwaifat customs', issued_on: '2026-11-25', valid_until: '2026-11-30', guarantee: { reference: 'BG-4451', amount: 25000, currency: 'AED', valid_until: '2026-12-31' }, document_ref: 'Transit declaration T-AE-77001.pdf' } });
    const two = await post(sid, { kind: 'border_crossed', occurred_at: '2026-11-26T09:00:00Z', location: 'Batha', transit: { number: 'T-SA-5521', office: 'Batha customs' } });
    const three = await post(sid, { kind: 'border_crossed', occurred_at: '2026-11-27T09:00:00Z', location: 'Abu Samra' });
    for (const r of [one, two, three]) expect(r, JSON.stringify(r)).toMatchObject({ http: 200, status: 'recorded', kind: 'border_crossed', hub: false, notifiable: false });
    const rows = (await listMilestones(db, T, sid)).filter((m) => m.kind === 'border_crossed');
    expect(rows.map((m) => m.location)).toEqual(['Ghuwaifat', 'Batha', 'Abu Samra']);
    expect(rows.map((m) => m.locationCode)).toEqual([null, null, 'QAABS']);   // the data holds Abu Samra, not the other two
    expect(rows[0]!.transit).toMatchObject({ number: 'T-AE-77001', office: 'Ghuwaifat customs', issued_on: '2026-11-25', valid_until: '2026-11-30', guarantee: { reference: 'BG-4451', amount: 25000, currency: 'AED', valid_until: '2026-12-31' }, document_ref: 'Transit declaration T-AE-77001.pdf' });
    expect(rows[1]!.transit).toMatchObject({ number: 'T-SA-5521', guarantee: null }); expect(rows[2]!.transit).toBeNull();
    // the same crossing reported twice is still one fact
    expect((await post(sid, { kind: 'border_crossed', occurred_at: '2026-11-25T14:30:00Z', location: 'Ghuwaifat' })).status).toBe('duplicate');
    // the list the screens read carries the record
    const listed = (await ops.get(`/shipments/${sid}/milestones`)).body as Array<{ kind: string; transit: unknown }>;
    expect(listed.filter((m) => m.transit).length).toBe(2);
  });
  it('a transit record is only a record: bad ones are refused and nothing is filed or built from it', async () => {
    const bad = async (transit: unknown, kind = 'border_crossed') => post(sid, { kind, occurred_at: '2026-11-27T10:00:00Z', location: `Post ${randomUUID().slice(0, 4)}`, transit });
    expect((await bad({ office: 'x' })).http).toBe(400);                                               // no number
    expect((await bad({ number: 'T-1', filing_pack: true })).http).toBe(400);                             // nothing but the record's own fields
    expect((await bad({ number: 'T-1', issued_on: '31/12/2026' })).http).toBe(400);
    expect((await bad({ number: 'T-1', issued_on: '2026-12-02', valid_until: '2026-12-01' })).http).toBe(400);
    expect((await bad({ number: 'T-1', guarantee: { amount: 100 } })).http).toBe(400);                  // an amount needs its currency
    expect((await bad({ number: 'T-1', document_id: randomUUID() })).http).toBe(400);                   // a document that is not in this shipment's file
    expect((await bad({ number: 'T-1' }, 'delivered')).http).toBe(400);                                  // only a border crossing has one
    expect((await listMilestones(db, T, sid)).filter((m) => m.kind === 'border_crossed')).toHaveLength(3);
    // there is no route that builds a transit filing pack
    expect((await owner.get(`/shipments/${sid}/transit-pack`)).status).toBe(404);
  });
  it('the release at Abu Samra is Qatar customs, the job’s own: the plain sentence is right, and the road end is a "place of delivery", not a port', async () => {
    await dropDrafts(jid);
    const rel = await post(sid, { kind: 'customs_released', occurred_at: '2026-11-27T15:00:00Z', location: 'Abu Samra' });
    expect(rel).toMatchObject({ status: 'recorded', notifiable: true, customer_draft: true });
    expect((await drafts(jid))[0]).toMatch(/Where it stands: Customs has released your cargo\./);
    await dropDrafts(jid);
    const arr = await post(sid, { kind: 'arrived', occurred_at: '2026-11-28T10:00:00Z', location: 'Doha' });
    expect(arr).toMatchObject({ status: 'recorded', kind: 'arrived', legSequence: 2, legMode: 'road', notifiable: true, customer_draft: true });
    const [body] = await drafts(jid);
    expect(body).toMatch(/Where it stands: Your cargo has arrived at its place of delivery\./);
    expect(body).not.toMatch(/port of discharge/);
    expect(await sql(async (t) => (await t.query(`SELECT actual_arrival FROM shipment_leg WHERE shipment_id = $1 AND sequence = 2`, [sid])).rows[0].actual_arrival)).not.toBeNull();
    expect(await kinds(sid)).toEqual(expect.arrayContaining(['discharged@1', 'departed@2', 'arrived@2']));
  });
});

describe('B. planned: discharge Sohar, truck through the UAE and Saudi Arabia to Doha', () => {
  let sid: string, jid: string;
  beforeAll(async () => {
    ({ sid, jid } = await shipment({
      destPort: 'Doha',
      legs: [
        { sequence: 1, mode: 'sea', kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: 'Sohar', latestDeparture: d('2026-11-05T08:00:00Z'), latestArrival: d('2026-11-22T06:00:00Z') },
        { sequence: 2, mode: 'road', kind: 'on_carriage', carrier: 'Gulf Haulage', loadPort: 'Sohar', dischargePort: 'Doha', latestArrival: d('2026-11-28T12:00:00Z') },
      ],
    }));
  });
  it('the discharge at Sohar is the arrival (not a hub): notice, alert and clocks; the job is still cleared in Qatar', async () => {
    const r = await post(sid, { kind: 'discharged', occurred_at: '2026-11-22T08:00:00Z', location: 'Sohar' });
    expect(r).toMatchObject({ status: 'recorded', kind: 'discharged', hub: false, notifiable: true, legMode: 'sea', customer_draft: true });
    expect(await alerts(sid)).toEqual(['discharged']);
    expect((await sql((t) => clocksOf(t, jid, NOW))).map((c) => [c.kind, c.state, c.start_place])).toEqual([['demurrage', 'days_needed', 'Sohar'], ['detention', 'days_needed', 'Sohar'], ['port_storage', 'days_needed', 'Sohar']]);
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('QA');   // cleared where it is delivered, whatever the countries on the road
  });
  it('days later the checker has nothing to say about a truck leg', async () => {
    expect(await checkTransshipments(db, T, d('2026-12-10T00:00:00Z'), { shipmentId: sid })).toEqual({ rolled: 0, dwell: 0 });
  });
  it('the truck leaves Sohar, crosses the UAE and Saudi borders into Qatar (each a record) and arrives in Doha', async () => {
    expect(await post(sid, { kind: 'departed', occurred_at: '2026-11-23T05:00:00Z', location: 'Sohar' })).toMatchObject({ kind: 'departed', legSequence: 2, legMode: 'road' });
    for (const [at, place, number] of [['2026-11-23T12:00:00Z', 'Hatta', 'T-OM-1001'], ['2026-11-25T09:00:00Z', 'Ghuwaifat', 'T-AE-2002'], ['2026-11-27T09:00:00Z', 'Salwa', 'T-SA-3003']] as const) {
      expect(await post(sid, { kind: 'border_crossed', occurred_at: at, location: place, transit: { number } }), place).toMatchObject({ status: 'recorded', kind: 'border_crossed' });
    }
    const crossings = (await listMilestones(db, T, sid)).filter((m) => m.kind === 'border_crossed');
    expect(crossings.map((m) => [m.location, m.locationCode, m.transit?.number])).toEqual([['Hatta', 'AEHAT', 'T-OM-1001'], ['Ghuwaifat', null, 'T-AE-2002'], ['Salwa', 'SASAL', 'T-SA-3003']]);
    await dropDrafts(jid);
    expect(await post(sid, { kind: 'arrived', occurred_at: '2026-11-28T10:00:00Z', location: 'Doha' })).toMatchObject({ kind: 'arrived', legSequence: 2, notifiable: true });
    expect((await drafts(jid))[0]).toMatch(/arrived at its place of delivery/);
  });
  it('the truck collects from Sohar, where the sea leg ended', async () => {
    await sql(async (t) => { await importHauliers(t, [{ haulier: 'Oman Gulf Haulage', emails: ['sohar@omangulf.example'], country: 'OM', port: 'Sohar', area: 'Doha', equipment: null, line: 2 }], 'user:test'); });
    await sql((t) => t.query(`UPDATE job SET current_department = 'transport', stage = 'planning' WHERE id = $1`, [jid]));
    expect(await sql((t) => setDeliveryDetails(t, ownerActor(), jid, { address: 'Warehouse 12, Doha', area: 'Doha' }, NOW))).toEqual({ drafted: 1, hauliers: ['Oman Gulf Haulage'] });
    expect((await sql((t) => getOrder(t, jid)))?.pickup_port).toBe('Sohar');
  });
});

describe('free-time clocks start at EVERY sea arrival at the port of discharge, and never anywhere else', () => {
  const freeTimeRows = (jid: string) => sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job_free_time WHERE job_id = $1`, [jid])).rows[0].n as number);
  const sea = (to: string, o: Partial<Leg> = {}): Leg => ({ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: to, latestArrival: d('2026-11-24T06:00:00Z'), ...o });

  it('a plain sea arrival at Hamad (QAHMD) starts the three clocks exactly as it does with a road leg: dated by the arrival, at that port, the days entered by a person or read from the notice, never assumed', async () => {
    // with the one sea leg saved, and with no legs saved at all (how many shipments are): the same
    for (const legs of [[sea('Hamad Port')], []]) {
      const p = await shipment({ destPort: 'Hamad Port', legs });
      // the port is written as the code, then as the name: both are Hamad
      const arrived = await post(p.sid, { kind: 'arrived', occurred_at: '2026-11-24T08:00:00Z', location: 'QAHMD' });
      expect(arrived, JSON.stringify(arrived)).toMatchObject({ status: 'recorded', kind: 'arrived', hub: false, notifiable: true, customer_draft: true, locationCode: 'QAHMD' });
      expect(await post(p.sid, { kind: 'discharged', occurred_at: '2026-11-24T09:00:00Z', location: 'Hamad Port' })).toMatchObject({ status: 'recorded', kind: 'discharged', notifiable: true });
      // the notice and the alerts are what they always were
      expect((await drafts(p.jid))[0]).toMatch(/Where it stands: Your cargo has arrived at the port of discharge\./);
      expect((await alerts(p.sid)).sort()).toEqual(['arrived', 'discharged']);
      // and the clocks: one each, none with days that nobody gave
      const clocks = await sql((t) => clocksOf(t, p.jid, NOW));
      expect(clocks.map((c) => [c.kind, c.source, c.state, c.start_date, c.start_place, c.free_days])).toEqual([
        ['demurrage', 'milestone', 'days_needed', '2026-11-24', 'QAHMD', null], ['detention', 'milestone', 'days_needed', '2026-11-24', 'QAHMD', null], ['port_storage', 'milestone', 'days_needed', '2026-11-24', 'QAHMD', null]]);   // the place as the first report wrote it
      expect(await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job_event WHERE job_id = $1 AND kind = 'freetime.started'`, [p.jid])).rows[0].n)).toBe(1);   // the second arrival report started nothing twice
      expect(await sql((t) => freeTimeTick(t, p.jid, NOW))).toEqual([]);   // a clock with no days is left alone
    }
    expect((await tasks('enter the free days')).filter((x) => x.includes('port storage, demurrage, detention')).length).toBeGreaterThanOrEqual(2);   // one task for each person, for each of the two jobs
  });
  it('the days come from the arrival notice when it gives a last free day for that port, and from a person otherwise; a manual clock is never overwritten', async () => {
    const p = await shipment({ destPort: 'Hamad Port', legs: [sea('Hamad Port')] });
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'last_free_day', $2, 'Asia/Qatar')`, [p.sid, d('2026-11-29T23:59:00Z')]));
    // a person had already set the detention clock by hand, before the arrival
    expect((await owner.req('PUT', `/jobs/${p.jid}/free-time`, { kind: 'detention', start_event: 'Gate-out at Hamad', start_date: '2026-11-25', free_days: 6, source: 'entered' })).status).toBe(200);
    await post(p.sid, { kind: 'discharged', occurred_at: '2026-11-24T09:00:00Z', location: 'Hamad Port' });
    const clocks = await sql((t) => clocksOf(t, p.jid, NOW));
    expect(clocks.map((c) => [c.kind, c.source, c.state, c.free_days, c.start_date])).toEqual([
      ['demurrage', 'milestone', 'days_needed', null, '2026-11-24'],
      ['detention', 'entered', 'last_days', 6, '2026-11-25'],         // theirs, untouched
      ['port_storage', 'document', 'last_days', 6, '2026-11-24']]);   // from the notice: 24 to 29 November
    // no days, no clock: a person cannot start one without giving them
    expect((await owner.req('PUT', `/jobs/${p.jid}/free-time`, { kind: 'demurrage', start_event: 'Discharge at Hamad', start_date: '2026-11-24', source: 'entered' })).status).toBe(400);
    expect((await owner.req('PUT', `/jobs/${p.jid}/free-time`, { kind: 'demurrage', start_event: 'Discharge at Hamad', start_date: '2026-11-24', free_days: 7, source: 'entered' })).status).toBe(200);
    expect((await sql((t) => clocksOf(t, p.jid, NOW))).find((c) => c.kind === 'demurrage')).toMatchObject({ free_days: 7, state: 'last_days', source: 'entered', start_place: 'Hamad Port' });
  });

  it('never at a transshipment hub: a discharge before the last sea leg starts nothing, whether it is called discharged or arrived, with or without a truck at the end', async () => {
    for (const road of [false, true]) {
      const h = await shipment({ destPort: 'Doha', legs: [
        sea('Jebel Ali', { latestArrival: d('2026-11-20T06:00:00Z') }),
        { sequence: 2, mode: 'sea', kind: 'feeder', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port', latestArrival: d('2026-11-25T06:00:00Z') },
        ...(road ? [{ sequence: 3, mode: 'road', kind: 'on_carriage', loadPort: 'Hamad Port', dischargePort: 'Doha', latestArrival: d('2026-11-26T06:00:00Z') }] : [])] });
      expect(await post(h.sid, { kind: 'discharged', occurred_at: '2026-11-20T08:00:00Z', location: 'Jebel Ali' })).toMatchObject({ kind: 'transshipment_discharged', legSequence: 1, hub: true, notifiable: false, customer_draft: false });
      expect(await post(h.sid, { kind: 'arrived', occurred_at: '2026-11-20T07:00:00Z', location: 'Jebel Ali', container_no: 'TGHU3456780' })).toMatchObject({ kind: 'transshipment_discharged', hub: true, notifiable: false });
      expect(await freeTimeRows(h.jid)).toBe(0);
      expect(await tasks('enter the free days')).not.toContain(expect.stringContaining(h.jid));
      // the arrival at the last sea port is where they start, at that port
      expect(await post(h.sid, { kind: 'discharged', occurred_at: '2026-11-25T08:00:00Z', location: 'Hamad Port' })).toMatchObject({ kind: 'discharged', legSequence: 2, hub: false, notifiable: true });
      expect((await sql((t) => clocksOf(t, h.jid, NOW))).map((c) => c.start_place)).toEqual(['Hamad Port', 'Hamad Port', 'Hamad Port']);
    }
  });
  it('and never where the port is not known: an arrival with no place on a shipment with legs, an unrecognised place, the end of a truck leg, an air arrival, a job that is not by sea', async () => {
    const legged = await shipment({ destPort: 'Doha', legs: [sea('Jebel Ali'), { sequence: 2, mode: 'sea', kind: 'feeder', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port', latestArrival: d('2026-11-25T06:00:00Z') }] });
    expect(await post(legged.sid, { kind: 'arrived', occurred_at: '2026-11-20T08:00:00Z' })).toMatchObject({ status: 'recorded', legSequence: null });   // no place: attached to no leg
    expect(await freeTimeRows(legged.jid)).toBe(0);
    const odd = await shipment({ destPort: 'Hamad Port', legs: [sea('Hamad Port')] });
    expect(await post(odd.sid, { kind: 'discharged', occurred_at: '2026-11-24T08:00:00Z', location: 'Somewhere Else' })).toMatchObject({ kind: 'unrecognised_discharge' });
    expect(await freeTimeRows(odd.jid)).toBe(0);
    const truck = await shipment({ destPort: 'Doha', legs: [sea('Fujairah', { latestArrival: d('2026-11-22T06:00:00Z') }), { sequence: 2, mode: 'road', kind: 'on_carriage', loadPort: 'Fujairah', dischargePort: 'Doha', latestArrival: d('2026-11-28T12:00:00Z') }] });
    await sql((t) => t.query(`DELETE FROM job_free_time WHERE job_id = $1`, [truck.jid]));
    expect(await post(truck.sid, { kind: 'arrived', occurred_at: '2026-11-28T10:00:00Z', location: 'Doha' })).toMatchObject({ legMode: 'road', notifiable: true });
    expect(await freeTimeRows(truck.jid)).toBe(0);   // the truck's arrival is a delivery place, not a port
    const air = await shipment({ destPort: 'Doha', legs: [{ sequence: 1, mode: 'air', kind: 'main', loadPort: 'DXB', dischargePort: 'DOH', latestArrival: d('2026-11-24T06:00:00Z') }] });
    await sql((t) => t.query(`UPDATE job SET mode = 'AIR' WHERE id = $1`, [air.jid]));
    await post(air.sid, { kind: 'arrived', occurred_at: '2026-11-24T08:00:00Z', location: 'DOH' });
    expect(await freeTimeRows(air.jid)).toBe(0);
    const notSea = await shipment({ destPort: 'Hamad Port', legs: [] });
    await sql((t) => t.query(`UPDATE job SET mode = 'AIR' WHERE id = $1`, [notSea.jid]));
    await post(notSea.sid, { kind: 'arrived', occurred_at: '2026-11-24T08:00:00Z', location: 'Hamad Port' });
    expect(await freeTimeRows(notSea.jid)).toBe(0);
  });
});

describe('jobs that had already arrived are listed, not back-filled', () => {
  it('the report lists an open job that arrived at its sea port with no clock, and leaves out one with a clock, a hub, a returned empty, a closed job, and a job that is not by sea', async () => {
    const { arrivedWithoutClocks } = await import('@marsa/module-workflow');
    const old = (jid: string, sid: string) => sql(async (t) => { await t.query(`DELETE FROM job_free_time WHERE job_id = $1`, [jid]); return sid; });
    const mk = async (o: { legs: Leg[]; at?: string; place?: string; kind?: string }) => {
      const x = await shipment({ destPort: 'Hamad Port', legs: o.legs });
      // an arrival recorded BEFORE the clocks existed: written straight in, as it would be in an existing database
      await sql(async (t) => {
        const leg = o.legs.length ? (await t.query(`SELECT id FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence LIMIT 1`, [x.sid])).rows[0].id as string : null;
        await t.query(`INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, source, recorded_by, location, leg_id) VALUES (app_current_tenant(), $1, $2, $3, 'manual', 'user:old', $4, $5)`, [x.sid, o.kind ?? 'discharged', o.at ?? '2026-11-20T08:00:00Z', o.place ?? 'Hamad Port', leg]);
      });
      return x;
    };
    const arrived = await mk({ legs: [{ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestArrival: d('2026-11-20T06:00:00Z') }] });
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'last_free_day', $2, 'Asia/Qatar')`, [arrived.sid, d('2026-11-27T23:59:00Z')]));
    const noLegs = await mk({ legs: [], place: 'Hamad Port' });
    const withClock = await mk({ legs: [{ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestArrival: d('2026-11-20T06:00:00Z') }] });
    await owner.req('PUT', `/jobs/${withClock.jid}/free-time`, { kind: 'detention', start_event: 'Discharge', start_date: '2026-11-20', free_days: 7, source: 'entered' });
    const hub = await mk({ legs: [{ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: 'Jebel Ali', latestArrival: d('2026-11-20T06:00:00Z') }, { sequence: 2, mode: 'sea', kind: 'feeder', loadPort: 'Jebel Ali', dischargePort: 'Hamad Port', latestArrival: d('2026-11-25T06:00:00Z') }] });
    const emptyBack = await mk({ legs: [{ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestArrival: d('2026-11-20T06:00:00Z') }] });
    await sql((t) => t.query(`INSERT INTO container_return (tenant_id, job_id, returned_on, interchange_ref, recorded_by) VALUES (app_current_tenant(), $1, '2026-11-26', 'EIR-1', 'user:test')`, [emptyBack.jid]));
    const closed = await mk({ legs: [{ sequence: 1, mode: 'sea', kind: 'main', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestArrival: d('2026-11-20T06:00:00Z') }] });
    await sql((t) => t.query(`UPDATE job SET status = 'done' WHERE id = $1`, [closed.jid]));
    const air = await mk({ legs: [{ sequence: 1, mode: 'air', kind: 'main', loadPort: 'DXB', dischargePort: 'DOH', latestArrival: d('2026-11-20T06:00:00Z') }], place: 'DOH' });
    void old;
    const report = await sql((t) => arrivedWithoutClocks(t, NOW));
    const ids = report.map((r) => r.job_id);
    expect(ids).toEqual(expect.arrayContaining([arrived.jid, noLegs.jid]));
    for (const left of [withClock, emptyBack, closed, air]) expect(ids, 'left out').not.toContain(left.jid);
    expect(ids).not.toContain(hub.jid);   // its only arrival is at a hub
    expect(report.find((r) => r.job_id === arrived.jid)).toMatchObject({ port: 'Hamad Port', arrived_on: '2026-11-20', days_since: 9, last_free_day_on_notice: '2026-11-27', stage: 'in_transit', department: 'operations' });
    // listing changes nothing: no clock appeared
    expect(await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job_free_time WHERE job_id = ANY($1)`, [[arrived.jid, noLegs.jid]])).rows[0].n)).toBe(0);
  });
});

describe('C. unplanned: B/L to Hamad, the carrier’s email ends the voyage at Fujairah, released there, a diversion surcharge (up to where round 2 starts)', () => {
  let sid: string, jid: string;
  const mail = { subject: 'Notice of diversion - MSC AURORA FA612E - B/L SWB-SYN-3001', date: d('2026-11-24T10:00:00Z'),
    body: 'Dear customer,\n\nDue to port congestion at Hamad Port, and in accordance with the liberty clause of the bill of lading, the voyage of MSC AURORA FA612E has been terminated at Fujairah. Container MSKU1234565 has been discharged at Fujairah on 2026-11-24 and is released to the consignee there.\n\nA diversion surcharge of USD 450 per container will be invoiced. Onward carriage to Hamad is for the consignee\'s account.\n\nBest regards,\nMSC' };
  beforeAll(async () => {
    ({ sid, jid } = await shipment({ destPort: 'Hamad Port', legs: [{ sequence: 1, mode: 'sea', kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestArrival: d('2026-11-24T06:00:00Z') }] }));
    await sql((t) => t.query(`UPDATE shipment SET bl_no = 'SWB-SYN-3001' WHERE id = $1`, [sid]));
  });
  it('the notice is read as the one fact the rules know (a discharge at Fujairah) and queued for a person: round 2 teaches it "terminated", "liberty clause" and the surcharge', async () => {
    const ev = parseStatusMail(mail);
    expect(ev.map((e) => [e.kind, e.containerNo, e.blNo, e.location])).toEqual([['discharged', C1, 'SWB-SYN-3001', 'Fujairah']]);
    expect(await proposeEvents(db, T, ev, 'email', 'user:test', NOW)).toMatchObject({ added: 1 });
  });
  it('a person confirms it: not the final port, matching no leg, so it is an unrecognised discharge with a task, no arrival and no customer notice (round 2 turns this into a diversion)', async () => {
    const [e] = await sql(async (t) => (await t.query(`SELECT id FROM port_event WHERE status = 'proposed' ORDER BY received_at DESC LIMIT 1`)).rows);
    const r = (await ops.post(`/tracking/port-events/${e!.id}/confirm`, {})).body;
    expect(r).toMatchObject({ status: 'recorded', kind: 'unrecognised_discharge', hub: false, notifiable: false, customer_draft: false, unrecognised: true });
    expect(await kinds(sid)).toEqual(['unrecognised_discharge']);
    const ref = await sql(async (t) => (await t.query(`SELECT reference FROM shipment WHERE id = $1`, [sid])).rows[0].reference as string);
    expect((await tasks(`${ref}: Unrecognised port`)).length).toBe(1);   // this shipment's own
    expect(await drafts(jid)).toEqual([]);
    expect(await alerts(sid)).toEqual([]);
    expect(await sql((t) => clocksOf(t, jid, NOW))).toEqual([]);   // nothing started: it is not known to be the port of discharge
    expect((await listLegs(db, T, sid)).map((l) => l.dischargeCode)).toEqual(['QAHMD']);   // the plan was not rewritten
  });
  it('released at Fujairah: the customer is told it was UAE customs, at Fujairah, for transit, and never "Customs has released your cargo"', async () => {
    const r = await post(sid, { kind: 'customs_released', occurred_at: '2026-11-24T14:00:00Z', location: 'Fujairah' });
    expect(r).toMatchObject({ status: 'recorded', notifiable: true, customer_draft: true, locationCode: 'AEFJR' });
    const [body] = await drafts(jid);
    expect(body).toMatch(/Latest: Released by UAE customs at Fujairah for transit \(container MSKU1234565\) on 2026-11-24\./);
    expect(body).toMatch(/Where it stands: Your cargo has been released by UAE customs at Fujairah for transit\./);
    expect(body).not.toMatch(/Customs has released your cargo/);
  });
  it('the same in Arabic for a customer written to in Arabic, and the template used is the customs one', async () => {
    const m = await sql(async (t) => (await t.query(`SELECT spec FROM job_message WHERE job_id = $1 AND kind = 'status_update' AND status = 'draft'`, [jid])).rows[0]);
    expect(m.spec.milestone).toMatchObject({ kind: 'customs_released', place: 'Fujairah', country: 'AE' });
    const { milestoneWords } = await import('@marsa/module-workflow');
    expect(milestoneWords({ label: 'Released by customs', kind: 'customs_released', place: 'Fujairah', country: 'AE' }, 'QA').said?.ar).toBe('أفرجت الجمارك الإماراتية عن بضاعتكم في Fujairah للعبور.');
  });
  it('whose customs it was is never claimed without a reason: a place the table does not know is named but not given a country; no place keeps the old sentence; the job’s own country keeps it too', async () => {
    const { milestoneWords } = await import('@marsa/module-workflow');
    const said = (o: Record<string, unknown>, clearance: string | null) => milestoneWords({ label: 'Released by customs', kind: 'customs_released', ...o }, clearance).said?.en;
    expect(said({ place: 'Somewhere Else' }, 'QA')).toBe('Your cargo has been released by customs at Somewhere Else.');
    expect(said({ place: 'Hamad Port', country: 'QA' }, 'QA')).toBe('Customs has released your cargo.');
    expect(said({}, 'QA')).toBe('Customs has released your cargo.');
    expect(said({ place: 'Fujairah', country: 'AE' }, null)).toBe('Your cargo has been released by UAE customs at Fujairah.');   // no customs country on the job: no "for transit"
    expect(milestoneWords({ label: 'Held by customs', kind: 'customs_held', place: 'Fujairah', country: 'AE' }, 'QA').said?.en).toBe('Your cargo is held by UAE customs at Fujairah for checks and we are following it up.');
  });

  describe('the diversion surcharge: a line to recharge to the customer, needs approval', () => {
    const base = (jobId: string) => sql(async (t) => { await t.query(`UPDATE job SET current_department = 'accounts', stage = 'invoicing' WHERE id = $1`, [jobId]); await addCharge(t, jobId, { kind: 'freight', direction: 'receivable', description: 'Ocean freight', amount: 1000, currency: 'USD', dept: 'accounts', sourceRef: null, by: 'user:test' }); });
    const add = (jobId: string, o: Record<string, unknown> = {}) => owner.post(`/jobs/${jobId}/accounts/charges`, { kind: 'diversion', direction: 'receivable', description: 'MSC AURORA ended the voyage at Fujairah', amount: 450, currency: 'USD', ...o });
    it('it is added as a line that needs approval, with a task; it is not in what the customer owes, and the invoice is not drafted while it waits', async () => {
      const j = await shipment({ destPort: 'Hamad Port', legs: [] });
      await base(j.jid);
      const r = await add(j.jid);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const line = (await sql((t) => listCharges(t, j.jid))).find((c) => c.kind === 'diversion')!;
      expect(line).toMatchObject({ direction: 'receivable', amount: 450, currency: 'USD', recharge_status: 'needs_approval', recharge_by: null });
      expect(line.description).toBe('Diversion surcharge (to recharge to the customer, needs approval): MSC AURORA ended the voyage at Fujairah');
      expect((await sql((t) => ledger(t, j.jid))).receivable).toBe(1000);   // what the customer owes does not include it yet
      expect((await tasks('diversion surcharge needs a decision')).length).toBeGreaterThanOrEqual(1);
      await expect(sql((t) => draftInvoice(t, ownerActor(), j.jid, NOW))).rejects.toThrow(/waiting for approval/);
      expect(await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM customer_invoice WHERE job_id = $1`, [j.jid])).rows[0].n)).toBe(0);   // never auto-billed
    });
    it('approved: it goes on the invoice, once, and the decision is on record', async () => {
      const j = await shipment({ destPort: 'Hamad Port', legs: [] });
      await base(j.jid);
      await add(j.jid, { amount: 450 });
      const id = (await sql((t) => listCharges(t, j.jid))).find((c) => c.kind === 'diversion')!.id;
      expect((await staff.post(`/jobs/${j.jid}/accounts/charges/${id}/recharge`, { decision: 'approve' })).status).toBeGreaterThanOrEqual(400);   // not for just anyone
      const ok = await owner.post(`/jobs/${j.jid}/accounts/charges/${id}/recharge`, { decision: 'approve' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect((await owner.post(`/jobs/${j.jid}/accounts/charges/${id}/recharge`, { decision: 'approve' })).status).toBe(409);   // decided once
      const inv = await sql((t) => draftInvoice(t, ownerActor(), j.jid, NOW));
      expect(inv.invoice.lines.map((l) => [l.description, l.converted])).toEqual([['Ocean freight', 1000], ['Diversion surcharge (to recharge to the customer, needs approval): MSC AURORA ended the voyage at Fujairah', 450]]);
      expect(inv.invoice.total).toBe(1450);
      expect((await sql((t) => listCharges(t, j.jid))).find((c) => c.id === id)).toMatchObject({ recharge_status: 'approved', recharge_by: `user:${ownerId}` });
    });
    it('declined: it needs a reason, it stays on the job as declined, and the invoice goes without it; a surcharge is never dropped', async () => {
      const j = await shipment({ destPort: 'Hamad Port', legs: [] });
      await base(j.jid);
      await add(j.jid);
      const id = (await sql((t) => listCharges(t, j.jid))).find((c) => c.kind === 'diversion')!.id;
      expect((await owner.post(`/jobs/${j.jid}/accounts/charges/${id}/recharge`, { decision: 'decline' })).status).toBe(400);   // no reason
      expect((await owner.post(`/jobs/${j.jid}/accounts/charges/${id}/recharge`, { decision: 'decline', note: 'The consignee pays the carrier directly' })).status).toBe(200);
      const inv = await sql((t) => draftInvoice(t, ownerActor(), j.jid, NOW));
      expect(inv.invoice.total).toBe(1000);
      const kept = (await sql((t) => listCharges(t, j.jid))).find((c) => c.id === id)!;
      expect(kept).toMatchObject({ recharge_status: 'declined', recharge_note: 'The consignee pays the carrier directly', recharge_by: `user:${ownerId}`, amount: 450 });
      expect((await sql((t) => ledger(t, j.jid))).receivable).toBe(1000);
    });
    it('noticing the same carrier invoice twice adds one line; a charge that is not waiting cannot be decided', async () => {
      const j = await shipment({ destPort: 'Hamad Port', legs: [] });
      const { addDiversionSurcharge } = await import('@marsa/module-workflow');
      const a = await sql((t) => addDiversionSurcharge(t, ownerActor(), j.jid, { amount: 450, currency: 'USD', sourceRef: 'carrier_notice:1' }));
      const b = await sql((t) => addDiversionSurcharge(t, ownerActor(), j.jid, { amount: 450, currency: 'USD', sourceRef: 'carrier_notice:1' }));
      expect([a.created, b.created, a.id === b.id]).toEqual([true, false, true]);
      expect((await sql((t) => listCharges(t, j.jid))).filter((c) => c.kind === 'diversion')).toHaveLength(1);
      await sql((t) => t.query(`UPDATE job SET current_department = 'accounts' WHERE id = $1`, [j.jid]));
      expect((await owner.post(`/jobs/${j.jid}/accounts/charges/${randomUUID()}/recharge`, { decision: 'approve' })).status).toBe(404);
    });
    it('a held-up invoice cannot go out either: the Send route refuses an invoice message while a surcharge waits', async () => {
      const j = await shipment({ destPort: 'Hamad Port', legs: [] });
      await base(j.jid);
      await sql((t) => draftInvoice(t, ownerActor(), j.jid, NOW));   // drafted before the surcharge turned up
      await add(j.jid);
      const msg = await sql(async (t) => (await t.query(`SELECT id, to_addrs, cc_addrs, subject, body FROM job_message WHERE job_id = $1 AND kind = 'invoice' AND status = 'draft'`, [j.jid])).rows[0]);
      const { claimJobMessage, jobMessageHash } = await import('@marsa/module-workflow');
      await expect(sql((t) => claimJobMessage(t, ownerActor(), msg.id, { contentHash: jobMessageHash(msg), mailboxId: randomUUID(), hourlyCap: 20 }))).rejects.toThrow(/waiting for approval/);
    });
  });
});

describe('where the duty is paid: a job field, no default, required before an import declaration is ready', () => {
  const SIG = { requiredKnown: true, received: 1, total: 1, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [], facts: { 'commercial.total_amount': '1000', 'commercial.currency': 'QAR' }, containers: [] } as never;
  let jid: string, D: Client;
  beforeAll(async () => {
    D = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs' })).email);
    const j = await shipment({ destPort: 'Hamad Port', legs: [], dept: 'customs' });
    jid = j.jid;
    await sql((t) => t.query(`UPDATE job SET stage = 'declaration_prep' WHERE id = $1`, [jid]));
  });
  const missing = async () => { await sql((t) => customsTick(t, jid, SIG, null, NOW)); return sql(async (t) => (await t.query(`SELECT missing, status, kind FROM customs_declaration WHERE job_id = $1`, [jid])).rows[0] as { missing: string[]; status: string; kind: string }); };
  const ASK = 'Where the duty is paid (at the first entry into the customs bloc, or at the destination)';
  it('there is no default: a new job has none, and an import declaration waits on it', async () => {
    expect(await sql(async (t) => (await t.query(`SELECT duty_paid_at FROM job WHERE id = $1`, [jid])).rows[0].duty_paid_at)).toBeNull();
    const d0 = await missing();
    expect(d0.kind).toBe('import'); expect(d0.status).toBe('draft'); expect(d0.missing).toContain(ASK);
  });
  it('only Customs, a Manager or an Owner sets it, and only one of the two answers', async () => {
    expect((await staff.req('PUT', `/jobs/${jid}/duty-paid-at`, { value: 'destination' })).status).toBeGreaterThanOrEqual(400);
    expect((await D.req('PUT', `/jobs/${jid}/duty-paid-at`, { value: 'wherever' })).status).toBe(400);
    expect((await D.req('PUT', `/jobs/${jid}/duty-paid-at`, { value: 'first_gcc_entry' })).status).toBe(200);
    expect((await missing()).missing).not.toContain(ASK);
    expect((await D.req('PUT', `/jobs/${jid}/duty-paid-at`, { value: 'destination' })).status).toBe(200);
    expect(await sql(async (t) => (await t.query(`SELECT duty_paid_at FROM job WHERE id = $1`, [jid])).rows[0].duty_paid_at)).toBe('destination');
    expect(await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'customs.duty_paid_at' AND entity_id = $1`, [jid])).rows[0].n)).toBe(2);
    // and it can be taken back: the declaration waits again
    expect((await D.req('PUT', `/jobs/${jid}/duty-paid-at`, { value: null })).status).toBe(200);
    expect((await missing()).missing).toContain(ASK);
  });
  it('it travels on the declaration worksheet, and the kinds with no import duty do not ask', async () => {
    await D.req('PUT', `/jobs/${jid}/duty-paid-at`, { value: 'first_gcc_entry' });
    await missing();
    expect(await sql(async (t) => (await t.query(`SELECT data->>'duty_paid_at' AS v FROM customs_declaration WHERE job_id = $1`, [jid])).rows[0].v)).toBe('first_gcc_entry');
    const tr = await shipment({ destPort: 'Hamad Port', legs: [], dept: 'customs' });
    await sql(async (t) => { await t.query(`UPDATE shipment SET transit_through_country = true WHERE id = $1`, [tr.sid]); await t.query(`UPDATE job SET stage = 'declaration_prep' WHERE id = $1`, [tr.jid]); });
    await sql((t) => customsTick(t, tr.jid, SIG, null, NOW));
    const t2 = await sql(async (t) => (await t.query(`SELECT missing, kind FROM customs_declaration WHERE job_id = $1`, [tr.jid])).rows[0]);
    expect(t2.kind).toBe('transit'); expect(t2.missing).not.toContain(ASK);
  });
});

/**
 * Round 2a: job.destination_port was three things. It is now three fields: the final destination (what the customer sees), the SEA discharge port (the last sea leg: arrival, clocks, the truck's pickup)
 * and the customs entry point (a port or a border post: the customs country). Existing jobs have all three equal to what they had; readers fall back to the destination when a field is empty.
 */
describe('round 2a: final destination, sea discharge port, customs entry point', () => {
  const ports = (jid: string) => sql(async (t) => (await t.query(`SELECT destination_port AS dest, discharge_port AS sea, customs_entry_point AS customs FROM job WHERE id = $1`, [jid])).rows[0] as { dest: string; sea: string; customs: string });
  const notice = (jid: string) => sql(async (t) => arrivalNoticeMessage((await t.query(`SELECT * FROM job WHERE id = $1`, [jid])).rows[0] as never, 'Marsa Test', null).body);
  const noticeSubject = (jid: string) => sql(async (t) => arrivalNoticeMessage((await t.query(`SELECT * FROM job WHERE id = $1`, [jid])).rows[0] as never, 'Marsa Test', null).subject);
  const sea = (disch: string, extra: Partial<Leg> = {}): Leg => ({ sequence: 1, mode: 'sea', kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: disch, latestDeparture: d('2026-11-05T08:00:00Z'), latestArrival: d('2026-11-22T06:00:00Z'), ...extra });
  const road = (from: string, to: string): Leg => ({ sequence: 2, mode: 'road', kind: 'on_carriage', carrier: 'Gulf Haulage', loadPort: from, dischargePort: to, latestArrival: d('2026-11-28T12:00:00Z') });

  it('plain Hamad import, unchanged: the three are the same port, Qatar clears it, the notice names it once and says nothing about going on', async () => {
    const { sid, jid } = await shipment({ destPort: 'Hamad', legs: [sea('Hamad')] });
    expect(await ports(jid)).toEqual({ dest: 'Hamad', sea: 'Hamad', customs: 'Hamad' });
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('QA');
    const body = await notice(jid);
    expect(body).toMatch(/due to arrive at Hamad, Qatar shortly\./);
    expect(body).not.toMatch(/goes on from there/);
    expect(await noticeSubject(jid)).toMatch(/Arrival notice: Hamad, Qatar$/);
    expect(await post(sid, { kind: 'discharged', occurred_at: '2026-11-22T08:00:00Z', location: 'Hamad' })).toMatchObject({ kind: 'discharged', notifiable: true, customer_draft: true });
    expect((await sql((t) => clocksOf(t, jid, NOW))).map((c) => c.kind)).toEqual(['demurrage', 'detention', 'port_storage']);
    expect(await ports(jid)).toEqual({ dest: 'Hamad', sea: 'Hamad', customs: 'Hamad' });
  });

  it('A: discharge Fujairah, delivery Doha by road: destination Doha, sea port Fujairah, customs Doha; the notice, the timeline and the country read the right one', async () => {
    const { jid } = await shipment({ destPort: 'Doha', legs: [sea('Fujairah'), road('Fujairah', 'Doha')] });
    expect(await ports(jid)).toEqual({ dest: 'Doha', sea: 'Fujairah', customs: 'Doha' });
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('QA');
    expect(await noticeSubject(jid)).toBe(`[${await sql(async (t) => (await t.query(`SELECT reference FROM job WHERE id = $1`, [jid])).rows[0].reference as string)}] Arrival notice: Fujairah`);
    expect(await notice(jid)).toMatch(/due to arrive at Fujairah shortly, and goes on from there to Doha, Qatar\./);
    const arrival = (await sql((t) => clearanceTimeline(t, jid, NOW))).steps.find((x) => x.key === 'arrival')!;
    expect(arrival.note).toBe('Customs entry: Doha. Sea discharge: Fujairah.');
  });

  it('B: discharge Sohar, delivery Doha through two borders: sea port Sohar, customs Doha, the truck collects at Sohar', async () => {
    const { jid } = await shipment({ destPort: 'Doha', legs: [sea('Sohar'), road('Sohar', 'Doha')] });
    expect(await ports(jid)).toEqual({ dest: 'Doha', sea: 'Sohar', customs: 'Doha' });
    await sql(async (t) => { await importHauliers(t, [{ haulier: 'Oman Gulf Haulage 2a', emails: ['sohar2a@omangulf.example'], country: 'OM', port: 'Sohar', area: 'Doha', equipment: null, line: 9 }], 'user:test'); });
    await sql((t) => t.query(`UPDATE job SET current_department = 'transport', stage = 'planning' WHERE id = $1`, [jid]));
    await sql((t) => setDeliveryDetails(t, ownerActor(), jid, { address: 'Warehouse 12, Doha', area: 'Doha' }, NOW));
    expect((await sql((t) => getOrder(t, jid)))?.pickup_port).toBe('Sohar');
  });

  it('the legs move the sea port when a person changes the discharge port of the sea leg, and the road leg keeps customs at the destination', async () => {
    const { sid, jid } = await shipment({ destPort: 'Doha', legs: [sea('Fujairah'), road('Fujairah', 'Doha')] });
    await saveLeg(db, T, sid, sea('Sohar') as never, 'manual', 'user:test', NOW);
    expect(await ports(jid)).toEqual({ dest: 'Doha', sea: 'Sohar', customs: 'Doha' });
  });

  it('a border post a person typed as the customs entry point decides the country, and a later leg change never moves it', async () => {
    const { sid, jid } = await shipment({ destPort: 'Doha', legs: [sea('Fujairah'), road('Fujairah', 'Doha')] });
    expect((await owner.patch(`/jobs/${jid}`, { customs_entry_point: 'Hatta' })).status).toBe(200);
    expect(await ports(jid)).toEqual({ dest: 'Doha', sea: 'Fujairah', customs: 'Hatta' });
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('AE');
    await saveLeg(db, T, sid, sea('Sohar') as never, 'manual', 'user:test', NOW);
    expect(await ports(jid)).toEqual({ dest: 'Doha', sea: 'Sohar', customs: 'Hatta' });
  });

  it('C: a carrier’s notice ends the voyage at Fujairah: nothing is rewritten; a person who accepts it sets the sea port, and the customs entry point and the destination stay where they were', async () => {
    const { sid, jid } = await shipment({ destPort: 'Hamad Port', legs: [sea('Hamad Port')] });
    expect(await post(sid, { kind: 'discharged', occurred_at: '2026-11-24T08:00:00Z', location: 'Fujairah' })).toMatchObject({ kind: 'unrecognised_discharge', notifiable: false });
    expect(await ports(jid)).toEqual({ dest: 'Hamad Port', sea: 'Hamad Port', customs: 'Hamad Port' });
    expect((await owner.patch(`/jobs/${jid}`, { discharge_port: 'Fujairah' })).status).toBe(200);
    expect(await ports(jid)).toEqual({ dest: 'Hamad Port', sea: 'Fujairah', customs: 'Hamad Port' });
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('QA');
    expect(await notice(jid)).toMatch(/due to arrive at Fujairah shortly, and goes on from there to Hamad Port/);
  });

  it('a new job has all three equal to the destination; changing the destination moves the two that followed it, never one a person set', async () => {
    const made = await owner.post('/jobs', { customer_name: 'Argus Trading', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', destination_port: 'Hamad' });
    expect(made.status).toBe(201);
    const jid = (made.body as { id: string }).id;
    expect(await ports(jid)).toEqual({ dest: 'Hamad', sea: 'Hamad', customs: 'Hamad' });
    expect((await owner.patch(`/jobs/${jid}`, { destination_port: 'Doha' })).status).toBe(200);
    expect(await ports(jid)).toEqual({ dest: 'Doha', sea: 'Doha', customs: 'Doha' });
    expect((await owner.patch(`/jobs/${jid}`, { customs_entry_point: 'Hatta' })).status).toBe(200);
    expect((await owner.patch(`/jobs/${jid}`, { destination_port: 'Khor' })).status).toBe(200);
    expect(await ports(jid)).toEqual({ dest: 'Khor', sea: 'Khor', customs: 'Hatta' });
  });

  it('a job with no discharge port or customs entry point of its own (made with SQL, as older code paths did) reads the destination', async () => {
    const jid = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, destination_port, destination_country, direction) VALUES (app_current_tenant(), $1, 'operations', 'new', 'test', 'Hamad', 'QA', 'import') RETURNING id`, [`J2A-${run}-${randomUUID().slice(0, 4)}`])).rows[0].id as string);
    expect((await sql((t) => clearanceCountry(t, jid))).country).toBe('QA');
    expect(await notice(jid)).toMatch(/due to arrive at Hamad, Qatar/);
  });
});

describe('LCL: only the warehouse storage clock at a sea arrival; FCL keeps all three', () => {
  const HAMAD: Leg = { sequence: 1, mode: 'sea', kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: 'Hamad Port', latestDeparture: d('2026-11-05T08:00:00Z'), latestArrival: d('2026-11-22T06:00:00Z') };
  const clocks = (jid: string) => sql(async (t) => (await t.query(`SELECT kind, free_days, source, start_place FROM job_free_time WHERE job_id = $1 ORDER BY kind`, [jid])).rows as Array<{ kind: string; free_days: number | null; source: string; start_place: string | null }>);
  const lcl = async (lfd?: string) => {
    const x = await shipment({ destPort: 'Hamad Port', legs: [HAMAD] });
    await sql((t) => t.query(`UPDATE job SET mode = 'LCL' WHERE id = $1`, [x.jid]));
    if (lfd) await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'last_free_day', $2, 'Asia/Qatar')`, [x.sid, d(lfd)]));
    return x;
  };

  it('an LCL arrival starts the warehouse storage clock only, with "days needed" and one task when no days are known; no demurrage, no detention', async () => {
    const { sid, jid } = await lcl();
    expect(await post(sid, { kind: 'discharged', occurred_at: '2026-11-22T08:00:00Z', location: 'Hamad Port' })).toMatchObject({ kind: 'discharged', notifiable: true });
    expect(await clocks(jid)).toEqual([{ kind: 'port_storage', free_days: null, source: 'milestone', start_place: 'Hamad Port' }]);
    expect((await sql((t) => clocksOf(t, jid, NOW))).map((c) => [c.kind, c.state])).toEqual([['port_storage', 'days_needed']]);
    const ref = await sql(async (t) => (await t.query(`SELECT reference FROM job WHERE id = $1`, [jid])).rows[0].reference as string);
    const asked = await tasks(`${ref}: enter the free`);   // one per person on the job
    expect(asked.length).toBeGreaterThan(0);
    for (const title of asked) expect(title).toBe(`${ref}: enter the free days (port storage)`);
    const ev = await sql(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'freetime.started'`, [jid])).rows.map((r) => r.summary as string));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatch(/The days still to be entered: port storage\./);
    expect(ev[0]).not.toMatch(/demurrage|detention/);
  });

  it('an LCL arrival with a last free day on the notice: the storage days come from the notice and nothing is asked for', async () => {
    const { sid, jid } = await lcl('2026-11-28T20:59:00Z');
    await post(sid, { kind: 'discharged', occurred_at: '2026-11-22T08:00:00Z', location: 'Hamad Port' });
    expect(await clocks(jid)).toEqual([{ kind: 'port_storage', free_days: 7, source: 'document', start_place: 'Hamad Port' }]);
  });

  it('a person can still set a detention clock on an LCL job by hand (manual clocks still work)', async () => {
    const { sid, jid } = await lcl();
    await post(sid, { kind: 'discharged', occurred_at: '2026-11-22T08:00:00Z', location: 'Hamad Port' });
    expect((await owner.req('PUT', `/jobs/${jid}/free-time`, { kind: 'detention', start_event: 'Container released', start_date: '2026-11-22', free_days: 5, source: 'entered' })).status).toBe(200);
    expect((await clocks(jid)).map((c) => c.kind)).toEqual(['detention', 'port_storage']);
  });

  it('FCL is unchanged: all three clocks', async () => {
    const x = await shipment({ destPort: 'Hamad Port', legs: [HAMAD] });
    await post(x.sid, { kind: 'discharged', occurred_at: '2026-11-22T08:00:00Z', location: 'Hamad Port' });
    expect((await clocks(x.jid)).map((c) => c.kind)).toEqual(['demurrage', 'detention', 'port_storage']);
  });

  it('the report says which clocks each job needs: warehouse storage for LCL, all three otherwise', async () => {
    const { arrivedWithoutClocks } = await import('@marsa/module-workflow');
    const old = async (mode: 'LCL' | 'FCL') => {
      const x = await shipment({ destPort: 'Hamad Port', legs: [HAMAD] });
      await sql(async (t) => {
        await t.query(`UPDATE job SET mode = $2 WHERE id = $1`, [x.jid, mode]);
        const leg = (await t.query(`SELECT id FROM shipment_leg WHERE shipment_id = $1`, [x.sid])).rows[0].id as string;
        await t.query(`INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, source, recorded_by, location, leg_id) VALUES (app_current_tenant(), $1, 'discharged', '2026-11-20T08:00:00Z', 'manual', 'user:old', 'Hamad Port', $2)`, [x.sid, leg]);
      });
      return x.jid;
    };
    const [l, f] = [await old('LCL'), await old('FCL')];
    const report = await sql((t) => arrivedWithoutClocks(t, NOW));
    expect(report.find((r) => r.job_id === l)).toMatchObject({ mode: 'LCL', clocks_to_add: 'port storage' });
    expect(report.find((r) => r.job_id === f)).toMatchObject({ mode: 'FCL', clocks_to_add: 'port storage, demurrage, detention' });
  });
});

describe('the destination tariff prices the port the cargo is discharged at', () => {
  const lines = (jid: string) => sql(async (t) => destinationTariffFor(t, (await t.query(`SELECT * FROM job WHERE id = $1`, [jid])).rows[0] as never));
  const sea = (disch: string): Leg => ({ sequence: 1, mode: 'sea', kind: 'main', vessel: 'MSC AURORA', imo: '9234567', voyage: 'FA612E', loadPort: 'Shanghai', dischargePort: disch, latestDeparture: d('2026-11-05T08:00:00Z'), latestArrival: d('2026-11-22T06:00:00Z') });
  const road: Leg = { sequence: 2, mode: 'road', kind: 'on_carriage', carrier: 'Gulf Haulage', loadPort: 'Fujairah', dischargePort: 'Doha', latestArrival: d('2026-11-28T12:00:00Z') };
  beforeAll(async () => {
    await sql(async (t) => {
      for (const [port, label, amount] of [['Fujairah', 'THC Fujairah', 120], ['Fujairah', 'Delivery order Fujairah', 40], ['Doha', 'THC Doha', 999], ['Hamad', 'THC Hamad', 200]] as const) {
        await saveTariffLine(t, ownerActor(), { port, mode: 'FCL', label, basis: label.startsWith('Delivery') ? 'per_bl' : 'per_container', currency: 'USD', amount });
      }
    });
  });
  it('Fujairah discharge, Doha destination: the Fujairah charges are priced, never Doha\u2019s', async () => {
    const { jid } = await shipment({ destPort: 'Doha', legs: [sea('Fujairah'), road] });
    const r = await lines(jid);
    expect(r).toMatchObject({ portKnown: true, port: 'Fujairah' });
    expect(r.lines.map((l) => [l.label, l.total])).toEqual([['Delivery order Fujairah', 40], ['THC Fujairah', 120]]);
  });
  it('plain Hamad is unchanged: the Hamad charges, for the one container', async () => {
    const { jid } = await shipment({ destPort: 'Hamad', legs: [sea('Hamad')] });
    const r = await lines(jid);
    expect(r).toMatchObject({ portKnown: true, port: 'Hamad' });
    expect(r.lines.map((l) => [l.label, l.total])).toEqual([['THC Hamad', 200]]);
  });
  it('a job with no sea port of its own (made with SQL) falls back to the destination, as every other reader does', async () => {
    const jid = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, destination_port, mode, container_type, container_count) VALUES (app_current_tenant(), $1, 'sales', 'new', 'test', 'Hamad', 'FCL', '40HC', 2) RETURNING id`, [`JT-${run}-${randomUUID().slice(0, 4)}`])).rows[0].id as string);
    expect((await lines(jid)).lines.map((l) => [l.label, l.total])).toEqual([['THC Hamad', 400]]);
  });
  it('a discharge port with no lines is not priced from the destination: the port is unknown, and says which port it looked for', async () => {
    const { jid } = await shipment({ destPort: 'Doha', legs: [sea('Sohar'), { ...road, loadPort: 'Sohar' }] });
    expect(await lines(jid)).toEqual({ lines: [], portKnown: false, port: 'Sohar' });
  });
});
