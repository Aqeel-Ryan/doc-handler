import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { handleInboundMail, hashId } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Transport through the real routes: the haulier directory, the delivery order, and who may touch them. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let O: Client, S: Client, P: Client, C: Client, R: Client, A: Client;
let jobId: string;

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'TransportApi');
  api = await startApi(testDeps(db));
  const mk = async (role: 'owner' | 'staff', department?: 'sales' | 'operations' | 'customs' | 'transport' | 'accounts') => new Client(api.base).signIn((await newUser(db, T, role, { department, email: `${department ?? role}.${run}@example.test` })).email);
  O = await mk('owner'); S = await mk('staff', 'sales'); P = await mk('staff', 'operations'); C = await mk('staff', 'customs'); R = await mk('staff', 'transport'); A = await mk('staff', 'accounts');
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', container_count: 1, container_type: '40HC', origin_country: 'KR', destination_country: 'QA', destination_port: 'Hamad' })).body.id;
  await S.post(`/jobs/${jobId}/stage`, { stage: 'booked', acknowledge: true });
  await S.post(`/jobs/${jobId}/handoff`, { to: 'documentation' });
  await P.post(`/jobs/${jobId}/stage`, { stage: 'documents', acknowledge: true }); await P.post(`/jobs/${jobId}/handoff`, { to: 'operations' }); await P.post(`/jobs/${jobId}/stage`, { stage: 'delivery_order', acknowledge: true });
  await P.post(`/jobs/${jobId}/handoff`, { to: 'customs' });
  await C.post(`/jobs/${jobId}/stage`, { stage: 'released', acknowledge: true });
  await C.post(`/jobs/${jobId}/handoff`, { to: 'transport' });
});
afterAll(async () => { await api.close(); await db.end(); });

const CSV = `haulier,email,port,area\nAl Safa,dispatch@alsafa${run}.example,Hamad,Doha\nBad,nope,Hamad,Doha\n`;

describe('the haulier directory is Transport’s', () => {
  it('Sales and Accounts are refused; Transport and the Owner may; Sales’ partner list never shows hauliers', async () => {
    for (const c of [S, A, P]) { expect((await c.get('/hauliers')).status).toBe(403); expect((await c.post('/hauliers/import', { csv: CSV })).status).toBe(403); }
    const r = await R.post('/hauliers/import', { csv: CSV });
    expect(r.body.imported).toMatchObject({ hauliers_added: 1, areas_added: 1, rows_skipped: 1 });
    expect(r.body.problems[0]).toMatchObject({ line: 3 });
    expect((await O.get('/hauliers')).body.map((h: { name: string }) => h.name)).toEqual(['Al Safa']);
    expect((await R.get('/hauliers/template.csv')).status).toBe(200);
    expect((await S.get('/partners')).body.map((p: { name: string }) => p.name)).not.toContain('Al Safa');
  });
});

describe('the delivery order', () => {
  it('only Transport (and the Owner) see it; the others get nothing', async () => {
    expect((await R.get(`/jobs/${jobId}/transport`)).body).toMatchObject({ can_work: true, stage: 'planning' });
    for (const c of [S, A, P, C]) expect((await c.get(`/jobs/${jobId}/transport`)).status).toBe(404);
    expect((await O.get(`/jobs/${jobId}/transport`)).status).toBe(200);
  });

  it('bad input is refused; the details ask the matching haulier for a price (a draft); steps are in order', async () => {
    expect((await R.post(`/jobs/${jobId}/transport/details`, { address: '', area: '' })).status).toBe(400);
    expect((await P.post(`/jobs/${jobId}/transport/details`, { address: 'x', area: 'Doha' })).status).toBe(404);
    const r = await R.post(`/jobs/${jobId}/transport/details`, { address: 'Plot 5, Industrial Area', area: 'Doha', contact_name: 'Khalid', delivery_date: '2026-12-01' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.order).toMatchObject({ status: 'haulier_requested', delivery_address: 'Plot 5, Industrial Area' });
    expect(r.body.messages.filter((m: { kind: string; status: string }) => m.kind === 'truck_request' && m.status === 'draft')).toHaveLength(1);
    expect((await R.post(`/jobs/${jobId}/transport/book`)).status).toBe(400); // no price chosen yet
    expect((await R.post(`/jobs/${jobId}/transport/left`)).status).toBe(409); // not booked
    expect((await R.post(`/jobs/${jobId}/transport/appointment`, { at: '2026-12-01T06:00:00Z' })).status).toBe(409);
    expect((await R.post(`/jobs/${jobId}/transport/empty-returned`)).status).toBe(409);
  });

  it('RECEIVED HAULAGE PRICES: a haulier’s reply is kept for Transport (not Sales): read it, enter the price by hand, answer from the job', async () => {
    const tr = (await R.get(`/jobs/${jobId}/transport`)).body.messages.find((m: { kind: string }) => m.kind === 'truck_request') as { id: string };
    const rfc = `<truck-${run}@marsa.test>`;
    await withTenant(db, T, (tx) => tx.query(`UPDATE job_message SET status = 'sent', sent_at = now(), rfc_message_id = $2, rfc_message_id_hash = $3 WHERE id = $1`, [tr.id, rfc, hashId(rfc)]));
    const user = await withTenant(db, T, async (tx) => (await tx.query(`SELECT id, email FROM app_user WHERE department = 'transport' LIMIT 1`)).rows[0]);
    const out = await handleInboundMail(db, T, { messageId: `<haul-${run}@alsafa.example>`, from: `dispatch@alsafa${run}.example`, to: [user.email], subject: 'Re: Truck request', body: 'We can do it. Call me for the price.', date: new Date(), inReplyTo: [rfc], references: [rfc] },
      { reader: null, now: new Date(), mailbox: { address: user.email, userId: user.id } });
    expect(out).toMatchObject({ kind: 'partner_reply', result: 'unreadable' });
    const url = `/jobs/${jobId}/received-quotes?purpose=haulage`;
    const list = (await R.get(url)).body as Array<{ id: string; partner_name: string; outcome: string; body: string }>;
    expect(list).toEqual([expect.objectContaining({ partner_name: 'Al Safa', outcome: 'unread', body: 'We can do it. Call me for the price.' })]);
    expect((await S.get(url)).status).toBe(404); // haulage prices are Transport's
    expect((await S.get(`/jobs/${jobId}/received-quotes`)).body).toEqual([]); // and never listed among the freight quotes
    expect((await S.post(`/jobs/${jobId}/replies/${list[0]!.id}/quote`, { currency: 'QAR', unit_amount: 900, unit: 'lump_sum' })).status).toBe(404);
    const fu = (await R.post(`/jobs/${jobId}/replies/${list[0]!.id}/followup`, { text: 'Can you send the price in writing?' })).body as { messageId: string };
    expect((await R.get(`/jobs/${jobId}/transport`)).body.messages.find((m: { id: string }) => m.id === fu.messageId)).toMatchObject({ kind: 'quote_followup', status: 'draft' });
    expect((await R.post(`/jobs/${jobId}/replies/${list[0]!.id}/quote`, { currency: 'QAR', unit_amount: 900, unit: 'lump_sum' })).status).toBe(200);
    const v = (await R.get(`/jobs/${jobId}/transport`)).body;
    expect(v.quotes).toEqual([expect.objectContaining({ partner_name: 'Al Safa', unit_amount: 900, currency: 'QAR' })]);
    expect(((await R.get(url)).body as Array<{ outcome: string; quote: { unit_amount: number } }>)[0]).toMatchObject({ outcome: 'quote', quote: { unit_amount: 900 } });
  });
});
