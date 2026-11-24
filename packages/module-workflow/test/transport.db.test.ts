import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  afterSent, bookHaulier, createJob, getOrder, handleInboundMail, handOff, hashId, importHauliers, jobMessages, listCharges, listHauliers, matchHauliers, parseHaulierCsv, recordAppointment,
  recordDelivered, recordEmptyReturned, recordTruckLeft, selectHaulage, setDeliveryDetails, setStage, transportTick, type Actor, type MailText,
} from '../src/index.ts';

loadEnv();
let db: Db;
let T: string;
let jobId: string;
const people: Record<string, Actor> = {};
const NOW = new Date('2026-11-12T08:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const msgs = async (kind: string) => (await tx((t) => jobMessages(t, jobId))).filter((m) => m.kind === kind);
const stage = () => tx(async (t) => (await t.query(`SELECT stage FROM job WHERE id = $1`, [jobId])).rows[0].stage as string);
async function markSent(id: string, at: Date, replied?: Date) {
  const mid = `<sent-${id}@noor.test>`;
  await tx(async (t) => {
    const m = (await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2, replied_at = $3, rfc_message_id = $4, rfc_message_id_hash = $5 WHERE id = $1 RETURNING id, job_id, kind, partner_id`, [id, at, replied ?? null, mid, hashId(mid)])).rows[0];
    const name = m.partner_id ? (await t.query(`SELECT name FROM freight_partner WHERE id = $1`, [m.partner_id])).rows[0].name : null;
    await afterSent(t, people.transport!, { ...m, partner_name: name });
  });
  return mid;
}

const HAULIERS = `haulier,email,country,port,area,equipment
Al Safa Trucking,dispatch@alsafa.example,QA,Hamad,Doha,
Al Safa Trucking,dispatch@alsafa.example,QA,Hamad,Industrial Area,40HC
Gulf Haulage,"ops@gulfhaul.example;rates@gulfhaul.example",QA,Hamad,,
Mesaieed Movers,mm@movers.example,QA,Mesaieed,Doha,
Bad Row,not-an-email,QA,Hamad,Doha,
`;

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  for (const d of ['sales', 'operations', 'customs', 'transport', 'accounts'] as Department[]) {
    const id: string = await tx((t) => createUser(t, { email: `${d}.${randomUUID().slice(0, 6)}@noor.test`, displayName: d, role: 'staff', department: d, password: 'a-long-password-1' }, 'test'));
    people[d] = { label: `user:${id}`, userId: id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] };
  }
  const parsed = parseHaulierCsv(HAULIERS);
  expect(parsed.problems).toEqual([{ line: 6, message: expect.stringMatching(/not an email/) }]);
  await tx((t) => importHauliers(t, parsed.rows, 'test', 1));
  jobId = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', container_count: 1, container_type: '40HC', origin_country: 'KR', destination_country: 'QA', destination_port: 'Hamad', commodity: 'Brake pads', weight_kg: 12000 }))).id;
  await tx((t) => setStage(t, people.sales!, jobId, 'booked'));
  await tx((t) => handOff(t, people.sales!, jobId, 'documentation'));
  await tx((t) => setStage(t, people.operations!, jobId, 'documents'));
  await tx((t) => handOff(t, people.operations!, jobId, 'operations'));
  await tx((t) => setStage(t, people.operations!, jobId, 'delivery_order'));
  await tx((t) => handOff(t, people.operations!, jobId, 'customs'));
  await tx((t) => setStage(t, people.customs!, jobId, 'released'));
  await tx((t) => handOff(t, people.customs!, jobId, 'transport'));
});
afterAll(async () => db.end());

describe('the haulier directory', () => {
  it('is imported once, merging the same haulier; hauliers are matched by port, area and equipment', async () => {
    const list = await tx(listHauliers);
    expect(list.map((h) => h.name)).toEqual(['Al Safa Trucking', 'Gulf Haulage', 'Mesaieed Movers']);
    const names = async (o: Parameters<typeof matchHauliers>[1]) => (await tx((t) => matchHauliers(t, o))).map((h) => h.name);
    expect(await names({ pickup_port: 'Hamad', delivery_area: 'Doha, West Bay', equipment: '1 × 40HC' })).toEqual(['Al Safa Trucking', 'Gulf Haulage']);
    expect(await names({ pickup_port: 'Hamad', delivery_area: 'Al Khor', equipment: '1 × 40HC' })).toEqual(['Gulf Haulage']);
    expect(await names({ pickup_port: 'Mesaieed', delivery_area: 'Doha', equipment: null })).toEqual(['Mesaieed Movers']);
    expect(await names({ pickup_port: 'Hamad', delivery_area: 'Doha', equipment: 'LCL' })).toEqual(['Al Safa Trucking', 'Gulf Haulage']);
    const again = await tx((t) => importHauliers(t, parseHaulierCsv(HAULIERS).rows, 'test'));
    expect(again).toMatchObject({ hauliers_added: 0, areas_added: 0 });
  });
});

describe('a released job reaches Transport', () => {
  it('the delivery order opens and the customer is asked where to deliver, once, then reminded after 2 days, up to 3 times', async () => {
    expect(await tx((t) => transportTick(t, jobId, NOW))).toEqual(['drafted delivery request']);
    expect(await tx((t) => transportTick(t, jobId, NOW))).toEqual([]);
    const o = (await tx((t) => getOrder(t, jobId)))!;
    expect(o).toMatchObject({ status: 'planning', pickup_port: 'Hamad', equipment: '1 × 40HC' });
    const [d] = await msgs('delivery_request');
    expect(d).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(d!.body).toMatch(/full delivery address/);
    await markSent(d!.id, NOW);
    expect(await tx((t) => transportTick(t, jobId, day(1)))).toEqual([]);
    expect(await tx((t) => transportTick(t, jobId, day(2)))).toEqual(['drafted delivery request']);
    await markSent((await msgs('delivery_request')).find((m) => m.status === 'draft')!.id, day(2));
    await tx((t) => transportTick(t, jobId, day(4)));
    await markSent((await msgs('delivery_request')).find((m) => m.status === 'draft')!.id, day(4));
    await tx((t) => transportTick(t, jobId, day(8)));
    const ev = await tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'transport.chase_limit'`, [jobId])).rows);
    expect(ev[0]!.summary).toMatch(/Asked 3 times/);
  });

  it('only Transport records the details; they ask the matching hauliers for prices (drafts), once', async () => {
    await expect(tx((t) => setDeliveryDetails(t, people.sales!, jobId, { address: 'x', area: 'Doha' }))).rejects.toMatchObject({ code: 'not_found' });
    await expect(tx((t) => setDeliveryDetails(t, people.transport!, jobId, { address: '', area: '' }))).rejects.toMatchObject({ code: 'invalid' });
    const r = await tx((t) => setDeliveryDetails(t, people.transport!, jobId, { address: 'Plot 5, Industrial Area, Doha', area: 'Industrial Area, Doha', contactName: 'Khalid', contactPhone: '+97455512345', deliveryDate: '2026-11-25' }, day(9)));
    expect(r).toMatchObject({ drafted: 2 });
    expect(r.hauliers.sort()).toEqual(['Al Safa Trucking', 'Gulf Haulage']);
    const reqs = await msgs('truck_request');
    expect(reqs.map((m) => [m.partner_name, m.status]).sort()).toEqual([['Al Safa Trucking', 'draft'], ['Gulf Haulage', 'draft']]);
    expect(reqs[0]!.body).toMatch(/Collect from: Hamad[\s\S]*Deliver to: Plot 5, Industrial Area, Doha[\s\S]*Equipment: 1 × 40HC/);
    expect((await tx((t) => getOrder(t, jobId)))!.status).toBe('haulier_requested');
    // The customer is not asked for an address we now hold: no delivery request is left waiting as a draft.
    expect((await msgs('delivery_request')).filter((m) => m.status === 'draft')).toEqual([]);
    expect(await tx((t) => transportTick(t, jobId, day(9)))).toEqual([]);
  });

  it('the hauliers’ replies are read and compared by themselves when all have answered; the cheapest is suggested', async () => {
    const [a, g] = [(await msgs('truck_request')).find((m) => m.partner_name === 'Al Safa Trucking')!, (await msgs('truck_request')).find((m) => m.partner_name === 'Gulf Haulage')!];
    const midA = await markSent(a.id, day(9));
    const midG = await markSent(g.id, day(9));
    const mail = (from: string, mid: string, body: string): MailText => ({ messageId: `<${randomUUID()}@h.test>`, from, to: ['x@noor.test'], subject: 'Re: truck', body, date: day(10), inReplyTo: [mid], references: [mid] });
    const ctx = { reader: null, now: day(10), mailbox: { address: 'x@noor.test', userId: people.transport!.userId! } };
    expect(await handleInboundMail(db, T, mail('dispatch@alsafa.example', midA, 'Total all-in QAR 900 including unloading.'), ctx)).toMatchObject({ kind: 'partner_reply', result: 'quote', compared: false });
    expect(await handleInboundMail(db, T, mail('rates@gulfhaul.example', midG, 'Our price is total QAR 1,100.'), ctx)).toMatchObject({ result: 'quote', compared: true });
    const o = (await tx((t) => getOrder(t, jobId)))!;
    expect(o.status).toBe('compared');
    const best = await tx(async (t) => (await t.query(`SELECT p.name, q.purpose, q.total_amount FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1`, [o.selected_quote_id])).rows[0]);
    expect(best).toMatchObject({ name: 'Al Safa Trucking', purpose: 'haulage', total_amount: 900 });
    // Haulage prices never mix into the freight quotes Sales compares.
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM partner_quote WHERE job_id = $1 AND purpose = 'freight'`, [jobId])).rows[0].n)).toBe(0);
  });

  it('a person can choose the other haulier; booking is a draft, and sending it commits the money: a cost, and the customer re-billed with the margin', async () => {
    const quotes = await tx(async (t) => (await t.query(`SELECT q.id, p.name FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.job_id = $1 AND q.purpose = 'haulage'`, [jobId])).rows);
    await tx((t) => selectHaulage(t, people.transport!, jobId, quotes.find((q) => q.name === 'Gulf Haulage')!.id));
    await tx((t) => selectHaulage(t, people.transport!, jobId, quotes.find((q) => q.name === 'Al Safa Trucking')!.id));
    await bookHaulierAs();
    const [b] = await msgs('truck_booking');
    expect(b).toMatchObject({ status: 'draft', partner_name: 'Al Safa Trucking', to_addrs: ['dispatch@alsafa.example'] });
    // The truck requests still waiting as drafts to the other hauliers are withdrawn: nothing can go out to them any more.
    expect((await msgs('truck_request')).filter((m) => m.status === 'draft')).toEqual([]);
    expect(b!.body).toMatch(/book this delivery at QAR 900 all-in[\s\S]*Contact on site: Khalid, \+97455512345/);
    expect(await tx((t) => listCharges(t, jobId)).then((c) => c.filter((x) => x.kind === 'transport'))).toEqual([]); // nothing committed by a draft
    await markSent(b!.id, day(10));
    expect((await tx((t) => getOrder(t, jobId)))!.status).toBe('booked');
    const c = (await tx((t) => listCharges(t, jobId))).filter((x) => x.kind === 'transport');
    expect(c.map((x) => [x.direction, x.amount, x.currency, x.counterparty])).toEqual([['payable', 900, 'QAR', 'Al Safa Trucking'], ['receivable', 1008, 'QAR', 'Argus']]);
    await expect(tx((t) => bookHaulier(t, people.transport!, jobId))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('appointment, truck left, delivered with proof, empty back: each recorded by the person who did it, in order; the empty return is watched', async () => {
    await expect(tx((t) => recordAppointment(t, people.transport!, jobId, { at: 'not a date' }))).rejects.toMatchObject({ code: 'invalid' });
    await tx((t) => recordAppointment(t, people.transport!, jobId, { at: '2026-11-14T06:00:00Z', ref: 'APT-1', gatePass: 'GP-77' }));
    expect(await stage()).toBe('port_appointment');
    expect(await tx((t) => transportTick(t, jobId, new Date('2026-11-13T20:00:00Z')))).toEqual(['reminded of the appointment']);
    expect(await tx((t) => transportTick(t, jobId, new Date('2026-11-13T21:00:00Z')))).toEqual([]);
    await tx((t) => recordTruckLeft(t, people.transport!, jobId));
    expect(await stage()).toBe('in_delivery');
    await expect(tx((t) => recordDelivered(t, people.transport!, jobId, { note: ' ' }))).rejects.toMatchObject({ code: 'invalid' });
    await tx((t) => recordDelivered(t, people.transport!, jobId, { note: 'Signed for by Khalid', emptyDepot: 'Hamad depot', emptyReturnBy: '2026-11-20' }));
    expect(await stage()).toBe('delivered');
    await expect(tx((t) => recordEmptyReturned(t, people.accounts!, jobId))).rejects.toMatchObject({ code: 'not_found' });
    expect(await tx((t) => transportTick(t, jobId, new Date('2026-11-17T08:00:00Z')))).toEqual([]);
    expect(await tx((t) => transportTick(t, jobId, new Date('2026-11-19T08:00:00Z')))).toEqual(['warned about the empty return']);
    expect(await tx((t) => transportTick(t, jobId, new Date('2026-11-22T08:00:00Z')))).toEqual(['warned about the empty return']);
    await tx((t) => recordEmptyReturned(t, people.transport!, jobId));
    expect(await stage()).toBe('empty_return');
    expect(await tx((t) => transportTick(t, jobId, new Date('2026-11-25T08:00:00Z')))).toEqual([]); // returned: nothing to watch
    await tx((t) => handOff(t, people.transport!, jobId, 'accounts'));
    expect(await stage()).toBe('charges');
  });

  it('no haulier on file for the place: it says so and nothing is drafted; a haulier asked twice is not asked twice', async () => {
    const j = (await tx((t) => createJob(t, people.sales!, { customer_name: 'B', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA', destination_port: 'Hamad' }))).id;
    await tx((t) => setStage(t, people.sales!, j, 'booked'));
    await tx((t) => handOff(t, people.sales!, j, 'documentation'));
    await tx((t) => setStage(t, people.operations!, j, 'documents'));
    await tx((t) => handOff(t, people.operations!, j, 'operations'));
    await tx((t) => setStage(t, people.operations!, j, 'delivery_order'));
    await tx((t) => handOff(t, people.operations!, j, 'customs'));
    await tx((t) => setStage(t, people.customs!, j, 'released'));
    await tx((t) => handOff(t, people.customs!, j, 'transport'));
    const r = await tx((t) => setDeliveryDetails(t, people.transport!, j, { address: 'Farm road', area: 'Al Shahaniya' }));
    expect(r.hauliers).toEqual(['Gulf Haulage']); // the haulier with no area restriction
    const again = await tx((t) => setDeliveryDetails(t, people.transport!, j, { address: 'Farm road 2', area: 'Al Shahaniya' }));
    expect(again.drafted).toBe(0);
    await tx((t) => t.query(`UPDATE freight_partner SET active = false WHERE name = 'Gulf Haulage'`));
    const j2 = (await tx(async (t) => (await t.query(`SELECT id FROM job WHERE id <> $1 AND current_department = 'transport'`, [jobId])).rows[0].id)) as string;
    expect(j2).toBe(j);
    await tx((t) => t.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'truck_request'`, [j]));
    await tx((t) => t.query(`UPDATE transport_order SET status = 'planning' WHERE job_id = $1`, [j]));
    expect((await tx((t) => setDeliveryDetails(t, people.transport!, j, { address: 'Farm road', area: 'Al Shahaniya' }))).drafted).toBe(0);
    const note = await tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'transport.no_hauliers'`, [j])).rows[0].summary);
    expect(note).toMatch(/No haulier on file collects from Hamad and delivers to Al Shahaniya/);
    await tx((t) => t.query(`UPDATE freight_partner SET active = true WHERE name = 'Gulf Haulage'`));
  });
});

async function bookHaulierAs() { await tx((t) => bookHaulier(t, people.transport!, jobId)); }
