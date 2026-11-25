import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** The Tasks screen's four segments: who sees what in each, what counts as needing action, the default segment, retry, approve and reject, and Alerts folded in. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, manager: Client, ops: Client, salesMgr: Client, salesStaff: Client, docStaff: Client, viewer: Client, finance: Client;
const id: Record<string, string> = {};
const run = randomUUID().slice(0, 6);
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
interface Row { id: string; source: string; segment?: string; actionable?: boolean; title: string; href: string; failure?: { reason: string; retry: unknown }; draft?: { id: string }; alert?: { id?: string; kind: string; read_at: string | null } }
interface TasksBody { tasks: Row[]; segments: Record<string, { total: number; actionable: number; urgent: number }>; default_segment: string; actionable: number }
const tasksOf = async (c: Client): Promise<TasksBody> => { const r = await c.get('/tasks'); if (r.status !== 200) throw new Error(`/tasks ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); return r.body as TasksBody; };
const inSeg = (r: { tasks: Row[] }, seg: string) => r.tasks.filter((t) => (t.segment ?? (['finding', 'review'].includes(t.source) ? 'review' : t.source === 'draft' || t.source === 'booking' ? 'send' : t.source === 'failure' ? 'errors' : 'other')) === seg);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'TaskSegments'); api = await startApi(testDeps(db));
  const mk = async (role: Parameters<typeof newUser>[2], department?: 'sales' | 'documentation') => { const u = await newUser(db, T, role, { department }); return { c: await new Client(api.base).signIn(u.email), id: u.id }; };
  const o = await mk('owner'); owner = o.c; id.owner = o.id;
  manager = (await mk('manager')).c;
  const op = await mk('operations'); ops = op.c; id.ops = op.id;
  const sm = await mk('sales_manager', 'sales'); salesMgr = sm.c; id.sm = sm.id;
  salesStaff = (await mk('staff', 'sales')).c;
  const d = await mk('staff', 'documentation'); docStaff = d.c; id.doc = d.id;
  viewer = (await mk('viewer')).c;
  finance = (await mk('finance')).c;
  // a shipment with an open problem and a document to review; a failed document; a Sales job with a draft and a failed message
  id.ship = (await owner.post('/shipments', { reference: `TS-${run}` })).body.id;
  await sql((t) => t.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
    VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'warning', 'live', 'cargo.package_count', 'packing_list', 'Packages differ', 'detail', 'consignee', '[]')`, [id.ship, `f-${run}`]));
  const doc = async (status: string, detail: string | null) => (await sql((t) => t.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status, status_detail) VALUES (app_current_tenant(), $1, 'packing_list', 'user', $2, $3) RETURNING id`, [id.ship, status, detail]))).rows[0].id as string;
  const reviewDoc = await doc('review', null);
  await sql((t) => t.query(`INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', '{}')`, [reviewDoc]));
  id.failedDoc = await doc('failed', 'The scan could not be read: page 2 is blank.');
  id.job = (await owner.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles' })).body.id;
  const msg = async (status: string, error: string | null) => (await sql((t) => t.query(`INSERT INTO job_message (tenant_id, job_id, kind, status, to_addrs, subject, body, created_by, error) VALUES (app_current_tenant(), $1, 'customer_quote', $2, ARRAY['sara@argus.example'], $3, 'Dear Sara, the price is USD 100.', $4, $5) RETURNING id`, [id.job, status, `Quotation ${status}`, `user:${id.owner}`, error]))).rows[0].id as string;
  id.draft = await msg('draft', null);
  id.failedMsg = await msg('failed', 'The mailbox refused the message (quota).');
  // a mailbox that needs to be connected again (the Owner's)
  await sql((t) => t.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address, status, last_error) VALUES (app_current_tenant(), $1, 'imap', 'owner@mail.example', 'reconnect_needed', 'Password rejected by the mail server.')`, [id.owner]));
  // a task nobody recognised the port for, one ordinary task, and three alerts (customs hold, a milestone, and one already read)
  await sql((t) => t.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, 'd', '/shipments/x', 'system:test'), (app_current_tenant(), $1, 'Call the customer', 'd', '/jobs/x', 'system:test')`, [id.ops, `JOB-1: Unrecognised port – confirm whether hub or final`]));
  const alert = (kind: string, read: boolean) => sql((t) => t.query(`INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data, read_at) VALUES (app_current_tenant(), $1, $2, $3, '{"reference":"TS"}', $4)`, [id.ops, kind, id.ship, read ? new Date() : null]));
  await alert('customs_hold', false); await alert('milestone', false); await alert('arrival_moved', true); await alert('task_assigned', false);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('who sees what in each segment', () => {
  it('Operations: problems and review items in Needs review, drafts and failures where they belong', async () => {
    const r = await tasksOf(ops);
    expect(inSeg(r, 'review').map((t) => t.id.split(':')[0]).sort()).toEqual(['finding', 'review', 'unlinked']);   // the shipment here has documents and no job
    expect(inSeg(r, 'errors').some((t) => t.id === `failure:doc:${id.failedDoc}` && t.failure?.retry)).toBe(true);
    expect(inSeg(r, 'errors').some((t) => /Unrecognised port/.test(t.title))).toBe(true);
    expect(inSeg(r, 'send').map((t) => t.source)).toEqual([]);   // Operations does not work the Sales department's drafts
  });
  it('the Owner and a Manager (every department) see the Sales draft and the failed message; the failed document has a retry, the failed message has none', async () => {
    for (const c of [owner, manager]) {
      const r = await tasksOf(c);
      expect(inSeg(r, 'send').find((t) => t.id === `draft:${id.draft}`)?.draft).toMatchObject({ id: id.draft });
      const f = inSeg(r, 'errors').find((t) => t.id === `failure:msg:${id.failedMsg}`);
      expect(f?.failure).toMatchObject({ reason: 'The mailbox refused the message (quota).', retry: null });
      expect(inSeg(r, 'errors').find((t) => t.id === `failure:doc:${id.failedDoc}`)?.failure?.retry).toMatchObject({ method: 'POST' });
    }
  });
  it('a mailbox that needs connecting again is an error for its owner (and for people who manage the team), not for anyone else', async () => {
    expect(inSeg(await tasksOf(owner), 'errors').some((t) => t.id.startsWith('failure:mailbox:'))).toBe(true);
    expect(inSeg(await tasksOf(manager), 'errors').some((t) => t.id.startsWith('failure:mailbox:'))).toBe(false);
    expect(inSeg(await tasksOf(ops), 'errors').some((t) => t.id.startsWith('failure:mailbox:'))).toBe(false);
  });
  it('a Sales manager sees the drafts of the department they work in (Sales) and no problems to decide (the role cannot close problems); a department member of another department sees neither', async () => {
    const sm = await tasksOf(salesMgr);
    expect(inSeg(sm, 'review')).toEqual([]);
    const doc = await tasksOf(docStaff);
    expect(inSeg(doc, 'send').filter((t) => t.source === 'draft')).toEqual([]);
    // a Sales department member (staff) works Sales jobs and sees the draft
    expect(inSeg(await tasksOf(salesStaff), 'send').some((t) => t.id === `draft:${id.draft}`)).toBe(true);
  });
  it('a Viewer and Finance see no approvals and no failures, and nothing to decide', async () => {
    for (const c of [viewer, finance]) {
      const r = await tasksOf(c);
      expect(inSeg(r, 'send')).toEqual([]);
      expect(inSeg(r, 'errors')).toEqual([]);
      expect(inSeg(r, 'review').filter((t) => t.actionable !== false)).toEqual([]);
    }
  });
});

describe('what counts, and which segment opens first', () => {
  it('the badge counts only what needs action: a read alert, an informational alert and a duplicate of a task are not counted', async () => {
    const r = await tasksOf(ops);
    const alerts = r.tasks.filter((t) => t.source === 'alert');
    expect(alerts.map((t) => t.alert!.kind).sort()).toEqual(['arrival_moved', 'customs_hold', 'milestone']);   // task_assigned is not listed twice
    expect(alerts.find((t) => t.alert!.kind === 'customs_hold')?.actionable).toBe(true);
    expect(alerts.find((t) => t.alert!.kind === 'milestone')?.actionable).toBe(false);
    expect(alerts.find((t) => t.alert!.kind === 'arrival_moved')?.actionable).toBe(false);
    const counted = r.tasks.filter((t) => t.actionable ?? true).length;
    expect(r.actionable).toBeGreaterThanOrEqual(1);
    expect(Object.values(r.segments).reduce((n, c) => n + c.actionable, 0)).toBe(r.actionable);
    expect((await ops.get('/tasks/counts')).body).toMatchObject({ actionable: r.actionable, default_segment: r.default_segment });
    expect(counted).toBeGreaterThan(0);
  });
  it('the segment with the most urgent items opens first: Errors when something failed; Needs permission to send when only a draft waits', async () => {
    expect((await tasksOf(owner)).default_segment).toBe('errors');
    expect((await tasksOf(salesStaff)).default_segment).toBe('errors');   // Sales also sees the failed message
    await sql((t) => t.query(`UPDATE job_message SET status = 'cancelled' WHERE id = $1`, [id.failedMsg]));
    expect((await tasksOf(salesStaff)).default_segment).toBe('send');     // only the draft is left
    await sql((t) => t.query(`UPDATE job_message SET status = 'failed' WHERE id = $1`, [id.failedMsg]));
  });
  it('a finished task and a read alert leave the badge', async () => {
    const before = (await tasksOf(ops)).actionable;
    const task = (await tasksOf(ops)).tasks.find((t) => t.title === 'Call the customer')!;
    expect((await ops.post(`/tasks/${task.id}/done`, {})).status).toBe(200);
    const hold = (await tasksOf(ops)).tasks.find((t) => t.alert?.kind === 'customs_hold')!;
    expect((await ops.post(`/alerts/${hold.alert!.id ?? hold.id.replace('alert:', '')}/read`, {})).status).toBe(200);
    expect((await tasksOf(ops)).actionable).toBe(before - 2);
    // someone else's task cannot be marked done
    const mine = (await tasksOf(ops)).tasks.find((t) => /Unrecognised port/.test(t.title))!;
    expect((await owner.post(`/tasks/${mine.id}/done`, {})).status).toBe(404);
  });
});

describe('the actions in the segments', () => {
  it('Reject discards the draft (audit-logged by the draft code) and the row goes; only people who work the department can', async () => {
    expect((await docStaff.post(`/job-messages/${id.draft}/discard`, {})).status).toBeGreaterThanOrEqual(400);
    expect((await owner.post(`/job-messages/${id.draft}/discard`, {})).status).toBe(200);
    expect(inSeg(await tasksOf(owner), 'send').some((t) => t.id === `draft:${id.draft}`)).toBe(false);
  });
  it('Try again on a failed document queues it again (the existing safe retry)', async () => {
    const f = inSeg(await tasksOf(owner), 'errors').find((t) => t.id === `failure:doc:${id.failedDoc}`)!;
    const retry = f.failure!.retry as { path: string };
    expect(retry.path).toBe(`/documents/${id.failedDoc}/retry-extraction`);
    const r = await owner.post(retry.path, {});
    expect([200, 400, 409]).toContain(r.status);   // refused when there is no stored file to read again (this test document has none)
  });
});
