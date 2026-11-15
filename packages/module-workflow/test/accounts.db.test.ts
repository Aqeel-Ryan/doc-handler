import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  accountsTick, addCharge, addManualCharge, afterSent, createJob, draftInvoice, handOff, jobMessages, ledger, liveInvoice, paySupplier, receivables, recordPayment, recordSupplierInvoice,
  setStage, type Actor,
} from '../src/index.ts';

loadEnv();
let db: Db;
let T: string;
let jobId: string;
const people: Record<string, Actor> = {};
const NOW = new Date('2026-11-12T08:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const stage = () => tx(async (t) => (await t.query(`SELECT stage, status FROM job WHERE id = $1`, [jobId])).rows[0] as { stage: string; status: string });
const msgs = async (kind: string) => (await tx((t) => jobMessages(t, jobId))).filter((m) => m.kind === kind);
async function markSent(id: string, at: Date) {
  await tx(async (t) => {
    const m = (await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2 WHERE id = $1 RETURNING id, job_id, kind, partner_id`, [id, at])).rows[0];
    await afterSent(t, people.accounts!, m, at);
  });
}
const charge = (kind: 'freight' | 'duty' | 'transport', direction: 'receivable' | 'payable', amount: number, currency: string, who: string, ref: string) =>
  tx((t) => addCharge(t, jobId, { kind, direction, description: `${kind} ${direction}`, counterparty: who, amount, currency, dept: kind === 'freight' ? 'sales' : kind === 'duty' ? 'customs' : 'transport', sourceRef: ref, by: 'test' }));

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  for (const d of ['sales', 'operations', 'customs', 'transport', 'accounts'] as Department[]) {
    const id: string = await tx((t) => createUser(t, { email: `${d}.${randomUUID().slice(0, 6)}@noor.test`, displayName: d, role: 'staff', department: d, password: 'a-long-password-1' }, 'test'));
    people[d] = { label: `user:${id}`, userId: id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] };
  }
  await tx((t) => t.query(`UPDATE company_setting SET payment_instructions = 'Bank: QNB, IBAN QA00 TEST'`));
  jobId = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Brake pads' }))).id;
  // What the other departments recorded on the way.
  await charge('freight', 'receivable', 1000, 'USD', 'Argus', 'q1');
  await charge('freight', 'payable', 700, 'USD', 'Pacific Cargo', 'p1');
  await charge('duty', 'receivable', 364, 'QAR', 'Argus', 'd1');
  await charge('duty', 'payable', 364, 'QAR', 'Customs authority', 'd2');
  await charge('transport', 'receivable', 1008, 'QAR', 'Argus', 't1');
  await charge('transport', 'payable', 900, 'QAR', 'Al Safa Trucking', 't2');
  await tx((t) => setStage(t, people.sales!, jobId, 'booked'));
  await tx((t) => handOff(t, people.sales!, jobId, 'documentation'));
  await tx((t) => setStage(t, people.operations!, jobId, 'documents'));
  await tx((t) => handOff(t, people.operations!, jobId, 'operations'));
  await tx((t) => setStage(t, people.operations!, jobId, 'delivery_order'));
  await tx((t) => handOff(t, people.operations!, jobId, 'customs'));
  await tx((t) => setStage(t, people.customs!, jobId, 'released'));
  await tx((t) => handOff(t, people.customs!, jobId, 'transport'));
  await tx((t) => setStage(t, people.transport!, jobId, 'empty_return'));
  await tx((t) => handOff(t, people.transport!, jobId, 'accounts'));
});
afterAll(async () => db.end());

describe('the job’s money, and its profit', () => {
  it('the ledger converts to the invoice currency and shows the profit; the charges are the other departments’ work', async () => {
    const l = await tx((t) => ledger(t, jobId));
    expect(l.currency).toBe('USD');
    expect(l.charges).toHaveLength(6);
    expect(l.receivable).toBe(1376.92); // 1000 + 364/3.64 + 1008/3.64
    expect(l.payable).toBe(1047.25);    // 700 + 364/3.64 + 900/3.64
    expect(l.profit).toBe(329.67);
    expect(l.margin_pct).toBeCloseTo(23.94, 1);
    expect(l.unsettled).toBe(3);
  });

  it('a charge with no exchange rate is listed and blocks the profit and the invoice instead of being guessed', async () => {
    // Looked at inside a transaction that is rolled back on purpose: charges are never deleted.
    const l = await tx(async (t) => {
      await addCharge(t, jobId, { kind: 'transport', direction: 'payable', description: 'transport payable', counterparty: 'Odd Supplier', amount: 5000, currency: 'JPY', dept: 'transport', sourceRef: 'jpy', by: 'test' });
      throw Object.assign(new Error('rollback'), { ledger: await ledger(t, jobId) });
    }).catch((e) => (e as { ledger: Awaited<ReturnType<typeof ledger>> }).ledger);
    expect(l).toMatchObject({ profit: null, unconverted: ['transport payable (JPY)'] });
    expect((await tx((t) => ledger(t, jobId))).charges).toHaveLength(6);
  });
});

describe('the invoice is drafted from the ledger', () => {
  it('only Accounts works the job', async () => {
    await expect(tx((t) => draftInvoice(t, people.sales!, jobId, NOW))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('the first look drafts it, line by line, with the number and the payment instructions; looking again changes nothing', async () => {
    expect(await tx((t) => accountsTick(t, jobId, NOW))).toEqual(['drafted the invoice', 'listed supplier invoices to record']);
    const inv = (await tx((t) => liveInvoice(t, jobId)))!;
    expect(inv).toMatchObject({ status: 'draft', currency: 'USD', total: 1376.92 });
    expect(inv.invoice_no).toBe(`INV-2026-0001`);
    expect(inv.lines.map((l) => [l.converted])).toEqual([[1000], [100], [276.92]]);
    const [m] = await msgs('invoice');
    expect(m).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(m!.body).toMatch(/INV-2026-0001[\s\S]*Total\s+USD 1,376\.92[\s\S]*due within 30 days[\s\S]*How to pay:\nBank: QNB/);
    expect(m!.body).not.toMatch(/Pacific|Customs authority|profit/i); // the customer never sees our costs
    expect(await tx((t) => accountsTick(t, jobId, NOW))).toEqual([]);
  });

  it('a charge added before it goes out updates the draft and its message; the supplier invoices to record are listed', async () => {
    await tx((t) => addManualCharge(t, people.accounts!, jobId, { kind: 'handling', direction: 'receivable', description: 'Documentation fee', counterparty: 'Argus', amount: 50, currency: 'USD' }));
    expect(await tx((t) => accountsTick(t, jobId, NOW))).toEqual(['rebuilt the invoice draft']);
    expect((await tx((t) => liveInvoice(t, jobId)))!.total).toBe(1426.92);
    expect((await msgs('invoice'))[0]!.body).toMatch(/Documentation fee\s+USD 50/);
    const ev = await tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'accounts.awaiting_supplier'`, [jobId])).rows);
    expect(ev[0]!.summary).toBe('Supplier invoices still to record: Al Safa Trucking, Customs authority, Pacific Cargo.');
  });

  it('sending it (a person’s click) issues it with a due date, and the job is "Customer invoiced", then "Awaiting payment"', async () => {
    await markSent((await msgs('invoice'))[0]!.id, NOW);
    const inv = (await tx((t) => liveInvoice(t, jobId)))!;
    expect(inv).toMatchObject({ status: 'issued', due_date: '2026-12-12' });
    expect((await stage()).stage).toBe('invoiced');
    expect(await tx((t) => accountsTick(t, jobId, NOW))).toEqual(['awaiting payment']);
    expect((await stage()).stage).toBe('payment_pending');
    await expect(tx((t) => addManualCharge(t, people.accounts!, jobId, { kind: 'other', direction: 'receivable', description: 'x', amount: 1, currency: 'USD' }))).rejects.toMatchObject({ code: 'conflict' });
    await expect(tx((t) => draftInvoice(t, people.accounts!, jobId, NOW))).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('credit control', () => {
  it('not overdue: nothing. Overdue: flagged; the first reminder is drafted 3 days after the due date, then every 7 days, up to 3, then a call', async () => {
    expect(await tx((t) => accountsTick(t, jobId, day(29)))).toEqual([]); // due 12 Dec = day 30
    expect(await tx((t) => accountsTick(t, jobId, day(31)))).toEqual(['flagged overdue']); // 1 day late: flagged, not yet a reminder
    expect(await msgs('payment_reminder')).toHaveLength(0);
    expect(await tx((t) => accountsTick(t, jobId, day(33)))).toEqual(['flagged overdue', 'drafted a payment reminder']);
    const r1 = (await msgs('payment_reminder'))[0]!;
    expect(r1.body).toMatch(/USD 1,426\.92 is still outstanding \(3 days overdue\)/);
    expect(await tx((t) => accountsTick(t, jobId, day(34)))).toEqual(['flagged overdue']); // a draft is waiting: no second one
    await markSent(r1.id, day(33));
    expect(await tx((t) => accountsTick(t, jobId, day(38)))).toEqual(['flagged overdue']);
    expect(await tx((t) => accountsTick(t, jobId, day(40)))).toEqual(['flagged overdue', 'drafted a payment reminder']);
    await markSent((await msgs('payment_reminder')).find((m) => m.status === 'draft')!.id, day(40));
    await tx((t) => accountsTick(t, jobId, day(47)));
    await markSent((await msgs('payment_reminder')).find((m) => m.status === 'draft')!.id, day(47));
    expect(await tx((t) => accountsTick(t, jobId, day(54)))).toContain('noted the reminder limit');
  });

  it('the receivables list shows what is owed, most overdue first', async () => {
    const list = await tx((t) => receivables(t, day(35)));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ invoice_no: 'INV-2026-0001', outstanding: 1426.92, due_date: '2026-12-12', days_overdue: 5, customer_name: 'Argus' });
  });
});

describe('payment, supplier payments, and closing', () => {
  it('a part payment leaves the rest outstanding; the full payment pays the invoice, but the job stays open while suppliers are unpaid', async () => {
    await expect(tx((t) => recordPayment(t, people.accounts!, jobId, { amount: 0 }))).rejects.toMatchObject({ code: 'invalid' });
    const part = await tx((t) => recordPayment(t, people.accounts!, jobId, { amount: 400, reference: 'TT-1', receivedOn: '2026-12-20' }, day(38)));
    expect(part).toMatchObject({ status: 'issued', paid_amount: 400 });
    const full = await tx((t) => recordPayment(t, people.accounts!, jobId, { amount: 1026.92, reference: 'TT-2' }, day(40)));
    expect(full).toMatchObject({ status: 'paid', paid_amount: 1426.92 });
    expect(await stage()).toMatchObject({ stage: 'payment_pending', status: 'open' });
    const left = await tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'accounts.suppliers_left'`, [jobId])).rows[0].summary);
    expect(left).toMatch(/The customer has paid\. Still to pay: Pacific Cargo \(USD 700\), Customs authority \(QAR 364\), Al Safa Trucking \(QAR 900\)/);
    await expect(tx((t) => recordPayment(t, people.accounts!, jobId, { amount: 5 }))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('supplier invoices and payments are recorded per cost; the last one closes the job', async () => {
    const costs = (await tx((t) => ledger(t, jobId))).charges.filter((c) => c.direction === 'payable');
    const byName = (n: string) => costs.find((c) => c.counterparty === n)!;
    await expect(tx((t) => recordSupplierInvoice(t, people.accounts!, jobId, costs[0]!.id, '  '))).rejects.toMatchObject({ code: 'invalid' });
    await tx((t) => recordSupplierInvoice(t, people.accounts!, jobId, byName('Pacific Cargo').id, 'PC-9981'));
    const receivable = (await tx((t) => ledger(t, jobId))).charges.find((c) => c.direction === 'receivable')!;
    await expect(tx((t) => paySupplier(t, people.accounts!, jobId, receivable.id, null))).rejects.toMatchObject({ code: 'invalid' });
    await tx((t) => paySupplier(t, people.accounts!, jobId, byName('Pacific Cargo').id, 'WIRE-1'));
    await tx((t) => paySupplier(t, people.accounts!, jobId, byName('Customs authority').id, null));
    expect(await stage()).toMatchObject({ stage: 'payment_pending', status: 'open' });
    await expect(tx((t) => paySupplier(t, people.accounts!, jobId, byName('Customs authority').id, null))).rejects.toMatchObject({ code: 'conflict' });
    await tx((t) => paySupplier(t, people.accounts!, jobId, byName('Al Safa Trucking').id, 'WIRE-3'));
    expect(await stage()).toMatchObject({ stage: 'paid', status: 'done' });
    const l = await tx((t) => ledger(t, jobId));
    expect(l.unsettled).toBe(0);
    expect(l.charges.find((c) => c.counterparty === 'Pacific Cargo')).toMatchObject({ supplier_invoice_ref: 'PC-9981', settled_ref: 'WIRE-1' });
  });
});
