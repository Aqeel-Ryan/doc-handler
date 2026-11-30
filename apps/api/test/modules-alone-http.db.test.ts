import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import type { ModuleName } from '@marsa/kernel';
import { followupTick, handleInboundMail, type MailText } from '@marsa/module-workflow';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { routes } from './support/route-table.ts';
import { assertNoLeak, changes, closeOwner, CORE, OWN, SALES_AND_TRANSPORT, snapshot, tenantTables, type Snapshot } from './support/tenant-leak.ts';
import { addDocument } from './document-fixture.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Each module ALONE, end to end, as a person signed in to the real HTTP API (modules-alone.db.test.ts drove parts of these flows through the workflow functions and SQL; this one does not): every step
 * a person takes is a request, a message goes out only through the Send route and a fake Gmail, and the only things put in place by something other than the signed-in person are FIXTURES: the
 * company, its people, and mail ARRIVING from outside (what the mail worker hands the inbound handler: an enquiry, a partner's or haulier's reply, the customer's answer).
 * Around every flow, the generic leak check (support/tenant-leak.ts): the row count of every company in every tenant-scoped table is taken before and after, and
 *   - no OTHER company's rows change in any table (a bystander company with every module is watching), and
 *   - the company's own new rows are only in the shared core's tables and its own module's: a table of another module gaining a row is a leak, named by the failure.
 */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, fake: FakeGoogle;
const run = randomUUID().slice(0, 8);
const NOW = new Date('2026-11-29T07:00:00Z');
const body = { customer_name: 'Argus Trading', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Auto parts', container_count: 1, container_type: '40HC', origin_port: 'KRPUS', destination_port: 'Hamad' };
let bystander: string;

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
/** A person connects their own Gmail with sending allowed (a fake Gmail), the way Settings does. */
async function connectMailbox(c: Client, email: string) {
  fake.address = email;
  const read = new URL((await c.post('/mail/google/connect', { purpose: 'read' })).body.url);
  expect((await c.post('/mail/google/callback', { code: 'good-code', state: read.searchParams.get('state') })).status).toBe(200);
  const url = new URL((await c.post('/mail/google/connect', { purpose: 'send' })).body.url);
  fake.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
  const r = await c.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect((await c.get('/mail/status')).body.mailbox, 'sending is allowed').toMatchObject({ send_allowed: true });
}
/** The one click that sends exactly what is stored; returns what was sent. */
async function send(c: Client, m: { id: string; content_hash: string }) {
  const r = await c.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body).toMatchObject({ status: 'sent' });
  return r.body as { delivered_to: string[] };
}
let sentBase = 0;
/** What the fake Gmail was asked to send since this flow began. */
const fakeSentCount = () => fake.sent.length - sentBase;
const rfcOf = (t: string, id: string) => tx(t, async (x) => (await x.query(`SELECT rfc_message_id FROM job_message WHERE id = $1`, [id])).rows[0].rfc_message_id as string);
const arrives = (t: string, mailbox: { address: string; userId: string }, m: Partial<MailText> & { from: string; subject: string; body: string }) =>
  handleInboundMail(db, t, { messageId: `<${randomUUID()}@outside.test>`, fromName: null, to: [mailbox.address], date: NOW, inReplyTo: [], references: [], ...m } as MailText, { reader: null, now: NOW, mailbox } as never);

/** Runs a company's whole flow between two snapshots and applies the leak check to what changed. */
async function withLeakCheck(t: string, mine: keyof typeof OWN, flow: () => Promise<void>) {
  sentBase = fake.sent.length;
  const before = await snapshot();
  await flow();
  assertNoLeak(before, await snapshot(), t, mine);
}

beforeAll(async () => {
  process.env.TMS_ALLOW_PRIVATE = '1'; process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  db = await setupDb();
  fake = await new FakeGoogle().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db, () => NOW));
  // a bystander: another company with every module and some work of its own, that must not change while any other company works
  bystander = randomUUID();
  await seedTenant(db, bystander, `Bystander ${run}`, {});
  const b = await newUser(db, bystander, 'owner');
  expect((await (await new Client(api.base).signIn(b.email)).post('/jobs/from-charge', body)).status).toBe(201);
}, 120_000);
afterAll(async () => { await api.close(); await fake.stop(); await closeOwner(); await db.end(); });

describe('the tables the leak check watches', () => {
  it('every table with a tenant_id is found from the catalogue; the core and the modules own disjoint tables, all of which exist', async () => {
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThan(150);
    const sets: Array<[string, ReadonlySet<string>]> = [['core', CORE], ...Object.entries(OWN) as Array<[string, ReadonlySet<string>]>];
    for (const [name, s] of sets) for (const t of s) expect(tables, `${name} names a table that does not exist: ${t}`).toContain(t);
    const seen = new Map<string, string>();
    for (const [name, s] of sets) for (const t of s) { if (!SALES_AND_TRANSPORT.includes(t)) expect(seen.get(t), `${t} is claimed by both ${seen.get(t)} and ${name}`).toBeUndefined(); seen.set(t, name); }
    expect(SALES_AND_TRANSPORT.every((t) => OWN.sales.has(t) && OWN.transport.has(t) && !CORE.has(t))).toBe(true);
  });
});

describe('the leak check sees what it is for', () => {
  it('a row written into another company shows in the snapshots, with the table and the company', async () => {
    const before = await snapshot();
    await tx(bystander, (x) => x.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1)`, [`LEAK-${run}`]));
    expect(changes(before, await snapshot())).toEqual([{ table: 'shipment', tenant: bystander, before: expect.any(Number), after: expect.any(Number) }]);
  });
  it('and the verdict: another company changing fails; a table that is not the shared core\u2019s or the module\u2019s gaining a row fails; the module\u2019s own and the core\u2019s pass', () => {
    const snap = (rows: Record<string, Record<string, number>>): Snapshot => new Map(Object.entries(rows).map(([t, per]) => [t, new Map(Object.entries(per))]));
    const core = Object.fromEntries([...CORE].slice(0, 6).map((t) => [t, { me: 1 }]));
    const was = snap({});
    expect(() => assertNoLeak(was, snap({ ...core }), 'me', 'sales')).not.toThrow();
    expect(() => assertNoLeak(was, snap({ ...core, partner_quote: { me: 1 } }), 'me', 'sales')).not.toThrow();
    expect(() => assertNoLeak(was, snap({ ...core, customs_declaration: { me: 1 } }), 'me', 'sales')).toThrow(/customs_declaration \+1/);
    expect(() => assertNoLeak(was, snap({ ...core, customer_quote: { someone: 1 } }), 'me', 'sales')).toThrow(/another company/);
    expect(() => assertNoLeak(was, snap({ ...core, transport_order: { me: 1 } }), 'me', 'accounts')).toThrow(/transport_order \+1/);
  });
});

describe('Accounts alone', () => {
  it('a charge, a supplier invoice, the customer invoice sent through the Send route, the payment, the supplier paid, the job closed: all as the signed-in person', async () => {
    const { t, c, people, clients } = await company('accounts', [{ role: 'staff', department: 'accounts' }]);
    const A = clients[0]!;
    await connectMailbox(A, people[0]!.email);
    await withLeakCheck(t, 'accounts', async () => {
      await onlyMine(c, 'accounts', 'at the start');
      const jobId = (await A.post('/jobs/from-charge', body)).body.id as string;
      for (const ch of [{ kind: 'freight', direction: 'receivable', description: 'Freight', amount: 1000, currency: 'USD' }, { kind: 'freight', direction: 'payable', description: 'Freight cost', amount: 700, currency: 'USD' }, { kind: 'handling', direction: 'receivable', description: 'Doc fee', amount: 50, currency: 'USD' }]) {
        expect((await A.post(`/jobs/${jobId}/accounts/charges`, ch)).status, JSON.stringify(ch)).toBe(200);
      }
      const ref = (await A.get(`/jobs/${jobId}`)).body.reference as string;
      const rec = await A.post('/invoices/purchase', { supplier_kind: 'carrier', supplier_name: 'Pacific Cargo', invoice_no: `PC-${run}`, currency: 'USD', lines: [{ description: 'Freight cost', amount: 700 }], refs: { job_reference: ref } });
      expect(rec.status, JSON.stringify(rec.body)).toBe(200);
      await onlyMine(A, 'accounts', 'with the supplier invoice in');
      const inv = await A.post(`/jobs/${jobId}/accounts/invoice`);
      expect(inv.body.invoice).toMatchObject({ status: 'draft', total: 1050 });
      expect(inv.body.messages[0]).toMatchObject({ kind: 'invoice', status: 'draft', to_addrs: ['sara@argus.example'] });
      const out = await send(A, inv.body.messages[0]);   // a person's click sends the stored invoice
      expect(out.delivered_to).toEqual(['sara@argus.example']);
      expect((await A.get(`/jobs/${jobId}/accounts`)).body.invoice).toMatchObject({ status: 'issued' });
      expect((await A.post(`/jobs/${jobId}/accounts/payment`, { amount: 1050, reference: 'TT-1' })).body.invoice.status).toBe('paid');
      const cost = (await A.get(`/jobs/${jobId}/accounts`)).body.ledger.charges.find((x: { direction: string; kind: string; description: string }) => x.direction === 'payable' && x.kind === 'freight');
      expect((await A.post(`/jobs/${jobId}/accounts/supplier-invoice/${cost.id}`, { ref: `PC-${run}` })).status).toBe(200);
      const closed = await A.post(`/jobs/${jobId}/accounts/pay-supplier/${cost.id}`, { ref: 'WIRE-1' });
      expect(closed.body.stage).toBe('paid');
      expect((await c.get(`/jobs/${jobId}`)).body.status).toBe('done');
      await onlyMine(A, 'accounts', 'at the end');
      await onlyMine(c, 'accounts', 'at the end (owner)');
    });
  });
});

describe('Transport alone', () => {
  it('a delivery request, the haulier’s price, the truck booked by a sent message, the appointment, the proof of delivery: all as the signed-in person', async () => {
    const { t, c, people, clients } = await company('transport', [{ role: 'staff', department: 'transport' }]);
    const R = clients[0]!, tp = people[0]!;
    await connectMailbox(R, tp.email);
    await withLeakCheck(t, 'transport', async () => {
      await onlyMine(c, 'transport', 'at the start');
      const jobId = (await R.post('/jobs/delivery-request', { ...body, destination_port: 'Hamad' })).body.id as string;
      expect((await R.post('/hauliers/import', { csv: `haulier,email,port,area\nAl Safa,dispatch@alsafa${run}.example,Hamad,Doha\n` })).body.imported).toMatchObject({ hauliers_added: 1 });
      const d = await R.post(`/jobs/${jobId}/transport/details`, { address: 'Plot 5, Industrial Area', area: 'Doha', contact_name: 'Khalid', delivery_date: '2026-12-01' });
      expect(d.status, JSON.stringify(d.body)).toBe(200);
      const request = d.body.messages.find((m: { kind: string }) => m.kind === 'truck_request') as { id: string; content_hash: string; to_addrs: string[] };
      expect(request.to_addrs).toEqual([`dispatch@alsafa${run}.example`]);
      expect((await send(R, request)).delivered_to).toEqual([`dispatch@alsafa${run}.example`]);
      // the haulier answers: mail arriving from outside, matched to the message that was sent
      const rfc = await rfcOf(t, request.id);
      await arrives(t, { address: tp.email, userId: tp.id }, { from: `dispatch@alsafa${run}.example`, to: [tp.email], subject: 'Re: Truck request', body: 'We can do it. Call me for the price.', inReplyTo: [rfc], references: [rfc] });
      await onlyMine(R, 'transport', 'with the haulier’s reply in');
      expect((await R.get(`/jobs/${jobId}/received-quotes`)).status).toBe(403); // the freight replies are Sales', not a Transport-only company's
      const reply = ((await R.get(`/jobs/${jobId}/received-quotes?purpose=haulage`)).body as Array<{ id: string }>)[0]!;
      expect((await R.post(`/jobs/${jobId}/replies/${reply.id}/quote`, { currency: 'QAR', unit_amount: 900, unit: 'lump_sum' })).status).toBe(200);
      const cmp = await R.post(`/jobs/${jobId}/transport/compare`); expect(cmp.status, JSON.stringify(cmp.body)).toBe(200);
      const q = ((await R.get(`/jobs/${jobId}/transport`)).body.quotes as Array<{ id: string }>)[0]!;
      const ok = async (path: string, b?: unknown) => { const r = await R.post(`/jobs/${jobId}/transport/${path}`, b); expect(r.status, `${path}: ${JSON.stringify(r.body)}`).toBe(200); return r.body; };
      await ok(`quotes/${q.id}/select`);
      const booked = await ok('book');
      // the booking to the haulier is a draft until a person sends it; the click books the truck
      const booking = (booked.messages ?? (await R.get(`/jobs/${jobId}/transport`)).body.messages).find((m: { kind: string }) => m.kind === 'truck_booking');
      expect(booking, 'a booking message is drafted').toBeTruthy();
      expect(booking.status).toBe('draft');
      await send(R, booking);
      await ok('appointment', { at: '2026-12-01T06:00:00Z', ref: 'GP-1' }); await ok('left');
      const done = await R.post(`/jobs/${jobId}/transport/delivered`, { note: 'Received by Khalid, POD signed' });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect((await R.get(`/jobs/${jobId}/transport`)).body.order).toMatchObject({ status: expect.stringMatching(/delivered|empty/) });
      await onlyMine(R, 'transport', 'at the end');
      await onlyMine(c, 'transport', 'at the end (owner)');
    });
  });
});

describe('Operations & Documentation alone', () => {
  it('a job from documents, the file linked, two documents that disagree, the consistency problem, the checklist, the request sent by a click, the reminder drafted, a milestone: all as the signed-in person', async () => {
    const { t, c, people, clients } = await company('ops_docs', [{ role: 'staff', department: 'operations' }]);
    const D = clients[0]!, dp = people[0]!;
    await connectMailbox(D, dp.email);
    await withLeakCheck(t, 'ops_docs', async () => {
      await onlyMine(c, 'ops_docs', 'at the start');
      const job = (await D.post('/jobs/from-documents', body)).body as { id: string; current_department: string };
      expect(job.current_department).toBe('documentation');
      const shipment = (await D.post('/shipments', { reference: `OD-${run}`, direction: 'import', mode: 'FCL' })).body.id as string;
      expect((await D.post(`/shipments/${shipment}/link-job`, { job_id: job.id })).status).toBe(200);
      // the documents arrive (fixtures): a packing list and a bill of lading that do not agree on the weight
      await addDocument(db, t, shipment, 'packing_list', { 'cargo.gross_weight_kg': ['171.000 KGS', 'weight_kg'] });
      await addDocument(db, t, shipment, 'final_bill_of_lading', { 'cargo.gross_weight_kg': ['180.000 KGS', 'weight_kg'] });
      expect((await D.post(`/shipments/${shipment}/reconcile`)).status).toBe(200);
      const file = (await D.get(`/jobs/${job.id}/file`)).body;
      expect((file.signals.problems as Array<{ title: string; severity: string }>).map((p) => p.title), 'the disagreeing weights are a problem on the file').toEqual([expect.stringMatching(/Gross weight on the .* does not match/)]);
      await onlyMine(c, 'ops_docs', 'after the consistency check');
      // the checklist for this customer, the request to them, and the click that sends it
      // the Owner's template for an import by container decides which documents are asked for; the person can add one more
      const tpl = await c.post('/settings/followups/templates', { name: 'import', mode: 'FCL', direction: 'import', doc_types: ['commercial_invoice', 'packing_list', 'final_bill_of_lading'] });
      expect(tpl.status, JSON.stringify(tpl.body)).toBeLessThan(300);
      const list = (await D.get(`/jobs/${job.id}/checklist`)).body;
      expect(JSON.stringify(list), 'the template started the checklist').toContain('commercial_invoice');
      expect((await D.post(`/jobs/${job.id}/checklist/items`, { doc_type: 'certificate_of_origin' })).status).toBe(200);
      const asked = await D.post(`/jobs/${job.id}/checklist/request`);
      expect(asked.status, JSON.stringify(asked.body)).toBe(200);
      const draft = ((await D.get(`/jobs/${job.id}/file`)).body.messages as Array<{ id: string; status: string; content_hash: string }>).find((m) => m.id === asked.body.message_id)!;
      expect(draft.status).toBe('draft');   // nothing leaves without a person
      expect(fakeSentCount()).toBe(0);
      await send(D, draft);
      expect(fakeSentCount()).toBe(1);
      // time passes with the answer still missing: the reminder is drafted, never sent (the clock is the worker's, not a person's)
      // a few days after the request went: the request is sent on the real clock, so the tick is placed relative to it, on a Sunday to Wednesday (the company's working days) at 08:00 UTC, whatever the hour and day the suite runs
      const later = new Date(Date.now() + 3 * 86_400_000);
      while (![0, 1, 2, 3].includes(later.getUTCDay())) later.setUTCDate(later.getUTCDate() + 1);
      later.setUTCHours(8, 0, 0, 0);
      const lines = await tx(t, (x) => followupTick(x, later));
      expect(lines.some((l) => /reminder drafted/.test(l))).toBe(true);
      // the reminder is waiting on the person's Tasks screen as a draft; nothing was sent by the clock
      const waiting = ((await D.get('/tasks')).body.tasks as Array<{ source: string; draft?: { id: string; kind: string; status?: string; content_hash: string; to: string[] } }>).filter((x) => x.source === 'draft' && x.draft?.kind === 'doc_followup');
      expect(waiting).toHaveLength(1);
      expect(waiting[0]!.draft!.to).toEqual(['sara@argus.example']);
      expect(fakeSentCount()).toBe(1);
      await send(D, { id: waiting[0]!.draft!.id, content_hash: waiting[0]!.draft!.content_hash });   // a person approves it
      expect(fakeSentCount()).toBe(2);
      const m = await D.post(`/shipments/${shipment}/milestones`, { kind: 'departed', occurred_at: '2026-11-25T10:00:00Z' });
      expect(m.status, JSON.stringify(m.body)).toBe(200);
      expect((await D.get(`/shipments/${shipment}`)).status).toBe(200);
      await onlyMine(c, 'ops_docs', 'at the end');
      await onlyMine(D, 'ops_docs', 'at the end (the person)');
    });
  });
});

describe('Sales alone', () => {
  const PARTNERS = `partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode\nHan River,rates@hanriver${run}.example,overseas_agent,KR,KR,Busan,QA,Hamad,LCL\nPacific Cargo,quote@pacific${run}.example,overseas_agent,KR,KR,,QA,,\n`;
  it('partners, an enquiry arriving, the requests sent by clicks, the replies, the comparison, the customer quote sent by a click, accepted: the booking waits for approval to go to the TMS because Operations is off', async () => {
    const { t, c, people, clients } = await company('sales', [{ role: 'staff', department: 'sales' }]);
    const S = clients[0]!, sp = people[0]!, box = { address: sp.email, userId: sp.id };
    await connectMailbox(S, sp.email);
    await withLeakCheck(t, 'sales', async () => {
      await onlyMine(c, 'sales', 'at the start');
      expect((await S.post('/partners/import', { csv: PARTNERS })).body.imported).toMatchObject({ partners_added: 2 });
      const conn = await c.post('/hub/connections', { name: 'Our TMS', adapter: 'rest', settings: { url: 'https://tms.example/jobs' } });   // the Owner connects the company's TMS
      expect(conn.status, JSON.stringify(conn.body)).toBe(200);
      const out = await arrives(t, box, { from: 'sara@argus.example', fromName: 'Sara Khan', subject: 'Rate request Busan to Doha', body: 'Hi, please quote LCL from Busan to Hamad port. Cargo: auto parts, 6.5 cbm, 1,200 kgs. Cargo ready 20th Dec. Needed by 31 Jan. Incoterm FOB. Thanks, Sara' });
      expect(out).toMatchObject({ kind: 'enquiry', drafted: 2 });
      const jobId = (out as { jobId: string }).jobId, reference = (out as { reference: string }).reference;
      const view = async () => (await S.get(`/jobs/${jobId}/sales`)).body as { messages: Array<{ id: string; kind: string; status: string; partner_name: string | null; content_hash: string }> };
      const rfqs = (await view()).messages.filter((m) => m.kind === 'rfq');
      expect(rfqs.map((m) => m.status)).toEqual(['draft', 'draft']);
      expect(fakeSentCount()).toBe(0);                         // drafting never sends
      const sentId: Record<string, string> = {};
      for (const m of rfqs) { await send(S, m); sentId[m.partner_name!] = await rfcOf(t, m.id); }
      const reply = (partner: string, from: string, text: string) => arrives(t, box, { from, subject: `RE: [${reference}] Rate request`, body: text, inReplyTo: [sentId[partner]!], references: [sentId[partner]!] });
      await reply('Han River', `rates@hanriver${run}.example`, 'Our rate is USD 85 per cbm. Transit 26 days. ETD 25 Dec. Valid until 31/12/2026. Carrier: ONE\nDestination charges: USD 100 / shipment');
      await reply('Pacific Cargo', `quote@pacific${run}.example`, 'Rate USD 95/cbm, transit 28 days, ETD 28 Dec, valid until 15 Jan 2027. Carrier: MSC\nDestination charges: USD 100 / shipment');
      await onlyMine(c, 'sales', 'after the partners answered');
      const cmp = await S.post(`/jobs/${jobId}/sourcing/compare`);
      expect(cmp.status, JSON.stringify(cmp.body)).toBe(200);
      expect(cmp.body).toMatchObject({ received: 2 });
      const cq = await S.post(`/jobs/${jobId}/customer-quote`, { margin_pct: 12 });
      expect(cq.status, JSON.stringify(cq.body)).toBe(200);
      const quote = (await view()).messages.find((m) => m.kind === 'customer_quote')!;
      expect(quote.status).toBe('draft');
      expect((await send(S, quote)).delivered_to).toEqual(['sara@argus.example']);
      const qmid = await rfcOf(t, quote.id);
      const yes = await arrives(t, box, { from: 'sara@argus.example', subject: `RE: [${reference}] Quotation`, body: 'OK, confirmed. Please book it.', inReplyTo: [qmid], references: [qmid] });
      expect(yes).toMatchObject({ kind: 'customer_reply', reply: 'accepted' });
      // Operations is off: no booking is made here; it waits, for a person's approval, to go to the company's TMS
      const outbound = (await c.get('/hub/outbound')).body as { waiting: Array<{ field_group: string; connection: string; job_id: string }>; failed: unknown[] };
      expect(outbound.waiting.filter((x) => x.field_group === 'booking')).toEqual([expect.objectContaining({ connection: 'Our TMS', job_id: jobId })]);
      expect(outbound.failed).toEqual([]);
      await onlyMine(c, 'sales', 'at the end');
      await onlyMine(S, 'sales', 'at the end (the person)');
    });
  });
});
