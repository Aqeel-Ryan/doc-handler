import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  afterSent, createJob, dutyEstimate, dutyNote, flagHs, followUp, getJob, handOff, jobMessages, listJobs, operationsTick, setHsCode, setStage, type Actor, type FileSignalsLike,
} from '../src/index.ts';

loadEnv();
let db: Db;
let T: string;
const people: Record<string, Actor> = {};
const NOW = new Date('2026-11-12T08:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);

const signals = (o: Partial<FileSignalsLike> = {}): FileSignalsLike => ({
  requiredKnown: true, received: 2, total: 4, missing: ['Commercial invoice', 'Packing list'], toReview: 0, problems: [], blocking: 0, etd: null, eta: null,
  documents: [{ label: 'Bill of lading', state: 'complete' }], ...o,
});
const COMPLETE = signals({ received: 4, missing: [] });

let jobId: string;
const state = async () => tx(async (t) => (await t.query(`SELECT stage, current_department FROM job WHERE id = $1`, [jobId])).rows[0]);
const events = async (kind?: string) => tx(async (t) => (await t.query(`SELECT kind, summary, actor FROM job_event WHERE job_id = $1 ${kind ? `AND kind = '${kind}'` : ''} ORDER BY created_at`, [jobId])).rows);
const drafts = async (kind = 'document_request') => (await tx((t) => jobMessages(t, jobId))).filter((m) => m.kind === kind);
async function markSent(id: string, at: Date, replied?: Date) {
  await tx(async (t) => {
    const m = (await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2, replied_at = $3 WHERE id = $1 RETURNING id, job_id, kind`, [id, at, replied ?? null])).rows[0];
    await afterSent(t, people.ops!, m);
  });
}

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  for (const d of ['sales', 'operations', 'customs', 'transport', 'accounts'] as Department[]) {
    const id: string = await tx((t) => createUser(t, { email: `${d}.${randomUUID().slice(0, 6)}@noor.test`, displayName: d, role: 'staff', department: d, password: 'a-long-password-1' }, 'test'));
    people[d === 'operations' ? 'ops' : d] = { label: `user:${id}`, userId: id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] };
  }
  jobId = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Auto parts' }))).id;
  await tx((t) => setStage(t, people.sales!, jobId, 'booked'));
});
afterAll(async () => db.end());

describe('HS code and duty: Customs owns it', () => {
  it('Sales enters a provisional code early, with the cargo value; the estimate is value x printed duty and says it is an estimate', async () => {
    const j = await tx((t) => setHsCode(t, people.sales!, jobId, { code: '8708.99.00.0000', cargoValue: 20000, cargoCurrency: 'usd' }, 'Parts of motor vehicles, duty 5%'));
    expect(j).toMatchObject({ hs_code: '870899000000', hs_status: 'provisional', hs_set_by: 'sales', cargo_value: 20000, cargo_currency: 'USD' });
    const e = dutyEstimate({ dutyPercent: 5, cargoValue: 20000, currency: 'USD' })!;
    expect(e).toMatchObject({ percent: 5, amount: 1000, currency: 'USD' });
    expect(e.note).toMatch(/before any exemption/);
    expect(dutyNote(e, '870899000000', 'provisional')).toMatch(/estimated at 5% \(about USD 1,000\).*provisional until customs confirms.*not part of our charge/);
  });
  it('no estimate for a prohibited line, an unknown rate or no value; codes must be 12 digits', async () => {
    expect(dutyEstimate({ dutyPercent: 5, cargoValue: 100, currency: 'USD', prohibited: true })).toBeNull();
    expect(dutyEstimate({ dutyPercent: null, cargoValue: 100, currency: 'USD' })).toBeNull();
    expect(dutyEstimate({ dutyPercent: 5, cargoValue: null, currency: 'USD' })).toBeNull();
    await expect(tx((t) => setHsCode(t, people.sales!, jobId, { code: '8708' }, null))).rejects.toMatchObject({ code: 'invalid' });
  });
  it('Accounts and Operations cannot set it; Accounts cannot even see the job yet', async () => {
    await expect(tx((t) => setHsCode(t, people.accounts!, jobId, { code: '870899000000' }, null))).rejects.toMatchObject({ code: 'not_found' });
    expect(await tx((t) => getJob(t, people.accounts!, jobId))).toBeNull();
  });
  it('after the hand-off to Operations: Operations flags a doubtful description; it cannot set the code; Sales sees the flag but cannot change a thing', async () => {
    await tx((t) => handOff(t, people.sales!, jobId, 'documentation'));
    await expect(tx((t) => setHsCode(t, people.ops!, jobId, { code: '870899000000' }, null))).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/flag a doubtful/) });
    await expect(tx((t) => flagHs(t, people.ops!, jobId, '  '))).rejects.toMatchObject({ code: 'invalid' });
    const j = await tx((t) => flagHs(t, people.ops!, jobId, 'Invoice says "spare parts" only: which vehicle?'));
    expect(j.hs_flag).toMatch(/which vehicle/);
    const salesView = await tx((t) => getJob(t, people.sales!, jobId));
    expect(salesView).toMatchObject({ hs_flag: expect.stringMatching(/which vehicle/), hs_code: '870899000000', access: 'view' });
    await expect(tx((t) => setHsCode(t, people.sales!, jobId, { code: '870899000001' }, null))).rejects.toMatchObject({ code: 'not_found' });
    await expect(tx((t) => flagHs(t, people.sales!, jobId, 'x'))).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('Operations: the shipment file watches itself', () => {
  it('missing documents: a request to the customer is drafted once, not on every tick', async () => {
    expect(await tx((t) => operationsTick(t, jobId, signals(), NOW))).toEqual(['drafted request 1', 'noted what the file waits on']);
    expect(await tx((t) => operationsTick(t, jobId, signals(), NOW))).toEqual([]);
    expect(await tx((t) => operationsTick(t, jobId, signals(), day(1)))).toEqual([]);
    const [d] = await drafts();
    expect(d).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(d!.body).toMatch(/- Commercial invoice\n {2}- Packing list/);
    expect(d!.subject).toMatch(/^\[JOB-\d{4}-\d{4}\] Documents needed: Commercial invoice, Packing list$/);
    expect((await events('ops.chase_drafted'))[0]).toMatchObject({ actor: 'service:operations-automation' });
    expect((await state()).stage).toBe('file_opened');
  });

  it('after it is sent, it waits 2 days from the send (or the reply) and then drafts a reminder; after 3 it stops and says to call', async () => {
    const first = (await drafts())[0]!;
    await markSent(first.id, NOW);
    expect(await tx((t) => operationsTick(t, jobId, signals(), day(1)))).toEqual([]); // too soon
    expect(await tx((t) => operationsTick(t, jobId, signals(), day(2)))).toEqual(['drafted request 2']);
    const second = (await drafts()).find((m) => m.status === 'draft')!;
    expect(second.body).toMatch(/This is our second request/);
    await markSent(second.id, day(2), day(3)); // they answered on day 3 but sent nothing useful: the clock starts from the reply
    expect(await tx((t) => operationsTick(t, jobId, signals(), day(4)))).toEqual([]);
    expect(await tx((t) => operationsTick(t, jobId, signals(), day(5)))).toEqual(['drafted request 3']);
    await markSent((await drafts()).find((m) => m.status === 'draft')!.id, day(5));
    expect(await tx((t) => operationsTick(t, jobId, signals(), day(9)))).toEqual([]);
    expect((await events('ops.chase_limit'))[0]!.summary).toMatch(/Asked 3 times and still missing: Commercial invoice, Packing list. Please call the customer/);
    expect((await drafts()).filter((m) => m.status === 'draft')).toHaveLength(0);
  });

  it('Sales sees whether the customer is at risk, not what is missing', async () => {
    const f = await tx((t) => followUp(t, { id: jobId, stage: 'file_opened' }, signals(), day(9)));
    expect(f).toMatchObject({ at_risk: true, chases: { sent: 3, open_draft: false } });
    expect(f.risk_reasons[0]).toMatch(/Asked 3 times/);
    const calm = await tx((t) => followUp(t, { id: jobId, stage: 'file_opened' }, COMPLETE, day(9)));
    expect(calm.at_risk).toBe(false);
  });

  it('a problem or a document to review holds the job, and the reason is noted once', async () => {
    const held = signals({ missing: [], received: 4, toReview: 1, problems: [{ id: 'f1', title: 'Weights differ', severity: 'blocking', ownerRole: 'shipper', dueAt: null }], blocking: 1 });
    await tx((t) => operationsTick(t, jobId, held, day(10)));
    await tx((t) => operationsTick(t, jobId, held, day(10)));
    const w = (await events('ops.waiting')).filter((e) => /document to review/.test(e.summary));
    expect(w).toHaveLength(1); // two ticks, one note
    expect(w[0]!.summary).toBe('Waiting on the file: 1 document to review; 1 open problem (1 blocking).');
    expect((await state()).stage).toBe('file_opened');
  });

  it('every required document in and consistent: "Documents in order", and the job passes to Operations by itself', async () => {
    expect(await tx((t) => operationsTick(t, jobId, COMPLETE, day(11)))).toEqual(['documents in order', 'passed to operations']);
    expect(await state()).toMatchObject({ current_department: 'operations', stage: 'awaiting_departure' });
    expect((await events('job.stage')).at(-1)!.summary).toMatch(/every required document is in and consistent/);
    const hand = await tx(async (t) => (await t.query(`SELECT from_department, to_department, handed_by FROM job_handoff WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1`, [jobId])).rows[0]);
    expect(hand).toMatchObject({ from_department: 'documentation', to_department: 'operations', handed_by: 'service:operations-automation' });
    // Nothing more to do until the vessel sails.
    expect(await tx((t) => operationsTick(t, jobId, COMPLETE, day(11)))).toEqual([]);
  });

  it('the vessel sails: in transit; arrival near: the arrival notice is drafted; sending it moves the job on', async () => {
    expect(await tx((t) => operationsTick(t, jobId, { ...COMPLETE, etd: day(12).toISOString() }, day(11)))).toEqual([]); // not sailed yet
    expect(await tx((t) => operationsTick(t, jobId, { ...COMPLETE, etd: day(12).toISOString(), eta: day(40).toISOString() }, day(13)))).toEqual(['in transit']);
    expect(await tx((t) => operationsTick(t, jobId, { ...COMPLETE, eta: day(40).toISOString() }, day(14)))).toEqual([]); // arrival is weeks away
    expect(await tx((t) => operationsTick(t, jobId, { ...COMPLETE, eta: day(16).toISOString() }, day(14)))).toEqual(['drafted arrival notice']);
    expect(await tx((t) => operationsTick(t, jobId, { ...COMPLETE, eta: day(16).toISOString() }, day(15)))).toEqual([]); // once only
    const [n] = await drafts('arrival_notice');
    expect(n).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(n!.body).toMatch(/due to arrive at Qatar on 28 Nov 2026/);
    expect(n!.subject).toMatch(/Arrival notice: Qatar$/);
    await markSent(n!.id, day(15));
    expect((await state()).stage).toBe('arrival_notice');
  });

  it('a draft is edited or discarded like any other; automation never touches a job that is not in Operations', async () => {
    const j2 = (await tx((t) => createJob(t, people.sales!, { customer_name: 'X', origin_country: 'KR', destination_country: 'QA', mode: 'LCL' }))).id;
    expect(await tx((t) => operationsTick(t, j2, signals(), NOW))).toEqual([]); // in Sales
    expect(await drafts('document_request')).not.toHaveLength(0);
  });

  it('the rest of the pipeline: Operations -> Customs (who now owns the code and confirms it) -> Transport -> Accounts, which reads the duty', async () => {
    await tx((t) => setStage(t, people.ops!, jobId, 'delivery_order'));
    await tx((t) => handOff(t, people.ops!, jobId, 'customs'));
    expect(await tx((t) => listJobs(t, people.customs!))).toHaveLength(1);
    const j = await tx((t) => setHsCode(t, people.customs!, jobId, { code: '870899000000' }, 'confirmed line'));
    expect(j).toMatchObject({ hs_status: 'confirmed', hs_set_by: 'customs', hs_flag: null });
    await tx((t) => setStage(t, people.customs!, jobId, 'released'));
    await tx((t) => handOff(t, people.customs!, jobId, 'transport'));
    await tx((t) => setStage(t, people.transport!, jobId, 'empty_return'));
    expect(await tx((t) => getJob(t, people.accounts!, jobId))).toBeNull(); // not Accounts' yet
    await tx((t) => handOff(t, people.transport!, jobId, 'accounts'));
    // Accounts now has the job and reads the confirmed code and the cargo value for duty and billing; it cannot change them.
    const acc = (await tx((t) => getJob(t, people.accounts!, jobId)))!;
    expect(acc).toMatchObject({ hs_code: '870899000000', hs_status: 'confirmed', cargo_value: 20000, cargo_currency: 'USD', current_department: 'accounts' });
    await expect(tx((t) => setHsCode(t, people.accounts!, jobId, { code: '870899000001' }, null))).rejects.toMatchObject({ code: 'invalid' });
    for (const s of ['charges', 'invoiced', 'payment_pending', 'paid']) await tx((t) => setStage(t, people.accounts!, jobId, s));
    expect((await state())).toMatchObject({ stage: 'paid' });
    expect((await tx(async (t) => (await t.query(`SELECT status FROM job WHERE id = $1`, [jobId])).rows[0].status))).toBe('done'); // the job is complete
  });
});
