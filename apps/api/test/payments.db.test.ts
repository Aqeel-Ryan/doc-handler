import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { draftInvoice } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Payments on a job: approval within a role's limit by someone else, the Owner's advance threshold, receipts, posting the same day, and the costs-complete gate before invoicing. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, M: Client, F: Client, C1: Client, ownerId: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
async function newJob() {
  const j = await C1.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'SA', commodity: 'Tiles' });
  await sql((t) => t.query(`UPDATE job SET destination_port = 'SADMM' WHERE id = $1`, [j.body.id]));
  return j.body.id as string;
}
const pay = (c: Client, jobId: string, o: Record<string, unknown> = {}) => c.post(`/jobs/${jobId}/payments`, { purpose: 'port', declaration_no: 'D-1', payment_ref: `SADAD-${run}`, payee: 'Port authority', amount: 500, currency: 'SAR', ...o });

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Payments'); api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner'); ownerId = o.id;
  O = await new Client(api.base).signIn(o.email);
  M = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
  F = await new Client(api.base).signIn((await newUser(db, T, 'finance')).email);
  C1 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs' })).email);
  expect((await O.req('PUT', '/customs/payment-settings', { limits: [{ role: 'manager', max_amount: 1000, currency: 'SAR' }], advance_threshold: 2000, advance_currency: 'SAR' })).status).toBe(200);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('a payment request', () => {
  it('names the job, the declaration or bill number, a payment reference, the payee and the amount', async () => {
    const j = await newJob();
    expect((await pay(C1, j, { declaration_no: null, bill_no: null })).status).toBe(400);
    expect((await pay(C1, j, { amount: 0 })).status).toBe(400);
    const r = await pay(C1, j);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const list = (await C1.get(`/jobs/${j}/payments`)).body.payments;
    expect(list[0]).toMatchObject({ purpose: 'port', payment_ref: `SADAD-${run}`, payee: 'Port authority', amount: 500, currency: 'SAR', status: 'requested' });
  });
});

describe('approval limits', () => {
  it('not by the requester; a Manager within the limit; above it or in another currency only an Owner; a role with no limit cannot', async () => {
    const j = await newJob();
    const small = (await pay(C1, j, { amount: 800 })).body.id, big = (await pay(C1, j, { amount: 1500 })).body.id, usd = (await pay(C1, j, { amount: 100, currency: 'USD' })).body.id;
    expect((await C1.post(`/jobs/${j}/payments/${small}/approve`, {})).status).toBe(403); // the requester
    expect((await M.post(`/jobs/${j}/payments/${small}/approve`, {})).status).toBe(200);
    const over = await M.post(`/jobs/${j}/payments/${big}/approve`, {});
    expect(over.status).toBe(403);
    expect(JSON.stringify(over.body)).toMatch(/above your limit of SAR 1000/);
    expect((await M.post(`/jobs/${j}/payments/${usd}/approve`, {})).status).toBe(403);
    expect((await F.post(`/jobs/${j}/payments/${big}/approve`, {})).status).toBe(403); // finance has no limit set
    expect((await O.post(`/jobs/${j}/payments/${big}/approve`, {})).status).toBe(200);
    expect((await O.post(`/jobs/${j}/payments/${usd}/approve`, {})).status).toBe(200);
  });

  it('only an Owner sets the limits', async () => {
    expect((await M.req('PUT', '/customs/payment-settings', { limits: [], advance_threshold: null, advance_currency: null })).status).toBe(403);
  });
});

describe('the Owner’s advance threshold', () => {
  it('a duty above it waits for the customer’s advance; a port charge does not', async () => {
    const j = await newJob();
    const duty = (await pay(C1, j, { purpose: 'duty', amount: 3000 })).body.id;
    const refused = await O.post(`/jobs/${j}/payments/${duty}/approve`, {});
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/only after their advance/);
    expect((await C1.post(`/jobs/${j}/advance`, { amount: 1000, currency: 'SAR', received_on: '2026-11-27' })).status).toBe(200);
    expect((await O.post(`/jobs/${j}/payments/${duty}/approve`, {})).status).toBe(409); // not enough yet
    await C1.post(`/jobs/${j}/advance`, { amount: 2000, currency: 'SAR', reference: 'TT-1', received_on: '2026-11-28' });
    expect((await O.post(`/jobs/${j}/payments/${duty}/approve`, {})).status).toBe(200);
    const port = (await pay(C1, j, { purpose: 'port', amount: 3000 })).body.id;
    expect((await O.post(`/jobs/${j}/payments/${port}/approve`, {})).status).toBe(200);
  });
});

describe('paying', () => {
  it('needs the receipt; the cost is posted to the job the same time, with the customer’s disbursement at cost', async () => {
    const j = await newJob();
    const id = (await pay(C1, j, { purpose: 'terminal', amount: 400 })).body.id;
    await O.post(`/jobs/${j}/payments/${id}/approve`, {});
    expect((await O.post(`/jobs/${j}/payments/${id}/paid`, { receipt_ref: '' })).status).toBe(400);
    expect((await O.post(`/jobs/${j}/payments/${id}/paid`, { receipt_ref: 'R-77' })).status).toBe(200);
    const p = (await C1.get(`/jobs/${j}/payments`)).body.payments[0];
    expect(p).toMatchObject({ status: 'paid', receipt_ref: 'R-77' });
    expect(p.posted_at).not.toBeNull();
    const charges = await sql(async (t) => (await t.query(`SELECT direction, amount, description FROM job_charge WHERE job_id = $1 ORDER BY direction`, [j])).rows);
    expect(charges.map((c) => [c.direction, Number(c.amount)])).toEqual([['payable', 400], ['receivable', 400]]);
    expect(charges[1].description).toMatch(/at cost/);
    expect((await O.post(`/jobs/${j}/payments/${id}/paid`, { receipt_ref: 'R-78' })).status).toBe(409); // once
  });

  it('a paid duty that is not yet on the declaration is "not posted" and is on the weekly report', async () => {
    const j = await newJob();
    const id = (await pay(C1, j, { purpose: 'duty', amount: 900 })).body.id;
    await O.post(`/jobs/${j}/payments/${id}/approve`, {});
    await O.post(`/jobs/${j}/payments/${id}/paid`, { receipt_ref: 'R-DUTY' });
    const rep = (await O.get('/customs/payments/unposted')).body;
    expect(rep.map((r: { id: string }) => r.id)).toContain(id);
    expect((await C1.get('/customs/payments/unposted')).status).toBe(403);
  });

  it('a request can be cancelled until it is paid', async () => {
    const j = await newJob();
    const id = (await pay(C1, j)).body.id;
    expect((await C1.post(`/jobs/${j}/payments/${id}/cancel`, {})).status).toBe(200);
    expect((await O.post(`/jobs/${j}/payments/${id}/approve`, {})).status).toBe(409);
  });
});

describe('the costs-complete gate', () => {
  it('with expected payments set, a job is not invoiced until each has an amount and a receipt; with none expected nothing changes', async () => {
    const j = await newJob();
    const actor = { label: `user:${ownerId}`, userId: ownerId, role: 'owner', functions: [] } as never;
    // nothing expected: the gate is not what stops this (the job is simply not in Accounts yet)
    await expect(sql((t) => draftInvoice(t, actor, j))).rejects.not.toMatchObject({ message: expect.stringMatching(/waits for the receipts/) });
    expect((await O.req('PUT', '/customs/expected-disbursements', { items: [{ country: 'SA', regime: 'import', purpose: 'port' }, { country: 'SA', regime: 'import', purpose: 'terminal' }] })).status).toBe(200);
    await expect(sql((t) => draftInvoice(t, actor, j))).rejects.toMatchObject({ message: expect.stringMatching(/waits for the receipts of: port, terminal/) });
    expect((await C1.get(`/jobs/${j}/payments`)).body.missing_receipts).toEqual(['port', 'terminal']);
    const id = (await pay(C1, j, { purpose: 'port' })).body.id;
    await O.post(`/jobs/${j}/payments/${id}/approve`, {});
    await O.post(`/jobs/${j}/payments/${id}/paid`, { receipt_ref: 'R-1' });
    await expect(sql((t) => draftInvoice(t, actor, j))).rejects.toMatchObject({ message: expect.stringMatching(/waits for the receipts of: terminal/) });
    const id2 = (await pay(C1, j, { purpose: 'terminal' })).body.id;
    await O.post(`/jobs/${j}/payments/${id2}/approve`, {});
    await O.post(`/jobs/${j}/payments/${id2}/paid`, { receipt_ref: 'R-2' });
    await expect(sql((t) => draftInvoice(t, actor, j))).rejects.not.toMatchObject({ message: expect.stringMatching(/waits for the receipts/) });
    await O.req('PUT', '/customs/expected-disbursements', { items: [] });
  });
});
