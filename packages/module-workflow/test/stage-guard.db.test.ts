import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { createJob, gapsBeforeMoving, getJob, handOff, operationsTick, setStage, type Actor, type FileSignalsLike } from '../src/index.ts';

loadEnv();
let db: Db;
let T: string;
const people: Record<string, Actor> = {};
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let jobId: string;

const signals = (o: Partial<FileSignalsLike> = {}): FileSignalsLike => ({
  requiredKnown: true, received: 4, total: 4, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null,
  documents: [{ label: 'Bill of lading', state: 'complete' }], facts: {}, containers: [], ...o,
});
const SAME = { 'routing.pod': 'Hamad Port QAHMD', 'cargo.goods_description': 'Porcelain floor tiles', 'cargo.gross_weight_kg': '50,400.00 kg' };
const OTHER = { 'routing.pod': 'Jebel Ali AEJEA', 'cargo.goods_description': 'Galvanised steel scaffolding couplers', 'cargo.gross_weight_kg': '27,800.00 kg' };
const gaps = async (to: string, s: FileSignalsLike | null) => tx(async (t) => gapsBeforeMoving(t, (await getJob(t, people.ops!, jobId))! as never, to, s, NOW));
const state = async () => tx(async (t) => (await t.query(`SELECT stage, current_department FROM job WHERE id = $1`, [jobId])).rows[0]);

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  for (const d of ['sales', 'operations'] as Department[]) {
    const id: string = await tx((t) => createUser(t, { email: `${d}.${randomUUID().slice(0, 6)}@noor.test`, displayName: d, role: 'staff', department: d, password: 'a-long-password-1' }, 'test'));
    people[d === 'operations' ? 'ops' : d] = { label: `user:${id}`, userId: id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] };
  }
  jobId = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Khalid', customer_email: 'k@client.test', direction: 'import', mode: 'FCL', origin_country: 'CN', origin_port: 'Ningbo', destination_country: 'QA', destination_port: 'Hamad', commodity: 'Porcelain floor tiles 600 x 600 mm', container_count: 2, container_type: '40HC', weight_kg: 52000, incoterm: 'FOB' }, { now: NOW }))).id;
  await tx((t) => setStage(t, people.sales!, jobId, 'booked'));
  await tx((t) => handOff(t, people.sales!, jobId, 'documentation'));
});
afterAll(async () => db.end());

describe('"Done" says what is still open for the step being left', () => {
  it('documentation: missing documents, documents to review, problems, no file', async () => {
    expect(await gaps('documents', null)).toEqual(['The shipment file is not open yet.']);
    const g = await gaps('documents', signals({ received: 2, missing: ['Packing list', 'Bill of lading'], toReview: 2, problems: [{ id: 'p', title: 'x', severity: 'warning', ownerRole: 'ops', dueAt: null }], facts: SAME }));
    expect(g).toEqual(['Not received: Packing list, Bill of lading.', '2 documents are still to be reviewed.', '1 open problem on the documents.']);
  });
  it('documents for another consignment than the job are named, with what each side says', async () => {
    const g = await gaps('documents', signals({ facts: OTHER }));
    expect(g.join(' ')).toMatch(/The documents do not match the job\. Destination: the documents say Jebel Ali AEJEA, the job says Hamad, QA\./);
    expect(g.join(' ')).toMatch(/Gross weight: the documents say 27,800 kg, the job says 52,000 kg/);
    expect(g.join(' ')).toMatch(/Goods:/);
  });
  it('nothing open: no gaps; a step back never asks', async () => {
    expect(await gaps('documents', signals({ facts: SAME }))).toEqual([]);
    expect(await gaps('file_opened', signals({ missing: ['x'], facts: OTHER }))).toEqual([]);
  });
});

describe('the file does not call itself in order, nor pass the job on, while the documents differ from the job', () => {
  it('different documents: nothing moves and the reason is written down; matching documents: it moves by itself', async () => {
    const did = await tx((t) => operationsTick(t, jobId, signals({ facts: OTHER }), NOW));
    expect(did).toEqual(['noted what the file waits on']);
    expect(await state()).toMatchObject({ stage: 'file_opened', current_department: 'documentation' });
    const note = (await tx(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'ops.waiting'`, [jobId])).rows[0]));
    expect(note.summary).toMatch(/the documents differ from the job \(Destination: the documents say Jebel Ali AEJEA/);
    expect(await tx((t) => operationsTick(t, jobId, signals({ facts: SAME }), NOW))).toEqual(['documents in order', 'passed to operations']);
    expect(await state()).toMatchObject({ current_department: 'operations', stage: 'awaiting_departure' });
  });
});

describe('operations: leaving a step the vessel has not finished', () => {
  it('"in transit" with no departure recorded and no sailing date gone by is flagged; a sailing date in the past is enough', async () => {
    expect((await gaps('in_transit', signals())).join(' ')).toMatch(/No departure is recorded/);
    expect(await gaps('in_transit', signals({ etd: '2026-10-01T00:00:00Z' }))).toEqual([]);
  });
});
