import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import type { ModuleName } from '@marsa/kernel';
import { reconcileShipment } from '@marsa/module-consistency';
import { recordMilestone } from '@marsa/module-tracking';
import {
  afterSent, closeSourcing, draftCustomerQuote, jobMessages, ensureChecklist, draftRequest, followupTick, handleInboundMail, onDocMessageSent, hashId, importPartners, parsePartnerCsv, saveConnection, saveTemplate,
  type Actor, type MailText,
} from '@marsa/module-workflow';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { routes } from './support/route-table.ts';
import { addDocument } from './document-fixture.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Each of the other four modules ALONE, end to end, like Customs alone (customs-alone.db.test.ts): the module's own flow from its entry point to the last step, and at every step every route of
 * the other four modules answers "not part of your plan" and nothing of theirs is created.
 *   Operations & Documentation: documents in, the checklist, the chase draft, the consistency problems, a tracking milestone.
 *   Sales: an enquiry, the quotation, accepted, the booking sent to the TMS (Operations is off).
 *   Transport: a delivery request, the haulier's price, the truck, the proof of delivery.
 *   Accounts: a charge and a supplier invoice, the customer invoice, payment, the job closed.
 */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const run = randomUUID().slice(0, 8);
const NOW = new Date('2026-11-29T07:00:00Z');
const body = { customer_name: 'Argus Trading', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Auto parts', container_count: 1, container_type: '40HC', origin_port: 'KRPUS', destination_port: 'QAHMD' };

async function company(module: ModuleName, extra: Array<{ role: 'staff' | 'owner'; department?: 'sales' | 'operations' | 'customs' | 'transport' | 'accounts' }> = []) {
  const t = randomUUID();
  await seedTenant(db, t, `Alone ${module} ${run}`, { modules: [module] });
  const owner = await newUser(db, t, 'owner');
  const people = await Promise.all(extra.map((e) => newUser(db, t, e.role, { department: e.department })));
  return { t, owner, c: await new Client(api.base).signIn(owner.email) as Client, people, clients: await Promise.all(people.map((p) => new Client(api.base).signIn(p.email))) };
}
const tx = <R>(t: string, fn: Parameters<typeof withTenant<R>>[2]) => withoutViewer(() => withTenant(db, t, fn));
/** Every route of the four modules this company does not have is refused. */
async function onlyMine(c: Client, mine: ModuleName, when: string) {
  for (const r of routes.filter((x) => x.module !== 'core' && x.module !== mine && !x.any?.includes(mine))) expect((await c.req(r.method, r.url, r.method === 'GET' ? undefined : {})).status, `${when}: ${r.method} ${r.url} (${r.module})`).toBe(403);
}
/** Nothing of another module exists: no quote, booking, declaration, customer invoice, haulage order or supplier invoice, unless it is this module's own. */
const foreign = (t: string, mine: ModuleName) => tx(t, async (x) => {
  const n = async (sql: string) => Number((await x.query(sql)).rows[0].n);
  const out: Record<string, number> = {
    sales: await n(`SELECT count(*) AS n FROM customer_quote`), customs: await n(`SELECT count(*) AS n FROM customs_declaration`), transport: await n(`SELECT count(*) AS n FROM transport_order`),
    accounts: await n(`SELECT (SELECT count(*) FROM customer_invoice) + (SELECT count(*) FROM purchase_invoice) AS n`), ops_docs: await n(`SELECT count(*) AS n FROM booking`),
  };
  return Object.entries(out).filter(([k, v]) => k !== mine && v > 0).map(([k]) => k);
});
const actorOf = (id: string, functions: string[]): Actor => ({ label: `user:${id}`, userId: id, role: 'staff', functions } as Actor);

beforeAll(async () => { process.env.TMS_ALLOW_PRIVATE = '1'; db = await setupDb(); api = await startApi(testDeps(db, () => NOW)); }, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

describe('Operations & Documentation alone', () => {
  it('documents in, the checklist, the chase draft, the consistency problems, a tracking milestone', async () => {
    const { t, c, owner } = await company('ops_docs');
    await onlyMine(c, 'ops_docs', 'at the start');
    const job = (await c.post('/jobs/from-documents', body)).body as { id: string; current_department: string };
    expect(job.current_department).toBe('documentation');
    const shipment = await tx(t, async (x) => { const s = (await x.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`OD-${run}`])).rows[0].id as string; await x.query(`UPDATE job SET shipment_id = $2 WHERE id = $1`, [job.id, s]); return s; });
    // the documents arrive: a packing list and a bill of lading that do not agree on the weight
    await addDocument(db, t, shipment, 'packing_list', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
    await addDocument(db, t, shipment, 'final_bill_of_lading', { 'cargo.gross_weight_kg': ['180.000 KGS', 'weight_kg'] });
    const deps = testDeps(db, () => NOW);
    await reconcileShipment(deps, t, shipment);
    const problems = await tx(t, async (x) => (await x.query(`SELECT rule_id, severity FROM finding WHERE shipment_id = $1 AND state = 'open'`, [shipment])).rows);
    expect(problems.map((p) => p.rule_id)).toContain('R6.gross_weight');
    await onlyMine(c, 'ops_docs', 'after the consistency check');
    // the checklist for the customer, the request, and a reminder drafted when the answer does not come
    const FIVE: Actor = { label: `user:${owner.id}`, userId: owner.id, role: 'owner', functions: ['documentation'] };
    const reqId = await tx(t, async (x) => {
      await x.query(`DELETE FROM doc_checklist_template`);
      await saveTemplate(x, FIVE, { name: 'import', mode: 'FCL', direction: 'import', docTypes: ['commercial_invoice', 'packing_list', 'final_bill_of_lading'] });
      await x.query(`UPDATE job SET current_department = 'documentation', stage = 'file_opened', assignee_user_id = $2 WHERE id = $1`, [job.id, owner.id]);
      await ensureChecklist(x, job.id);
      const mid = (await draftRequest(x, FIVE, job.id))!;
      await x.query(`UPDATE job_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [mid, new Date('2026-11-29T07:00:00Z')]);
      await onDocMessageSent(x, mid, new Date('2026-11-29T07:00:00Z'));
      return mid;
    });
    expect(reqId).toBeTruthy();
    await tx(t, (x) => followupTick(x, new Date('2026-12-01T07:00:00Z'))); // two working days on: the invoice is still missing
    const drafts = await tx(t, async (x) => (await x.query(`SELECT kind, status FROM job_message WHERE job_id = $1 AND kind = 'doc_followup'`, [job.id])).rows);
    expect(drafts.length).toBeGreaterThanOrEqual(1);
    expect(drafts.every((d) => d.status === 'draft')).toBe(true);   // a draft: nothing is sent without a person
    // a tracking milestone
    const m = await recordMilestone(db, t, shipment, { kind: 'departed', occurredAt: new Date('2026-11-25T10:00:00Z'), source: 'manual' } as never, `user:${owner.id}`, NOW);
    expect(m).toMatchObject({ status: 'recorded' });
    expect((await c.get(`/shipments/${shipment}`)).status).toBe(200);
    await onlyMine(c, 'ops_docs', 'at the end');
    expect(await foreign(t, 'ops_docs')).toEqual([]);
  });
});

describe('Sales alone', () => {
  const PARTNERS = `partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode\nHan River,rates@hanriver.example,overseas_agent,KR,KR,Busan,QA,Hamad,LCL\nPacific Cargo,quote@pacific.example,overseas_agent,KR,KR,,QA,,\n`;
  const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'sara@argus.example', fromName: 'Sara Khan', to: ['sales@noor.test'], date: NOW, inReplyTo: [], references: [], ...o } as MailText);
  it('an enquiry, the quotation, accepted, and the booking goes to the TMS because Operations is off', async () => {
    const { t, c, people } = await company('sales', [{ role: 'staff', department: 'sales' }]);
    const sp = people[0]!, actor = actorOf(sp.id, ['sales']), box = { address: sp.email, userId: sp.id };
    await onlyMine(c, 'sales', 'at the start');
    await tx(t, (x) => importPartners(x, parsePartnerCsv(PARTNERS).rows, 'test'));
    await tx(t, (x) => saveConnection(x, 'user:test', { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } }));
    const inbound = (m: MailText) => handleInboundMail(db, t, m, { reader: null, now: NOW, mailbox: box } as never);
    const out = await inbound(mail({ subject: 'Rate request Busan to Doha', body: 'Hi, please quote LCL from Busan to Hamad port. Cargo: auto parts, 6.5 cbm, 1,200 kgs. Cargo ready 20th Dec. Needed by 31 Jan. Incoterm FOB. Thanks, Sara' }));
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 2 });
    const jobId = (out as { jobId: string }).jobId, reference = (out as { reference: string }).reference;
    const markSent = async (id: string) => {
      const mid = `<sent-${id}@noor.test>`;
      const m = (await tx(t, (x) => x.query(`UPDATE job_message SET status = 'sent', sent_at = $2, rfc_message_id = $3, rfc_message_id_hash = $4, approved_by = 'user:test' WHERE id = $1 RETURNING id, job_id, kind`, [id, NOW, mid, hashId(mid)]))).rows[0];
      await tx(t, (x) => afterSent(x, actor, { id: m.id, job_id: m.job_id, kind: m.kind }));
      return mid;
    };
    const msgs = (await tx(t, (x) => jobMessages(x, jobId))).filter((m) => m.partner_name).map((m) => ({ id: m.id, name: m.partner_name! }));
    const mid: Record<string, string> = {};
    for (const m of msgs) mid[m.name] = await markSent(m.id);
    const reply = (to: string, from: string, text: string) => mail({ from, fromName: null, subject: `RE: [${reference}] Rate request`, body: text, inReplyTo: [to], references: [to] });
    await inbound(reply(mid['Han River']!, 'rates@hanriver.example', 'Our rate is USD 85 per cbm. Transit 26 days. ETD 25 Dec. Valid until 31/12/2026. Carrier: ONE\nDestination charges: USD 100 / shipment'));
    await inbound(reply(mid['Pacific Cargo']!, 'quote@pacific.example', 'Rate USD 95/cbm, transit 28 days, ETD 28 Dec, valid until 15 Jan 2027. Carrier: MSC\nDestination charges: USD 100 / shipment'));
    await onlyMine(c, 'sales', 'after the partners answered');
    await tx(t, (x) => closeSourcing(x, actor, jobId, 'manual', NOW));
    const cq = await tx(t, (x) => draftCustomerQuote(x, actor, jobId, { marginPct: 12, now: NOW }));
    expect(cq).toMatchObject({ status: 'draft' });
    const qmsg = (await tx(t, async (x) => (await x.query(`SELECT id FROM job_message WHERE job_id = $1 AND kind = 'customer_quote'`, [jobId])).rows[0])).id as string;
    const qmid = await markSent(qmsg);
    const yes = await inbound(mail({ from: 'sara@argus.example', subject: `RE: [${reference}] Quotation`, body: 'OK, confirmed. Please book it.', inReplyTo: [qmid], references: [qmid] }));
    expect(yes).toMatchObject({ kind: 'customer_reply', reply: 'accepted' });
    // Operations is off: no booking is made here; it waits, for a person's approval, to go to the company's TMS
    expect(await tx(t, async (x) => Number((await x.query(`SELECT count(*) AS n FROM booking`)).rows[0].n))).toBe(0);
    const pushed = await tx(t, async (x) => (await x.query(`SELECT field_group, status FROM hub_outbound WHERE job_id = $1`, [jobId])).rows);
    expect(pushed).toEqual([{ field_group: 'booking', status: 'pending_approval' }]);
    await onlyMine(c, 'sales', 'at the end');
    expect(await foreign(t, 'sales')).toEqual([]);
  });
});

describe('Transport alone', () => {
  it('a delivery request, the haulier’s price, the truck, the proof of delivery', async () => {
    const { t, c, people, clients } = await company('transport', [{ role: 'staff', department: 'transport' }]);
    const R = clients[0]!, tp = people[0]!;
    await onlyMine(c, 'transport', 'at the start');
    const jobId = (await R.post('/jobs/delivery-request', { ...body, destination_port: 'Hamad' })).body.id as string;
    expect((await R.post('/hauliers/import', { csv: `haulier,email,port,area\nAl Safa,dispatch@alsafa${run}.example,Hamad,Doha\n` })).body.imported).toMatchObject({ hauliers_added: 1 });
    const d = await R.post(`/jobs/${jobId}/transport/details`, { address: 'Plot 5, Industrial Area', area: 'Doha', contact_name: 'Khalid', delivery_date: '2026-12-01' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const tr = d.body.messages.find((m: { kind: string }) => m.kind === 'truck_request') as { id: string };
    const rfc = `<truck-${run}@marsa.test>`;
    await tx(t, (x) => x.query(`UPDATE job_message SET status = 'sent', sent_at = now(), rfc_message_id = $2, rfc_message_id_hash = $3 WHERE id = $1`, [tr.id, rfc, hashId(rfc)]));
    await handleInboundMail(db, t, { messageId: `<haul-${run}@alsafa.example>`, from: `dispatch@alsafa${run}.example`, to: [tp.email], subject: 'Re: Truck request', body: 'We can do it. Call me for the price.', date: NOW, inReplyTo: [rfc], references: [rfc] } as MailText, { reader: null, now: NOW, mailbox: { address: tp.email, userId: tp.id } } as never);
    await onlyMine(R, 'transport', 'with the haulier’s reply in');
    expect((await R.get(`/jobs/${jobId}/received-quotes`)).status).toBe(403); // the freight replies are Sales', not a Transport-only company's
    const reply = ((await R.get(`/jobs/${jobId}/received-quotes?purpose=haulage`)).body as Array<{ id: string }>)[0]!;
    expect((await R.post(`/jobs/${jobId}/replies/${reply.id}/quote`, { currency: 'QAR', unit_amount: 900, unit: 'lump_sum' })).status).toBe(200);
    const cmp = await R.post(`/jobs/${jobId}/transport/compare`); expect(cmp.status, JSON.stringify(cmp.body)).toBe(200);
    const q = ((await R.get(`/jobs/${jobId}/transport`)).body.quotes as Array<{ id: string }>)[0]!;
    const ok = async (path: string, b?: unknown) => { const r = await R.post(`/jobs/${jobId}/transport/${path}`, b); expect(r.status, `${path}: ${JSON.stringify(r.body)}`).toBe(200); };
    await ok(`quotes/${q.id}/select`); await ok('book');
    // the booking to the haulier is a draft until a person sends it; sending it books the truck (and writes a payable cost for Accounts to pick up where Accounts exists)
    const bk = (await tx(t, async (x) => (await x.query(`SELECT id, job_id, kind FROM job_message WHERE job_id = $1 AND kind = 'truck_booking'`, [jobId])).rows[0])) as { id: string; job_id: string; kind: string };
    await tx(t, (x) => x.query(`UPDATE job_message SET status = 'sent', sent_at = $2, rfc_message_id = $3, rfc_message_id_hash = $4, approved_by = 'user:test' WHERE id = $1`, [bk.id, NOW, `<bk-${run}@marsa.test>`, hashId(`<bk-${run}@marsa.test>`)]));
    await tx(t, (x) => afterSent(x, actorOf(tp.id, ['transport']), bk));
    await ok('appointment', { at: '2026-12-01T06:00:00Z', ref: 'GP-1' }); await ok('left');
    const done = await R.post(`/jobs/${jobId}/transport/delivered`, { note: 'Received by Khalid, POD signed' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect((await R.get(`/jobs/${jobId}/transport`)).body.order).toMatchObject({ status: expect.stringMatching(/delivered|empty/) });
    await onlyMine(R, 'transport', 'at the end');
    await onlyMine(c, 'transport', 'at the end (owner)');
    expect(await foreign(t, 'transport')).toEqual([]);
  });
});

describe('Accounts alone', () => {
  it('a charge and a supplier invoice, the customer invoice, the payment, the job closed', async () => {
    const { t, c, clients } = await company('accounts', [{ role: 'staff', department: 'accounts' }]);
    const A = clients[0]!;
    await onlyMine(c, 'accounts', 'at the start');
    const jobId = (await A.post('/jobs/from-charge', body)).body.id as string;
    await tx(t, (x) => x.query(`INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, source_ref, created_by) VALUES (app_current_tenant(), $1, 'freight', 'receivable', 'Freight', 'Argus', 1000, 'USD', 'sales', $2, 'test'), (app_current_tenant(), $1, 'freight', 'payable', 'Freight cost', 'Pacific Cargo', 700, 'USD', 'sales', $3, 'test')`, [jobId, `r-${run}`, `p-${run}`]));
    expect((await A.post(`/jobs/${jobId}/accounts/charges`, { kind: 'handling', direction: 'receivable', description: 'Doc fee', amount: 50, currency: 'USD' })).status).toBe(200);
    // the supplier's invoice, recorded against the job by its reference, checked against what we expected to pay
    const ref = (await tx(t, async (x) => (await x.query(`SELECT reference FROM job WHERE id = $1`, [jobId])).rows[0].reference)) as string;
    const rec = await A.post('/invoices/purchase', { supplier_kind: 'carrier', supplier_name: 'Pacific Cargo', invoice_no: `PC-${run}`, currency: 'USD', lines: [{ description: 'Ocean freight', amount: 700 }], refs: { job_reference: ref } });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    await onlyMine(A, 'accounts', 'with the supplier invoice in');
    const inv = await A.post(`/jobs/${jobId}/accounts/invoice`);
    expect(inv.body.invoice).toMatchObject({ status: 'draft', total: 1050 });
    expect(inv.body.messages[0]).toMatchObject({ kind: 'invoice', status: 'draft', to_addrs: ['sara@argus.example'] });
    await tx(t, (x) => x.query(`UPDATE customer_invoice SET status = 'issued', issued_at = now(), due_date = now()::date + 30 WHERE job_id = $1`, [jobId]));
    await tx(t, (x) => x.query(`UPDATE job SET stage = 'payment_pending' WHERE id = $1`, [jobId]));
    expect((await A.post(`/jobs/${jobId}/accounts/payment`, { amount: 1050, reference: 'TT-1' })).body.invoice.status).toBe('paid');
    const cost = (await A.get(`/jobs/${jobId}/accounts`)).body.ledger.charges.find((x: { direction: string; kind: string }) => x.direction === 'payable' && x.kind === 'freight');
    expect((await A.post(`/jobs/${jobId}/accounts/supplier-invoice/${cost.id}`, { ref: `PC-${run}` })).status).toBe(200);
    const closed = await A.post(`/jobs/${jobId}/accounts/pay-supplier/${cost.id}`, { ref: 'WIRE-1' });
    expect(closed.body.stage).toBe('paid');
    expect((await c.get(`/jobs/${jobId}`)).body.status).toBe('done');
    await onlyMine(A, 'accounts', 'at the end');
    await onlyMine(c, 'accounts', 'at the end (owner)');
    expect(await foreign(t, 'accounts')).toEqual([]);
  });
});
