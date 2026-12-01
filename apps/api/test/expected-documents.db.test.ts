import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { docDeadlinesTick } from '@marsa/module-workflow';
import { addDocument } from './document-fixture.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Expected-document deadlines: "document X by (anchor) minus N hours", per company, raising a task and a DRAFT chase once; the VGM rule ships disabled. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, owner: Client, ops: Client, ownerId: string;
const run = randomUUID().slice(0, 6);
const CUTOFF = new Date('2026-12-10T12:00:00Z');
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let seq = 0;
async function ship(o: { direction?: 'import' | 'export'; cutoff?: Date | null; email?: string | null; customer?: string; assignee?: string | null } = {}) {
  const ref = `ED-${run}-${++seq}`;
  const id = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction) VALUES (app_current_tenant(), $1, $2) RETURNING id`, [ref, o.direction ?? 'export'])).rows[0].id as string);
  if (o.cutoff !== null) await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'vgm_cutoff', $2, 'Asia/Qatar')`, [id, o.cutoff ?? CUTOFF]));
  const job = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, assignee_user_id, status) VALUES (app_current_tenant(), $1, 'operations', 's', 'test', $2, $3, $4, $5, 'open') RETURNING id`, [`J-${ref}`, o.customer ?? 'Argus Trading', o.email === undefined ? 'buyer@argus.example' : o.email, id, o.assignee === undefined ? ownerId : o.assignee])).rows[0].id as string);
  return { id, ref, job };
}
const tick = (at: Date) => docDeadlinesTick(db, T, at);
const hoursBefore = (h: number) => new Date(CUTOFF.getTime() - h * 3_600_000);
const tasksFor = (ref: string) => sql(async (t) => (await t.query(`SELECT title, user_id FROM user_task WHERE link = $1`, [`/shipments/${ref}`])).rows);
const drafts = (job: string) => sql(async (t) => (await t.query(`SELECT kind, status, to_addrs, subject, body FROM job_message WHERE job_id = $1`, [job])).rows);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'ExpectedDocs');
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner'); ownerId = o.id; owner = await new Client(api.base).signIn(o.email);
  ops = await new Client(api.base).signIn((await newUser(db, T, 'operations')).email);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('the rule, and the VGM example that ships disabled', () => {
  it('the company sees the VGM example, disabled; only an Owner or Manager can see or change rules', async () => {
    const r = (await owner.get('/doc-deadlines')).body as Array<{ id: string; name: string; doc_type: string; anchor_kind: string; hours_before: number; enabled: boolean; example: boolean }>;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ doc_type: 'vgm_declaration', anchor_kind: 'vgm_cutoff', hours_before: 24, enabled: false, example: true });
    expect((await owner.get('/doc-deadlines')).body).toHaveLength(1);                // listing again does not add a second example
    expect((await ops.get('/doc-deadlines')).status).toBe(403);
    expect((await ops.post('/doc-deadlines', { name: 'x', doc_type: 'cmr', anchor_kind: 'etd', hours_before: 1 })).status).toBe(403);
  });
  it('nothing is raised while the rule is disabled', async () => {
    const s = await ship();
    expect(await tick(hoursBefore(30))).toEqual([]);
    expect(await tasksFor(s.id)).toEqual([]);
  });
  it('rules are checked: a document type MARSA reads, a real anchor (or milestone:<kind>), hours from 0 to 2160', async () => {
    const bad = (o: object) => owner.post('/doc-deadlines', { name: 'a rule', doc_type: 'cmr', anchor_kind: 'etd', hours_before: 1, ...o });
    expect((await bad({ doc_type: 'passport' })).status).toBe(400);
    expect((await bad({ anchor_kind: 'whenever' })).status).toBe(400);
    expect((await bad({ hours_before: -1 })).status).toBe(400);
    expect((await bad({ hours_before: 5000 })).status).toBe(400);
    expect((await bad({ name: '' })).status).toBe(400);
    expect((await bad({ extra: 1 })).status).toBe(400);
    expect((await bad({ anchor_kind: 'milestone:gate_in' })).status).toBe(200);
  });
});

describe('when it is switched on', () => {
  let ruleId: string;
  beforeAll(async () => {
    ruleId = ((await owner.get('/doc-deadlines')).body as Array<{ id: string; example: boolean }>).find((r) => r.example)!.id;
    expect((await owner.post(`/doc-deadlines/${ruleId}`, { enabled: true })).status).toBe(200);
  });
  it('a missing VGM inside the window raises a task for the job\'s owner and drafts a chase to the customer, once; nothing is sent', async () => {
    const s = await ship();
    expect(await tick(hoursBefore(25))).not.toContainEqual(expect.objectContaining({ shipment: s.ref }));       // 25 hours before: too early
    const r = await tick(hoursBefore(23));
    expect(r).toContainEqual({ rule: expect.stringContaining('VGM'), shipment: s.ref, drafted: true });
    const t = await tasksFor(s.id);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ user_id: ownerId, title: expect.stringMatching(/VGM declaration is expected on .* and is not there\. A chase to the customer is drafted/) });
    expect(await drafts(s.job)).toEqual([{ kind: 'document_request', status: 'draft', to_addrs: ['buyer@argus.example'], subject: expect.stringContaining('VGM declaration'), body: expect.stringContaining(s.ref) }]);
    await tick(hoursBefore(10));                                                                                  // later: not again
    expect(await tasksFor(s.id)).toHaveLength(1);
    expect(await drafts(s.job)).toHaveLength(1);
  });
  it('the document being on the shipment, the wrong direction, no anchor, or an old file raise nothing', async () => {
    const has = await ship(); await addDocument(db, T, has.id, 'vgm_declaration', { 'refs.booking_no': ['BK-1', 'reference'] });
    const imp = await ship({ direction: 'import' });
    const none = await ship({ cutoff: null });
    const old = await ship({ cutoff: new Date(CUTOFF.getTime() - 20 * 86_400_000) });
    await tick(hoursBefore(23));
    for (const x of [has, imp, none, old]) expect(await tasksFor(x.id), x.ref).toEqual([]);
  });
  it('a rejected VGM does not count as received; no customer email means a task only, and says so; an Arabic customer is written to in Arabic', async () => {
    const rej = await ship(); await addDocument(db, T, rej.id, 'vgm_declaration', { 'refs.booking_no': ['BK-2', 'reference'] }, 'rejected');
    const noMail = await ship({ email: null });
    const ar = await ship({ customer: 'شركة الواحة للتجارة' });
    await tick(hoursBefore(20));
    expect(await tasksFor(rej.id)).toHaveLength(1);
    expect((await tasksFor(noMail.id))[0]!.title).toMatch(/There is no customer email on file to chase/);
    expect(await drafts(noMail.job)).toEqual([]);
    expect((await drafts(ar.job))[0]).toMatchObject({ subject: expect.stringMatching(/^مطلوب مستند:/), body: expect.stringContaining('نحتاج إلى') });
  });
  it('with no job owner the Owners, Managers and Operations are given the task; a rule without chase drafts nothing', async () => {
    const orphan = await ship({ assignee: null });
    const rid = (await owner.post('/doc-deadlines', { name: 'No chase', doc_type: 'cmr', anchor_kind: 'etd', hours_before: 0, chase: false })).body.id as string;
    await owner.post(`/doc-deadlines/${rid}`, { enabled: true });
    const s2 = await ship({ cutoff: null });
    await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'etd', $2, 'UTC')`, [s2.id, hoursBefore(2)]));
    await tick(hoursBefore(20)); await tick(CUTOFF);                              // the second is after the ETD the no-chase rule waits for
    expect((await tasksFor(orphan.id)).length).toBeGreaterThanOrEqual(2);
    expect((await tasksFor(s2.id)).length).toBeGreaterThan(0);
    expect(await drafts(s2.job)).toEqual([]);
  });
  it('a milestone can be the anchor: the document is expected N hours before the time it was recorded', async () => {
    const rid = (await owner.post('/doc-deadlines', { name: 'POD by gate-in', doc_type: 'proof_of_delivery', anchor_kind: 'milestone:gate_in', hours_before: 0 })).body.id as string;
    await owner.post(`/doc-deadlines/${rid}`, { enabled: true });
    const s = await ship({ cutoff: null });
    await sql((t) => t.query(`INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, source, recorded_by) VALUES (app_current_tenant(), $1, 'gate_in', $2, 'manual', 'test')`, [s.id, hoursBefore(1)]));
    await tick(CUTOFF);
    expect((await tasksFor(s.id))[0]!.title).toMatch(/Proof of delivery is expected on/);
  });
  it('disabling a rule stops it; the hits stay on record', async () => {
    expect((await owner.post(`/doc-deadlines/${ruleId}`, { enabled: false })).status).toBe(200);
    const s = await ship(); await tick(hoursBefore(20));
    expect((await tasksFor(s.id)).filter((x) => /VGM/.test(x.title))).toEqual([]);
    expect(((await owner.get('/doc-deadlines')).body as Array<{ id: string; hits: number }>).find((r) => r.id === ruleId)!.hits).toBeGreaterThan(0);
  });
});
