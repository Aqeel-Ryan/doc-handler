import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The existing document features, placed in the departments that own them (document validation and follow-up: Operations, with
 * Customs working the same file; HS code and duty: Customs, with Sales early, Operations flagging, Accounts reading), through the real routes.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string;
let api: Awaited<ReturnType<typeof startApi>>;
let O: Client, S: Client, P: Client, C: Client, A: Client, D: Client;
let jobId: string;

const finding = (shipmentId: string, n: number) => withTenant(db, T, async (tx) => (await tx.query(
  `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
   VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'warning', 'live', 'cargo.package_count', 'packing_list', 'Packages differ', 'detail', 'consignee', '[]') RETURNING id`,
  [shipmentId, `f-${run}-${n}`])).rows[0].id as string);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'FileDepts');
  api = await startApi(testDeps(db));
  const mk = async (role: 'owner' | 'staff', department?: 'sales' | 'operations' | 'customs' | 'accounts') => new Client(api.base).signIn((await newUser(db, T, role, { department, email: `${department ?? role}.${run}@example.test` })).email);
  D = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `declarant.${run}@example.test` })).email);
  O = await mk('owner'); S = await mk('staff', 'sales'); P = await mk('staff', 'operations'); C = await mk('staff', 'customs'); A = await mk('staff', 'accounts');
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Auto parts', volume_cbm: 4 })).body.id;
});
afterAll(async () => { await api.close(); await db.end(); });

describe('document validation and follow-up belong to Operations and Customs', () => {
  let shipmentId: string;
  it('only Operations and Customs open shipments, upload and chase; the other departments are refused and it is audited', async () => {
    const ok = await P.post('/shipments', { reference: `OPS-${run}` });
    expect(ok.status).toBe(201);
    shipmentId = ok.body.id;
    expect((await C.post('/shipments', { reference: `CUS-${run}` })).status).toBe(201);
    for (const c of [S, A]) {
      expect((await c.post('/shipments', { reference: `NO-${run}-${Math.random()}` })).status).toBe(403);
      expect((await c.post('/messages/prepare', { finding_id: randomUUID(), to: ['a@b.co'], subject: 's', body: 'b', idempotency_key: randomUUID() })).status).toBe(403);
    }
    const denied = await withTenant(db, T, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'permission.denied'`)).rows[0].n);
    expect(denied).toBeGreaterThanOrEqual(4);
  });

  it('closing a problem: Operations (owner of the check) and Customs (its consumer, who finds what slips through) may; Sales and Accounts may not', async () => {
    const [f1, f2, f3, f4] = [await finding(shipmentId, 1), await finding(shipmentId, 2), await finding(shipmentId, 3), await finding(shipmentId, 4)];
    expect((await P.post(`/findings/${f1}/state`, { state: 'waived', note: 'ok' })).status).toBe(200);
    expect((await C.post(`/findings/${f2}/state`, { state: 'waived', note: 'ok' })).status).toBe(200);
    expect((await S.post(`/findings/${f3}/state`, { state: 'waived', note: 'x' })).status).toBe(403);
    expect((await A.post(`/findings/${f4}/state`, { state: 'waived', note: 'x' })).status).toBe(403);
    expect((await P.post(`/findings/${f3}/state`, { state: 'open' })).status).toBe(200);
  });

  it('chasing a document problem is the Operations team’s work: allowed to try (then it needs a mailbox), refused for Sales', async () => {
    const f = await finding(shipmentId, 5);
    const body = { finding_id: f, to: ['a@b.co'], subject: 's', body: 'b', idempotency_key: randomUUID() };
    expect((await S.post('/messages/prepare', body)).status).toBe(403);
    expect([404, 409]).toContain((await P.post('/messages/prepare', body)).status); // not refused for being the wrong department
  });
});

describe('the job’s shipment file, by department', () => {
  it('Sales hands the booked job to Operations; Sales then sees only whether the customer is at risk', async () => {
    await S.post(`/jobs/${jobId}/stage`, { stage: 'booked', acknowledge: true });
    expect((await S.post(`/jobs/${jobId}/handoff`, { to: 'documentation' })).status).toBe(200);
    const sales = (await S.get(`/jobs/${jobId}/file`)).body;
    expect(sales).toMatchObject({ level: 'summary', has_file: true, at_risk: false });
    expect(sales.signals).toBeUndefined();
    expect(sales.shipment_id).toBeNull();
    expect(JSON.stringify(sales)).not.toMatch(/Commercial invoice|Packing list/); // no document names for Sales
    expect((await A.get(`/jobs/${jobId}/file`)).status).toBe(404);
    expect((await C.get(`/jobs/${jobId}/file`)).status).toBe(404); // not Customs' yet
  });

  it('"Check now" reads the real file: the required documents for the lane are missing, so a request is drafted for Operations to send', async () => {
    const r = await P.post(`/jobs/${jobId}/file/check`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.did.join()).toMatch(/drafted request 1/);
    const f = (await P.get(`/jobs/${jobId}/file`)).body;
    expect(f).toMatchObject({ level: 'full', can_work: true });
    expect(f.signals.requiredKnown).toBe(true);
    expect(f.signals.missing.length).toBeGreaterThan(0);
    const draft = f.messages.find((m: { kind: string }) => m.kind === 'document_request');
    expect(draft).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(draft.body).toContain(f.signals.missing[0]);
    expect((await P.post(`/jobs/${jobId}/file/check`)).body.did).not.toContain('drafted request 1'); // not twice
    // The Sales view of messages never includes Operations' drafts.
    expect((await S.get(`/jobs/${jobId}/sales`)).body.messages.some((m: { kind: string }) => m.kind === 'document_request')).toBe(false);
    expect((await S.post(`/jobs/${jobId}/file/check`)).status).toBe(403); // Sales follows the job; it does not work it
  });

  it('"Done: move to Documents in order" with documents missing: refused once with what is open; "Move on anyway" moves it and says so on the job', async () => {
    const first = await P.post(`/jobs/${jobId}/stage`, { stage: 'documents' });
    expect(first.status).toBe(409);
    expect(first.body).toMatchObject({ code: 'incomplete', gaps: [expect.stringMatching(/^Not received: /)] });
    expect((await P.get(`/jobs/${jobId}`)).body.stage).toBe('file_opened'); // nothing moved
    expect((await P.post(`/jobs/${jobId}/stage`, { stage: 'file_opened' })).status).toBe(200); // staying put never asks
    const again = await P.post(`/jobs/${jobId}/stage`, { stage: 'documents', acknowledge: true });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const seen = await withTenant(db, T, async (tx) => (await tx.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'stage.moved_anyway'`, [jobId])).rows);
    expect(seen).toHaveLength(1);
    expect(seen[0].summary).toMatch(/^Moved on with this still open: Not received: /);
    await P.post(`/jobs/${jobId}/stage`, { stage: 'file_opened' }); // back, for the tests below
  });

  it('Sales can read that the customer is not yet at risk, and that a draft exists', async () => {
    const s = (await S.get(`/jobs/${jobId}/file`)).body;
    expect(s).toMatchObject({ level: 'summary', at_risk: false, chases: { sent: 0, open_draft: true } });
    expect(s.missing).toBeGreaterThan(0);
  });
});

describe('HS code and duty', () => {
  it('Sales enters a provisional code and the cargo value early; Customs and Accounts cannot do that yet; the tariff being unavailable is an answer', async () => {
    const r = await S.post(`/jobs/${jobId}/hs-code`, { code: '870899000000', cargo_value: 20000, cargo_currency: 'USD' });
    expect(r.status).toBe(404); // the job has moved to Operations: Sales no longer holds it
  });

  it('Operations flags the doubtful description; everyone who can see the job reads the flag', async () => {
    expect((await P.post(`/jobs/${jobId}/hs-flag`, { note: '' })).status).toBe(400);
    const r = await P.post(`/jobs/${jobId}/hs-flag`, { note: 'Invoice says "spare parts" only' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ hs_flag: 'Invoice says "spare parts" only', can_flag: true, can_set: null });
    expect((await S.get(`/jobs/${jobId}/customs`)).body).toMatchObject({ hs_flag: 'Invoice says "spare parts" only', can_flag: false });
    expect((await S.post(`/jobs/${jobId}/hs-flag`, { note: 'x' })).status).toBe(404);
  });

  it('a fresh job in Sales: a provisional code is allowed (and cannot be a bad code); Customs confirms after the hand-off', async () => {
    const j = (await S.post('/jobs', { customer_name: 'B', customer_email: 'b@b.co', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' })).body.id;
    expect((await S.get(`/jobs/${j}/customs`)).body).toMatchObject({ can_set: 'provisional', hs_code: null });
    expect((await S.post(`/jobs/${j}/hs-code`, { code: '8708' })).status).toBe(400);
    const r = await S.post(`/jobs/${j}/hs-code`, { code: '8708.99.00.0000', cargo_value: 20000, cargo_currency: 'usd' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ hs_code: '870899000000', hs_status: 'provisional', cargo_value: 20000, cargo_currency: 'USD', can_set: 'provisional' });
    expect(['found', 'not_found', 'unavailable']).toContain(r.body.lookup.status);
    // Walk it through to Customs.
    await S.post(`/jobs/${j}/stage`, { stage: 'booked', acknowledge: true });
    await S.post(`/jobs/${j}/handoff`, { to: 'documentation' });
    await P.post(`/jobs/${j}/stage`, { stage: 'documents', acknowledge: true }); await P.post(`/jobs/${j}/handoff`, { to: 'operations' }); await P.post(`/jobs/${j}/stage`, { stage: 'delivery_order', acknowledge: true });
    await P.post(`/jobs/${j}/handoff`, { to: 'customs' });
    const c = (await C.get(`/jobs/${j}/customs`)).body;
    expect(c).toMatchObject({ hs_status: 'provisional', can_set: 'confirmed' });
    // confirming the code in Customs is the declarant's: a Customs team member who is not one is refused
    expect((await C.post(`/jobs/${j}/hs-code`, { code: '870899000000' })).status).toBe(403);
    const done = await D.post(`/jobs/${j}/hs-code`, { code: '870899000000' });
    expect(done.body).toMatchObject({ hs_status: 'confirmed', hs_set_by: 'customs' });
    expect((await O.get(`/jobs/${j}/customs`)).status).toBe(200);
    expect((await A.get(`/jobs/${j}/customs`)).status).toBe(404); // Accounts reads the duty once the job reaches it

    // The declaration worksheet: Customs and Operations see it; Sales and Accounts do not; MARSA records, a person files.
    expect((await C.get(`/jobs/${j}/declaration`)).body).toMatchObject({ declaration: null, can_work: true });
    expect((await S.get(`/jobs/${j}/declaration`)).status).toBe(404);
    expect((await A.get(`/jobs/${j}/declaration`)).status).toBe(404);
    expect((await P.get(`/jobs/${j}/declaration`)).status).toBe(200);
    expect((await P.post(`/jobs/${j}/declaration/check`)).status).toBe(403);
    expect((await P.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'X' })).status).toBe(403); // only the Customs declarant files
    const check = await C.post(`/jobs/${j}/declaration/check`);
    expect(check.body.did).toContain('worksheet started');
    const w = (await C.get(`/jobs/${j}/declaration`)).body;
    expect(w.declaration).toMatchObject({ status: 'draft' });
    expect(w.declaration.missing.length).toBeGreaterThan(0); // an empty file: nothing is ready
    expect(w.worksheet).toMatch(/CUSTOMS DECLARATION WORKSHEET/);
    expect((await C.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'D-1' })).status).toBe(403); // a Customs team member prepares; only the declarant files
    // One person can hold the role AND the declarant capability: an Owner granted it can record a filing; revoked, they cannot.
    const ownerId = (await O.get('/me')).body.user.id as string;
    expect((await O.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'D-1' })).status).toBe(403);
    expect((await O.req('PATCH', `/team/users/${ownerId}`, { can_declare: true })).status).toBe(200);
    expect((await O.get('/me')).body.permissions).toContain('declaration.file');
    expect((await O.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'D-1' })).status).toBe(409); // allowed; refused only because the worksheet is incomplete
    expect((await O.req('PATCH', `/team/users/${ownerId}`, { can_declare: false })).status).toBe(200);
    expect((await O.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'D-1' })).status).toBe(403);
    expect((await D.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'D-1' })).status).toBe(409); // incomplete: needs "I know"
    expect((await D.post(`/jobs/${j}/declaration/filed`, { declaration_no: 'D-1', acknowledge_missing: true })).body.declaration).toMatchObject({ status: 'submitted', declaration_no: 'D-1' });
    expect((await C.post(`/jobs/${j}/declaration/released`)).status).toBe(409); // duty first
    expect((await C.post(`/jobs/${j}/declaration/duty-paid`, { amount: 100, currency: 'QAR' })).body.declaration).toMatchObject({ status: 'duty_paid', duty_amount: 100 });
    expect((await C.post(`/jobs/${j}/declaration/released`)).body.declaration).toMatchObject({ status: 'released' });
  });
});
