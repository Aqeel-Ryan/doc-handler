import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Accounts through the real routes: only Accounts (and the Owner) see costs, profit and the invoice; the flow from charges to a closed job. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let O: Client, S: Client, P: Client, R: Client, A: Client, C: Client;
let jobId: string;
const charge = (kind: string, direction: string, amount: number, currency: string, who: string, ref: string) => withTenant(db, T, (tx) => tx.query(
  `INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, source_ref, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, 'sales', $8, 'test')`,
  [jobId, kind, direction, `${kind} ${direction}`, who, amount, currency, ref]));

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'AccountsApi');
  api = await startApi(testDeps(db));
  const mk = async (role: 'owner' | 'staff', department?: 'sales' | 'operations' | 'customs' | 'transport' | 'accounts') => new Client(api.base).signIn((await newUser(db, T, role, { department, email: `${department ?? role}.${run}@example.test` })).email);
  O = await mk('owner'); S = await mk('staff', 'sales'); P = await mk('staff', 'operations'); C = await mk('staff', 'customs'); R = await mk('staff', 'transport'); A = await mk('staff', 'accounts');
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' })).body.id;
  await charge('freight', 'receivable', 1000, 'USD', 'Argus', 'q'); await charge('freight', 'payable', 700, 'USD', 'Pacific Cargo', 'p');
  await S.post(`/jobs/${jobId}/stage`, { stage: 'booked', acknowledge: true }); await S.post(`/jobs/${jobId}/handoff`, { to: 'documentation' });
  await P.post(`/jobs/${jobId}/stage`, { stage: 'documents', acknowledge: true }); await P.post(`/jobs/${jobId}/handoff`, { to: 'operations' }); await P.post(`/jobs/${jobId}/stage`, { stage: 'delivery_order', acknowledge: true }); await P.post(`/jobs/${jobId}/handoff`, { to: 'customs' });
  await C.post(`/jobs/${jobId}/stage`, { stage: 'released', acknowledge: true }); await C.post(`/jobs/${jobId}/handoff`, { to: 'transport' });
  await R.post(`/jobs/${jobId}/stage`, { stage: 'empty_return', acknowledge: true }); await R.post(`/jobs/${jobId}/handoff`, { to: 'accounts' });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('who sees the money', () => {
  it('Accounts and the Owner do; Sales, Operations, Customs and Transport get nothing (not even a hint that costs exist)', async () => {
    const v = (await A.get(`/jobs/${jobId}/accounts`)).body;
    expect(v).toMatchObject({ can_work: true, ledger: { profit: 300, receivable: 1000, payable: 700 } });
    expect((await O.get(`/jobs/${jobId}/accounts`)).status).toBe(200);
    for (const c of [S, P, C, R]) expect((await c.get(`/jobs/${jobId}/accounts`)).status).toBe(404);
    for (const c of [S, P, C, R]) { expect((await c.get('/accounts/receivables')).status).toBe(403); expect((await c.post(`/jobs/${jobId}/accounts/payment`, { amount: 1 })).status).toBeGreaterThanOrEqual(400); }
  });
});

describe('what Sales told Accounts', () => {
  it('the margin Sales confirmed (who, when, their note) is shown to Accounts and the Owner only; before that, Accounts is told none was confirmed', async () => {
    expect((await A.get(`/jobs/${jobId}/accounts`)).body.sales_margin).toBeNull();
    const user = (await withTenant(db, T, (tx) => tx.query(`SELECT id, display_name FROM app_user WHERE department = 'sales' LIMIT 1`))).rows[0];
    await withTenant(db, T, (tx) => tx.query(`UPDATE job SET margin_pct = 18, margin_quote_id = gen_random_uuid(), margin_set_by = $2, margin_set_at = now(), margin_note = 'New customer, test the market' WHERE id = $1`, [jobId, `user:${user.id}`]));
    const v = (await A.get(`/jobs/${jobId}/accounts`)).body;
    expect(v.sales_margin).toMatchObject({ pct: 18, custom: true, set_by: user.display_name, note: 'New customer, test the market' });
    expect((await O.get(`/jobs/${jobId}/accounts`)).body.sales_margin.pct).toBe(18);
    for (const c of [P, C, R]) expect((await c.get(`/jobs/${jobId}/accounts`)).status).toBe(404);
  });
});

describe('from charges to a closed job', () => {
  it('invoice: drafted by hand when asked (the timer does it on its own); the number is allocated; nothing is sent', async () => {
    expect((await A.post(`/jobs/${jobId}/accounts/payment`, { amount: 5 })).status).toBe(409); // nothing issued yet
    const r = await A.post(`/jobs/${jobId}/accounts/invoice`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.invoice).toMatchObject({ status: 'draft', total: 1000, invoice_no: expect.stringMatching(/^INV-\d{4}-0001$/) });
    expect(r.body.messages[0]).toMatchObject({ kind: 'invoice', status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(r.body.messages[0].body).not.toMatch(/Pacific|700/);
  });

  it('extra charges are validated; a rebuild picks them up', async () => {
    expect((await A.post(`/jobs/${jobId}/accounts/charges`, { kind: 'handling', direction: 'receivable', description: 'Doc fee', amount: -5, currency: 'USD' })).status).toBe(400);
    expect((await A.post(`/jobs/${jobId}/accounts/charges`, { kind: 'handling', direction: 'receivable', description: 'Doc fee', amount: 50, currency: 'USD' })).status).toBe(200);
    expect((await A.post(`/jobs/${jobId}/accounts/invoice`)).body.invoice.total).toBe(1050);
  });

  it('the invoice is issued by sending (done in the workflow tests with a fake mailbox); here the issued state is set and payments are recorded to the end', async () => {
    await withTenant(db, T, async (tx) => { await tx.query(`UPDATE customer_invoice SET status = 'issued', issued_at = now(), due_date = now()::date + 30 WHERE job_id = $1`, [jobId]); await tx.query(`UPDATE job SET stage = 'payment_pending' WHERE id = $1`, [jobId]); });
    const part = await A.post(`/jobs/${jobId}/accounts/payment`, { amount: 500, reference: 'TT-1' });
    expect(part.body.invoice).toMatchObject({ status: 'issued', paid_amount: 500 });
    const full = await A.post(`/jobs/${jobId}/accounts/payment`, { amount: 550, reference: 'TT-2' });
    expect(full.body.invoice.status).toBe('paid');
    expect((await A.get('/accounts/receivables')).body).toEqual([]);
    expect(full.body.stage).toBe('payment_pending'); // the supplier is still to be paid
  });

  it('the supplier is recorded and paid; the last one closes the job', async () => {
    const cost = (await A.get(`/jobs/${jobId}/accounts`)).body.ledger.charges.find((c: { direction: string }) => c.direction === 'payable');
    expect((await A.post(`/jobs/${jobId}/accounts/supplier-invoice/${cost.id}`, { ref: '' })).status).toBe(400);
    expect((await A.post(`/jobs/${jobId}/accounts/supplier-invoice/${cost.id}`, { ref: 'PC-1' })).status).toBe(200);
    const done = await A.post(`/jobs/${jobId}/accounts/pay-supplier/${cost.id}`, { ref: 'WIRE-1' });
    expect(done.body.stage).toBe('paid');
    expect((await A.post(`/jobs/${jobId}/accounts/pay-supplier/${cost.id}`, {})).status).toBe(409);
    const job = (await O.get(`/jobs/${jobId}`)).body;
    expect(job.status).toBe('done');
  });

  it('credit terms are Accounts’ to set', async () => {
    expect((await S.post('/accounts/settings', { credit_days: 10 })).status).toBe(403);
    expect((await A.post('/accounts/settings', { credit_days: 45, payment_instructions: 'Bank: QNB' })).body).toMatchObject({ credit_days: 45 });
    expect((await A.post('/accounts/settings', { credit_days: 999 })).status).toBe(400);
    expect((await A.get('/accounts/settings')).body).toMatchObject({ credit_days: 45, payment_instructions: 'Bank: QNB' });
  });
});
