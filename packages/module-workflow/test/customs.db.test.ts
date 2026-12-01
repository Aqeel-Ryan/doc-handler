import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  createJob, customsTick, getDeclaration, getJob, handOff, listCharges, recordDutyPaid, recordInspection, recordReleased, recordSubmitted, setDutyPaidAt, setHsCode, setStage, tariffInfoOf, worksheetText, DUTY_PAID_AT_MISSING,
  type Actor, type FileSignalsLike, type TariffInfo,
} from '../src/index.ts';

loadEnv();
let db: Db;
let T: string;
let jobId: string;
const people: Record<string, Actor> = {};
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const events = (kind: string) => tx(async (t) => (await t.query(`SELECT summary, actor FROM job_event WHERE job_id = $1 AND kind = $2 ORDER BY created_at`, [jobId, kind])).rows);
const stage = () => tx(async (t) => (await t.query(`SELECT stage FROM job WHERE id = $1`, [jobId])).rows[0].stage as string);

const DOCS = [{ label: 'Commercial invoice', state: 'complete' }, { label: 'Packing list', state: 'complete' }, { label: 'Bill of lading', state: 'complete' }, { label: 'Certificate of origin', state: 'complete' }];
const FACTS = {
  'parties.consignee_name': 'ARGUS MIDDLE EAST W.L.L', 'parties.consignee_cr_no': '123456', 'parties.shipper_name': 'KAPAS CO LTD', 'refs.bl_no': 'GLBL12345', 'routing.vessel': 'MSC ANNA', 'routing.voyage': '045W',
  'cargo.goods_description': 'Brake pads', 'cargo.gross_weight_kg': '1200', 'cargo.package_count': '40', 'cargo.package_type': 'cartons', 'commercial.total_amount': '20,000.00', 'commercial.currency': 'USD',
  'commercial.country_of_origin': 'KR', 'commercial.incoterm': 'FOB',
};
const sig = (o: Partial<FileSignalsLike> = {}): FileSignalsLike => ({ requiredKnown: true, received: 4, total: 4, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: DOCS, facts: FACTS, containers: ['MSCU1234567'], lastFreeDay: null, ...o });
const TARIFF: TariffInfo = { found: true, dutyPercent: 5, prohibited: false, special: false, description: 'Brake pads' };

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  for (const d of ['sales', 'operations', 'customs'] as Department[]) {
    const id: string = await tx((t) => createUser(t, { email: `${d}.${randomUUID().slice(0, 6)}@noor.test`, displayName: d, role: 'staff', department: d, password: 'a-long-password-1' }, 'test'));
    people[d] = { label: `user:${id}`, userId: id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] };
  }
  jobId = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Brake pads' }))).id;
  await tx((t) => setHsCode(t, people.sales!, jobId, { code: '870830000000' }, null));
  await tx((t) => setStage(t, people.sales!, jobId, 'booked'));
  await tx((t) => handOff(t, people.sales!, jobId, 'documentation'));
  await tx((t) => setStage(t, people.operations!, jobId, 'documents'));
  await tx((t) => handOff(t, people.operations!, jobId, 'operations'));
  await tx((t) => setStage(t, people.operations!, jobId, 'delivery_order'));
  await tx((t) => handOff(t, people.operations!, jobId, 'customs'));
});
afterAll(async () => db.end());

describe('the declaration worksheet is assembled and checked', () => {
  it('it starts from the shipment file and says what is missing (the HS code is only provisional)', async () => {
    expect(await tx((t) => customsTick(t, jobId, sig(), TARIFF, NOW))).toEqual(['worksheet started', 'noted what the declaration waits on']);
    const d = (await tx((t) => getDeclaration(t, jobId)))!;
    expect(d.status).toBe('draft');
    // where the duty is paid is a decision Customs records, with no default: an import worksheet waits on it too
    expect(d.missing).toEqual(['HS code confirmed by Customs (it is provisional)', DUTY_PAID_AT_MISSING]);
    expect(d.data).toMatchObject({ importer: 'ARGUS MIDDLE EAST W.L.L', bl_no: 'GLBL12345', gross_weight_kg: '1200', invoice_value: '20,000.00', invoice_currency: 'USD', duty_percent: 5, duty_estimate: 1000, duty_currency: 'USD', containers: ['MSCU1234567'] });
    expect((await events('customs.waiting'))[0]).toMatchObject({ actor: 'service:customs-automation' });
  });

  it('looking again says nothing new', async () => {
    expect(await tx((t) => customsTick(t, jobId, sig(), TARIFF, NOW))).toEqual([]);
    expect(await events('customs.waiting')).toHaveLength(1);
  });

  it('what is missing on the documents shows up: a missing certificate, a blocking problem, no weight', async () => {
    const bad = sig({ documents: DOCS.map((d) => (d.label === 'Certificate of origin' ? { ...d, state: 'missing' } : d)), blocking: 1, facts: { ...FACTS, 'cargo.gross_weight_kg': null } });
    await tx((t) => customsTick(t, jobId, bad, TARIFF, NOW));
    const d = (await tx((t) => getDeclaration(t, jobId)))!;
    expect(d.missing).toEqual(expect.arrayContaining(['Gross weight', 'Certificate of origin not received', '1 blocking problem on the documents']));
  });

  it('a prohibited tariff line blocks it; special goods only warn; an unknown code is flagged', async () => {
    await tx((t) => customsTick(t, jobId, sig(), { ...TARIFF, prohibited: true }, NOW));
    expect((await tx((t) => getDeclaration(t, jobId)))!.missing.join()).toMatch(/PROHIBITED/);
    await tx((t) => customsTick(t, jobId, sig(), { ...TARIFF, special: true }, NOW));
    expect((await tx((t) => getDeclaration(t, jobId)))!.warnings.join()).toMatch(/Special goods/);
    await tx((t) => customsTick(t, jobId, sig(), tariffInfoOf({ status: 'not_found' }), NOW));
    expect((await tx((t) => getDeclaration(t, jobId)))!.missing.join()).toMatch(/not found in the tariff/);
  });

  it('Customs confirms the HS code; the worksheet is then complete and "ready to file", with the duty estimate; the CR number is only a warning', async () => {
    await tx((t) => setHsCode(t, people.customs!, jobId, { code: '870830000000' }, 'Brake pads, duty 5%'));
    await tx((t) => setDutyPaidAt(t, people.customs!, jobId, 'destination'));
    await tx((t) => customsTick(t, jobId, sig({ facts: { ...FACTS, 'parties.consignee_cr_no': null } }), TARIFF, NOW));
    const d = (await tx((t) => getDeclaration(t, jobId)))!;
    expect(d).toMatchObject({ status: 'ready', missing: [] });
    expect(d.warnings.join()).toMatch(/registration number/);
    expect((await events('customs.ready'))[0]!.summary).toMatch(/complete and ready to file\. Duty estimate USD 1000\. Check first: Importer registration number/);
    expect((await tx((t) => getJob(t, people.customs!, jobId)))!.stage).toBe('declaration_prep'); // a person files it: it never moves by itself
    const text = worksheetText('JOB-X', d.data);
    expect(text).toMatch(/Importer\s+ARGUS MIDDLE EAST W.L.L/);
    expect(text).toMatch(/HS code\s+8708.30.00.0000 \(confirmed\)/);
    expect(text).toMatch(/Duty \(estimate\)\s+USD 1000/);
  });
});

describe('a person files, and records what happened', () => {
  it('only a person in Customs records it; the number is needed', async () => {
    await expect(tx((t) => recordSubmitted(t, people.operations!, jobId, { declarationNo: 'D-1' }))).rejects.toMatchObject({ code: 'not_found' });
    await expect(tx((t) => recordSubmitted(t, people.customs!, jobId, { declarationNo: '  ' }))).rejects.toMatchObject({ code: 'invalid' });
  });

  it('an incomplete worksheet needs the person to say they know; a complete one does not', async () => {
    await tx((t) => customsTick(t, jobId, sig({ facts: { ...FACTS, 'cargo.package_count': null } }), TARIFF, NOW));
    await expect(tx((t) => recordSubmitted(t, people.customs!, jobId, { declarationNo: 'D-1' }))).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/Number of packages/) });
    await tx((t) => customsTick(t, jobId, sig(), TARIFF, NOW));
    await tx((t) => recordSubmitted(t, people.customs!, jobId, { declarationNo: 'QA-2026-77881' }));
    expect(await stage()).toBe('submitted');
    expect(await tx((t) => getDeclaration(t, jobId))).toMatchObject({ status: 'submitted', declaration_no: 'QA-2026-77881', submitted_by: people.customs!.label });
    await expect(tx((t) => recordSubmitted(t, people.customs!, jobId, { declarationNo: 'again' }))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('once filed, the worksheet is frozen as it was filed', async () => {
    await tx((t) => customsTick(t, jobId, sig({ facts: { ...FACTS, 'refs.bl_no': 'CHANGED' } }), TARIFF, NOW));
    expect((await tx((t) => getDeclaration(t, jobId)))!.data.bl_no).toBe('GLBL12345');
  });

  it('an inspection is noted; duty is paid, which becomes the two charges Accounts needs; recording it twice adds nothing', async () => {
    await expect(tx((t) => recordDutyPaid(t, people.customs!, jobId, { amount: -1, currency: 'USD' }))).rejects.toMatchObject({ code: 'invalid' });
    await tx((t) => recordInspection(t, people.customs!, jobId, 'Customs asked to open one carton'));
    expect(await stage()).toBe('inspection');
    await tx((t) => recordDutyPaid(t, people.customs!, jobId, { amount: 3640, currency: 'qar', receiptRef: 'RCPT-9' }));
    expect(await stage()).toBe('duty_paid');
    const charges = await tx((t) => listCharges(t, jobId));
    expect(charges.map((c) => [c.kind, c.direction, c.amount, c.currency, c.counterparty])).toEqual([['duty', 'payable', 3640, 'QAR', 'Customs authority'], ['duty', 'receivable', 3640, 'QAR', 'Argus']]);
    await expect(tx((t) => recordDutyPaid(t, people.customs!, jobId, { amount: 3640, currency: 'QAR' }))).rejects.toMatchObject({ code: 'conflict' });
    expect(await tx((t) => listCharges(t, jobId))).toHaveLength(2);
  });

  it('release needs the duty first; then Customs hands the job on', async () => {
    await tx((t) => recordReleased(t, people.customs!, jobId));
    expect(await stage()).toBe('released');
    expect(await tx((t) => getDeclaration(t, jobId))).toMatchObject({ status: 'released' });
    await tx((t) => handOff(t, people.customs!, jobId, 'transport'));
    expect(await stage()).toBe('planning');
  });
});

describe('the free time and the other ways through', () => {
  it('the last free day is warned about as it nears and once it has passed', async () => {
    const j = (await tx((t) => createJob(t, people.sales!, { customer_name: 'B', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' }))).id;
    await tx((t) => setStage(t, people.sales!, j, 'booked'));
    await tx((t) => handOff(t, people.sales!, j, 'documentation'));
    await tx((t) => setStage(t, people.operations!, j, 'documents'));
    await tx((t) => handOff(t, people.operations!, j, 'operations'));
    await tx((t) => setStage(t, people.operations!, j, 'delivery_order'));
    await tx((t) => handOff(t, people.operations!, j, 'customs'));
    const lfd = new Date(NOW.getTime() + 2 * 86_400_000).toISOString();
    await tx((t) => customsTick(t, j, sig({ lastFreeDay: lfd }), TARIFF, NOW));
    const ev = (kind: string) => tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = $2`, [j, kind])).rows);
    expect((await ev('customs.free_time'))[0]!.summary).toMatch(/last free day is 14 Nov 2026 \(2 days left\)/);
    await tx((t) => customsTick(t, j, sig({ lastFreeDay: lfd }), TARIFF, NOW));
    expect(await ev('customs.free_time')).toHaveLength(1);
    await tx((t) => customsTick(t, j, sig({ lastFreeDay: lfd }), TARIFF, new Date(NOW.getTime() + 4 * 86_400_000)));
    expect((await ev('customs.free_time')).at(-1)!.summary).toMatch(/has passed: port storage charges are running/);
  });

  it('zero duty is a valid answer and makes no charge; an unreadable tariff does not stop the worksheet', async () => {
    const j = (await tx((t) => createJob(t, people.sales!, { customer_name: 'C', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' }))).id;
    await tx((t) => setStage(t, people.sales!, j, 'booked'));
    await tx((t) => handOff(t, people.sales!, j, 'documentation'));
    await tx((t) => setStage(t, people.operations!, j, 'documents'));
    await tx((t) => handOff(t, people.operations!, j, 'operations'));
    await tx((t) => setStage(t, people.operations!, j, 'delivery_order'));
    await tx((t) => handOff(t, people.operations!, j, 'customs'));
    await tx((t) => setHsCode(t, people.customs!, j, { code: '870830000000' }, null));
    await tx((t) => setDutyPaidAt(t, people.customs!, j, 'first_gcc_entry'));
    expect(tariffInfoOf({ status: 'unavailable' })).toBeNull();
    await tx((t) => customsTick(t, j, sig(), null, NOW));
    expect((await tx((t) => getDeclaration(t, j)))!.status).toBe('ready');
    await tx((t) => recordSubmitted(t, people.customs!, j, { declarationNo: 'Z-1' }));
    await tx((t) => recordDutyPaid(t, people.customs!, j, { amount: 0, currency: 'QAR' }));
    expect(await tx((t) => listCharges(t, j))).toEqual([]);
  });
});
