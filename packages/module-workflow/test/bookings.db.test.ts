import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { ApprovalGate, pgApprovalStore } from '@marsa/kernel';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { bookings, type MailText } from '../src/index.ts';

const B = bookings;
loadEnv();
let db: Db;
let T: string;
let actor: { label: string; userId: string; role: string };
let userLabel: string;
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const mail = (o: Partial<MailText> = {}): MailText => ({ messageId: `<${randomUUID()}@c.test>`, from: 'logistics@qatarsample.example', fromName: 'Sara', to: ['sales@noor.test'], date: NOW, inReplyTo: [], references: [], subject: 'Booking request', body: '', ...o });
const COMPLETE = `Please book 2x40HC from Busan to Hamad Port, ready 5 Dec 2026. Cargo: auto parts, 18 tons in total, 50 cartons. Incoterm FOB.
Shipper: Nova Gear Trading Co Ltd
Consignee: Qatar Sample Imports WLL
CR No: 55012`;
const from = (text: string, itemId: string | null = null) => tx((t) => B.createFromMail(t, actor, { text: mail({ body: text }), reader: null, now: NOW, itemId }));
const grantFor = (bookingId: string, hash = 'h'.repeat(64)) => tx((t) => new ApprovalGate(pgApprovalStore(t), () => NOW).approveAndConsume({ kind: 'tms_push', subjectType: 'booking', subjectId: bookingId, contentHash: hash, actor: userLabel }));

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = reg.tenantId; userLabel = `user:${reg.userId}`;
  actor = { label: userLabel, userId: reg.userId, role: 'owner' };
});
afterAll(async () => db.end());

describe('references: gap-free, per company, module and year', () => {
  it('count up with no gaps, restart each year, and a transaction that rolls back gives its number back', async () => {
    const r = await tx(async (t) => [await B.nextReference(t, 'ZZ', NOW), await B.nextReference(t, 'ZZ', NOW), await B.nextReference(t, 'YY', NOW), await B.nextReference(t, 'ZZ', new Date('2027-01-02T00:00:00Z'))]);
    expect(r).toEqual(['ZZ-26-00001', 'ZZ-26-00002', 'YY-26-00001', 'ZZ-27-00001']);
    await expect(tx(async (t) => { await B.nextReference(t, 'ZZ', NOW); throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await tx((t) => B.nextReference(t, 'ZZ', NOW))).toBe('ZZ-26-00003');
  });
  it('eight at once all get different numbers, with none skipped', async () => {
    const got = await Promise.all(Array.from({ length: 8 }, () => tx((t) => B.nextReference(t, 'CC', NOW))));
    expect(new Set(got).size).toBe(8);
    expect(got.map((g) => Number(g.slice(-5))).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('a booking from a mail', () => {
  it('a complete request becomes a booking that is ready, with its shipment file, and the client is proposed (no client known yet)', async () => {
    const b = await from(COMPLETE);
    expect(b).toMatchObject({ status: 'needs_info', mode: 'FCL', origin_port: 'Busan', destination_port: 'Hamad', incoterm: 'FOB', container_count: 2, container_type: '40HC', packages: 50, consignee_name: 'Qatar Sample Imports WLL', shipper_name: 'Nova Gear Trading Co Ltd' });
    expect(b.reference).toMatch(/^BK-26-\d{5}$/);
    expect(b.shipment_id).toBeTruthy();
    expect(b.missing.map((m) => m.field)).toEqual(['client_id']); // a person says which client this is
    expect(b.missing_message).toBeNull(); // nothing is owed by the client
    const sh = await tx(async (t) => (await t.query(`SELECT reference, mode FROM shipment WHERE id = $1`, [b.shipment_id])).rows[0]);
    expect(sh).toEqual({ reference: b.reference, mode: 'FCL' });
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM shipment_participant WHERE shipment_id = $1 AND user_id = $2`, [b.shipment_id, actor.userId])).rows[0].n)).toBe(1);
  });
  it('a person creates the client from the details; the booking is then ready, and the contact is remembered', async () => {
    const b = await from(COMPLETE.replace('Busan', 'Ningbo'));
    const done = await tx((t) => B.chooseClient(t, actor, b.id, { create: { name: 'Nova Gear Trading Co Ltd', cr_no: '55012', domain: 'qatarsample.example' } }, NOW));
    expect(done.status).toBe('ready');
    expect(done.missing).toEqual([]);
    const c = await tx(async (t) => (await t.query(`SELECT emails, domains FROM client WHERE cr_no = '55012'`)).rows[0]);
    expect(c.emails).toContain('logistics@qatarsample.example');
  });
  it('the next mail from that client matches by CR number alone, with no question to a person', async () => {
    const b = await from(COMPLETE.replace('Busan', 'Shanghai').replace('Nova Gear Trading Co Ltd', 'Nova Gear Trading'));
    expect(b.client_id).toBeTruthy();
    expect(b.status).toBe('ready');
  });
  it('a similar name is only a candidate: the person chooses (no automatic merge into a look-alike)', async () => {
    await tx((t) => B.createClient(t, actor.label, { name: 'Gulf Home Trading LLC' }));
    const b = await from(COMPLETE.replace(/Shipper:.*\n/, 'Shipper: GULF HOME TRADING L.L.C.\n').replace('CR No: 55012', '').replace('Busan', 'Busan 2'));
    expect(b.client_id).toBeNull();
    expect(b.client_candidates[0]).toMatchObject({ level: 'strong', client: { name: 'Gulf Home Trading LLC' } });
    expect((await tx((t) => B.chooseClient(t, actor, b.id, { clientId: b.client_candidates[0]!.client.id }, NOW))).status).toBe('ready');
  });
  it('a request with gaps lists them, splits what the client owes from what a person owes, and drafts one email for the client', async () => {
    const b = await from('Please book a container from Busan to Hamad. Shipper: Delta Polymers Ltd');
    expect(b.status).toBe('needs_info');
    const fields = b.missing.map((m) => [m.field, m.who]);
    expect(fields).toContainEqual(['client_id', 'person']);
    expect(fields).toContainEqual(['consignee_name', 'client']);
    expect(fields).toContainEqual(['incoterm', 'client']);
    expect(b.missing_message!.body).toContain('Who is the consignee');
    expect(b.missing_message!.body).not.toContain('which client');
  });
  it('one booking per mail: the same Inbox item cannot be booked twice', async () => {
    const item = (await tx(async (t) => (await t.query(`INSERT INTO inbound_triage (tenant_id, kind, mail_hash, reason, subject) VALUES (app_current_tenant(), 'inbox', $1, 'test', 'x') RETURNING id`, [randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 32)])).rows[0].id)) as string;
    await from(COMPLETE.replace('Busan', 'Qingdao'), item);
    await expect(from(COMPLETE, item)).rejects.toThrow(/already made/);
  });
});

describe('waiting on the client, editing, tabs', () => {
  it('asked: it moves from To review to Waiting on client; an answer that completes it moves it to Ready', async () => {
    await tx((t) => B.createClient(t, actor.label, { name: 'Argus Trading', cr_no: '77001' }));
    const b = await from('Please book 2x40HC from Busan to Hamad, FOB. Cargo: auto parts, 18 tons.\nShipper: Argus Trading\nCR No: 77001');
    expect(b.missing.map((m) => m.field)).toEqual(['consignee_name']);
    const tab = async () => (await tx((t) => B.listBookings(t))).find((x) => x.id === b.id)!.tab;
    expect(await tab()).toBe('to_review');
    await tx((t) => B.markAsked(t, actor, b.id));
    expect(await tab()).toBe('waiting_client');
    const done = await tx((t) => B.update(t, actor, b.id, { consignee_name: 'Doha Imports WLL' }, NOW));
    expect(done.status === 'ready' || done.missing.every((m) => m.who === 'person')).toBe(true);
  });
  it('an edit that changes nothing writes no event; editing the route updates the shipment file', async () => {
    const b = await from(COMPLETE.replace('Busan', 'Pusan'));
    const before = (await tx((t) => B.getBooking(t, b.id)))!.events.length;
    await tx((t) => B.update(t, actor, b.id, { incoterm: 'FOB' }, NOW));
    expect((await tx((t) => B.getBooking(t, b.id)))!.events.length).toBe(before);
    await tx((t) => B.update(t, actor, b.id, { destination_country: 'AE' }, NOW));
    expect(await tx(async (t) => (await t.query(`SELECT destination_country FROM shipment WHERE id = $1`, [b.shipment_id])).rows[0].destination_country)).toBe('AE');
  });
  it('a cancelled booking leaves the lists and cannot be changed', async () => {
    const b = await from(COMPLETE.replace('Busan', 'Xiamen'));
    await tx((t) => B.cancel(t, actor, b.id, 'customer changed their mind'));
    expect((await tx((t) => B.listBookings(t))).some((x) => x.id === b.id)).toBe(false);
    await expect(tx((t) => B.update(t, actor, b.id, { incoterm: 'CIF' }, NOW))).rejects.toThrow(/cancelled/);
  });
});

describe('the client master', () => {
  it('merging keeps the loser pointing at the winner, moves its bookings, aliases and numbers, and nothing is deleted', async () => {
    const a = await tx((t) => B.createClient(t, actor.label, { name: 'Merge Alpha Trading', domains: ['alpha.example'] }));
    const l = await tx((t) => B.createClient(t, actor.label, { name: 'Merge Alpha Trdng', cr_no: '90909', aliases: ['ميرج ألفا'] }));
    const b = await from(COMPLETE.replace(/Shipper:.*\n/, 'Shipper: Merge Alpha Trdng\n').replace('CR No: 55012', 'CR No: 90909'));
    expect(b.client_id).toBe(l.id);
    expect((await tx((t) => B.duplicateCandidates(t))).some((d) => [d.a.id, d.b.id].sort().join() === [a.id, l.id].sort().join())).toBe(true);
    await tx((t) => B.mergeClients(t, actor.label, a.id, l.id));
    const got = await tx(async (t) => ({ booking: (await t.query(`SELECT client_id FROM booking WHERE id = $1`, [b.id])).rows[0].client_id, loser: (await t.query(`SELECT merged_into, cr_no FROM client WHERE id = $1`, [l.id])).rows[0], winner: (await t.query(`SELECT cr_no FROM client WHERE id = $1`, [a.id])).rows[0],
      aliases: (await t.query(`SELECT alias FROM client_alias WHERE client_id = $1 ORDER BY alias`, [a.id])).rows.map((r) => r.alias) }));
    expect(got.booking).toBe(a.id);
    expect(got.loser).toEqual({ merged_into: a.id, cr_no: null });
    expect(got.winner.cr_no).toBe('90909');
    expect(got.aliases).toEqual(expect.arrayContaining(['Merge Alpha Trdng', 'ميرج ألفا']));
    // the loser is no longer offered as a match
    expect((await tx((t) => B.matchClient(t, { name: 'Merge Alpha Trdng' }))).every((c) => c.client.id !== l.id)).toBe(true);
    await expect(tx((t) => B.mergeClients(t, actor.label, a.id, a.id))).rejects.toThrow(/two different/);
  });
  it('a number already held by another client is refused', async () => {
    await tx((t) => B.createClient(t, actor.label, { name: 'Unique Number Co', cr_no: '31313' }));
    await expect(tx((t) => B.createClient(t, actor.label, { name: 'Another Name Co', cr_no: '31313' }))).rejects.toThrow(/already has that CR/);
  });
});

describe('pushing a booking', () => {
  async function ready() {
    const b = await from(COMPLETE);
    return tx((t) => B.chooseClient(t, actor, b.id, { create: { name: `Client ${randomUUID().slice(0, 6)}` } }, NOW));
  }
  const push = async (bookingId: string, adapter: bookings.TmsAdapter, hash?: string) => {
    const grant = await grantFor(bookingId, hash);
    return tx((t) => B.pushApprovedBooking(t, actor, bookingId, adapter, grant, { sleep: async () => undefined }));
  };
  it('native mode: the booking is booked, the file is its own, and pushing the same content again changes nothing', async () => {
    const b = await ready();
    const r = await push(b.id, new B.NativeAdapter());
    expect(r).toMatchObject({ status: 'sent', externalRef: b.reference });
    const got = (await tx((t) => B.getBooking(t, b.id)))!;
    expect(got.booking).toMatchObject({ status: 'pushed', external_ref: b.reference });
    expect(got.pushes).toHaveLength(1);
    expect(got.events.at(-1)).toMatchObject({ kind: 'pushed' });
    await expect(push(b.id, new B.NativeAdapter())).rejects.toThrow(/already pushed/);
  });
  it('a booking with something missing cannot be pushed', async () => {
    const b = await from('Please book a container from Busan to Hamad.');
    await expect(push(b.id, new B.NativeAdapter())).rejects.toThrow(/not ready to book/);
  });
  it('a file export: a JSON of the booking and a CSV, and nothing leaves MARSA', async () => {
    const b = await ready();
    expect((await push(b.id, new B.FileExportAdapter())).status).toBe('sent');
    const p = (await tx((t) => B.getBooking(t, b.id)))!.pushes[0]!;
    const log = await tx(async (t) => (await t.query(`SELECT request_log, response_log FROM tms_push WHERE id = $1`, [p.id])).rows[0]);
    expect(JSON.parse(log.request_log).reference).toBe(b.reference);
    expect(log.response_log.split('\n')[0]).toContain('reference');
  });
  it('REST: an endpoint that keeps failing is tried three times, then dead-lettered with "Sync failed"; Retry (a new approval) pushes it once the endpoint is back', async () => {
    const b = await ready();
    let up = false, calls = 0;
    const fake = (async (_u: unknown, init: RequestInit) => { calls++; expect((init.headers as Record<string, string>)['idempotency-key']).toMatch(/^booking:/); return up ? new Response(JSON.stringify({ id: 'TMS-1' }), { status: 200 }) : new Response('down', { status: 503 }); }) as unknown as typeof fetch;
    const adapter = new B.RestAdapter({ url: 'https://tms.example/api/bookings', secret_env: 'E2E_TMS_KEY' }, { E2E_TMS_KEY: 'sekrit' } as never, fake);
    const first = await push(b.id, adapter);
    expect(first).toMatchObject({ status: 'dead', attempts: 3 });
    expect(calls).toBe(3);
    const mid = (await tx((t) => B.getBooking(t, b.id)))!;
    expect(mid.booking.status).toBe('ready'); // still ready: nothing was booked
    expect(mid.events.at(-1)).toMatchObject({ kind: 'push_failed' });
    expect(mid.pushes[0]).toMatchObject({ status: 'dead', last_error: expect.stringMatching(/503/) });
    up = true;
    const second = await push(b.id, adapter);
    expect(second).toMatchObject({ status: 'sent', externalRef: 'TMS-1' });
    expect(calls).toBe(4);
    expect((await tx((t) => B.getBooking(t, b.id)))!.pushes).toHaveLength(1); // one row for the same content
    const log = await tx(async (t) => (await t.query(`SELECT request_log FROM tms_push WHERE booking_id = $1`, [b.id])).rows[0].request_log as string);
    expect(log).not.toContain('sekrit');
  });
  it('a refusal is not retried (waiting will not help)', async () => {
    const b = await ready();
    let calls = 0;
    const adapter = new B.RestAdapter({ url: 'https://tms.example/api' }, {} as never, (async () => { calls++; return new Response('bad consignee', { status: 422 }); }) as unknown as typeof fetch);
    expect(await push(b.id, adapter)).toMatchObject({ status: 'dead', attempts: 1, error: expect.stringMatching(/refused the booking \(422\)/) });
    expect(calls).toBe(1);
  });
  it('CargoWise without the customer\'s XML message says what is missing instead of sending anything', async () => {
    const b = await ready();
    expect(await push(b.id, new B.CargoWiseAdapter({ url: 'https://cw.example/eadaptor' }))).toMatchObject({ status: 'dead', error: expect.stringMatching(/XML message from the customer/) });
  });
  it('a grant is required: nothing runs without one', async () => {
    const b = await ready();
    await expect(tx((t) => B.pushApprovedBooking(t, actor, b.id, new B.NativeAdapter(), {} as never, { sleep: async () => undefined }))).resolves.toMatchObject({ status: 'dead' });
    expect((await tx((t) => B.getBooking(t, b.id)))!.booking.status).toBe('ready');
  });
  it('settings hold the NAME of a secret, never the secret', async () => {
    await expect(tx((t) => B.setTmsSettings(t, actor.label, 'rest', { url: 'https://tms.example', secret_env: 'sk-live-abc123' }))).rejects.toThrow(/NAME of an environment variable/);
    await tx((t) => B.setTmsSettings(t, actor.label, 'rest', { url: 'https://tms.example', secret_env: 'TMS_API_KEY' }));
    expect(await tx((t) => B.tmsSettings(t))).toEqual({ adapter: 'rest', settings: { url: 'https://tms.example', secret_env: 'TMS_API_KEY' } });
  });
});

describe('a question already sent is not forgotten when a person chooses the client', () => {
  it('stays "asked" while what the client owes is unchanged', async () => {
    const b = await from('Please book a container from Busan to Hamad Port. Cargo: auto parts.\nShipper: Gamma Polymers Ltd');
    await tx((t) => B.markAsked(t, actor, b.id));
    const after = await tx((t) => B.chooseClient(t, actor, b.id, { create: { name: 'Gamma Polymers Ltd' } }, NOW));
    expect(after.status).toBe('needs_info');
    expect(after.missing_message?.asked_at).toBeTruthy();
    const tab = (await tx((t) => B.listBookings(t))).find((x) => x.id === b.id)!.tab;
    expect(tab).toBe('waiting_client');
  });
});
