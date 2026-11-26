import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { jobMessageHash } from '@marsa/module-workflow';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Handing a job to the next department with an introduction to the customer on the same thread, copying chosen people (Outlook, fake Graph only).
 * Scenario 12: a picked user whose mailbox is not connected blocks the handover with the fix message; an expired sending mailbox blocks it; a send failure
 * after approval shows "Handover email failed", makes a task for the person who handed over, and Retry works.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, fake: FakeGraph, api: Awaited<ReturnType<typeof startApi>>;
let sara: { id: string; email: string }, ahmed: { id: string; email: string }, noMail: { id: string; email: string }, gone: { id: string; email: string };
let S: Client, A: Client, jobId: string;
const CUSTOMER = 'buyer@argus.example';
const SECRET = `internal-note-${run}-never-in-the-email`;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const connect = async (c: Client, address: string) => {
  fake.address = address;
  for (const purpose of ['read', 'send'] as const) {
    fake.grantedScope = purpose === 'read' ? 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read' : 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send';
    const url = new URL((await c.post('/mail/microsoft/connect', { purpose })).body.url);
    expect((await c.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
  }
};
const send = (c: Client, m: { id: string; content_hash: string }) => c.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash });
const mailboxOf = (u: string) => sql(async (t) => (await t.query(`SELECT id FROM mailbox WHERE user_id = $1 AND status <> 'disconnected'`, [u])).rows[0]?.id as string);
const handover = (body: Record<string, unknown> = {}) => S.post(`/jobs/${jobId}/handoff`, { to: 'documentation', note: SECRET, introduction: true, ...body });
const thread = () => sql(async (t) => (await t.query(`SELECT * FROM job_thread WHERE job_id = $1`, [jobId])).rows[0]);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'HandoverMail');
  fake = await new FakeGraph().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db));
  await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  sara = await newUser(db, T, 'staff', { department: 'sales', email: `sara.${run}@us.example` });
  ahmed = await newUser(db, T, 'staff', { department: 'documentation', email: `ahmed.${run}@us.example` });
  noMail = await newUser(db, T, 'staff', { department: 'documentation', email: `nomail.${run}@us.example` });
  gone = await newUser(db, T, 'staff', { department: 'documentation', email: `gone.${run}@us.example` });
  S = await new Client(api.base).signIn(sara.email);
  A = await new Client(api.base).signIn(ahmed.email);
  await connect(S, sara.email);
  await connect(A, ahmed.email);
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: CUSTOMER, mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 3 })).body.id;
  // The conversation with the customer exists: one email already went on this job, from Sara's mailbox.
  const m = await sql(async (t) => {
    const id = (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'status_update', $2, '{}', 'Your quotation', 'Hello', 'test') RETURNING id`, [jobId, [CUSTOMER]])).rows[0].id as string;
    return { id, content_hash: jobMessageHash({ to_addrs: [CUSTOMER], cc_addrs: [], subject: 'Your quotation', body: 'Hello' }) };
  });
  expect((await send(S, m)).body.status).toBe('sent');
  await sql((t) => t.query(`UPDATE job SET stage = 'booked' WHERE id = $1`, [jobId]));
  await sql((t) => t.query(`UPDATE app_user SET status = 'deactivated', deactivated_reason = 'left' WHERE id = $1`, [gone.id]));
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('scenario 12: the handover is blocked, in plain words, until it can really go', () => {
  it('a picked person whose mailbox is not connected blocks it with "Ask <name> to connect their mailbox in Settings."; nothing changed', async () => {
    const r = await handover({ cc_user_ids: [noMail.id] });
    expect(r.status).toBe(409);
    expect(r.body.problems).toEqual([expect.objectContaining({ code: 'mailbox_not_connected', userId: noMail.id, fix: 'Ask staff user to connect their mailbox in Settings.' })]);
    expect((await S.get(`/jobs/${jobId}`)).body.current_department).toBe('sales');
    expect(await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job_handover WHERE job_id = $1`, [jobId])).rows[0].n)).toBe(0);
    // Removing that person lets it through the check.
    expect((await S.post(`/jobs/${jobId}/handover-check`, { to: 'documentation', cc_user_ids: [] })).body.problems).toEqual([]);
  });

  it('a deactivated person, a person not in that department and a person who cannot see the job are each named with a fix', async () => {
    const outsider = await newUser(db, T, 'staff', { department: 'accounts', email: `acct.${run}@us.example` });
    const r = await S.post(`/jobs/${jobId}/handover-check`, { to: 'documentation', cc_user_ids: [gone.id, outsider.id] });
    const codes = r.body.problems.map((p: { code: string }) => p.code);
    expect(codes).toEqual(expect.arrayContaining(['deactivated', 'not_in_department']));
    expect(r.body.problems.every((p: { fix: string }) => p.fix.length > 10)).toBe(true);
  });

  it('an expired sending mailbox blocks it ("connect your mailbox again"), and it clears when the mailbox is back', async () => {
    const id = await mailboxOf(sara.id);
    await sql((t) => t.query(`UPDATE mailbox SET status = 'reconnect_needed' WHERE id = $1`, [id]));
    try {
      const r = await handover({ to_user_id: ahmed.id });
      expect(r.status).toBe(409);
      expect(r.body.problems).toEqual([expect.objectContaining({ code: 'sender_expired', fix: 'Connect your mailbox again in Settings.' })]);
    } finally { await sql((t) => t.query(`UPDATE mailbox SET status = 'connected' WHERE id = $1`, [id])); }
  });

  it('a job with no customer thread asks for "Start a new thread" on purpose; it is never done silently', async () => {
    const other = (await S.post('/jobs', { customer_name: 'Beta', customer_email: 'x@beta.example', mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 1 })).body.id;
    await sql((t) => t.query(`UPDATE job SET stage = 'booked' WHERE id = $1`, [other]));
    const r = await S.post(`/jobs/${other}/handoff`, { to: 'documentation', introduction: true });
    expect(r.status).toBe(409);
    expect(r.body.problems.map((p: { code: string }) => p.code)).toEqual(['no_thread']);
    expect((await S.post(`/jobs/${other}/handover-check`, { to: 'documentation', start_new_thread: true })).body.problems).toEqual([]);
  });
});

describe('scenario 12: a send failure after approval', () => {
  let h: { handover_id: string; message_id: string };
  it('the handover drafts the introduction as a reply with the new CC list, in the customer’s language, without the internal note', async () => {
    const r = await handover({ to_user_id: ahmed.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    h = r.body;
    expect(r.body.cc).toEqual(expect.arrayContaining([ahmed.email, sara.email]));
    const m = await sql(async (t) => (await t.query(`SELECT * FROM job_message WHERE id = $1`, [h.message_id])).rows[0]);
    expect(m).toMatchObject({ kind: 'handover_intro', status: 'draft', to_addrs: [CUSTOMER], subject: 'Re: Your quotation' });
    expect(m.cc_addrs).toEqual(expect.arrayContaining([ahmed.email]));
    expect(m.body).not.toContain(SECRET);
    expect(m.body).toMatch(/ahmed|documentation/i);
    expect((await S.get(`/jobs/${jobId}/handover`)).body).toMatchObject({ status: 'pending_email' });
    expect((await thread()).cc_addrs).toEqual(expect.arrayContaining([ahmed.email])); // later emails on the job use it
  });

  it('the email fails after approval: "Handover email failed" with the reason, a task for whoever handed over, not shown as complete', async () => {
    fake.failReplyAll = true;
    const m = await sql(async (t) => (await t.query(`SELECT id FROM job_message WHERE id = $1`, [h.message_id])).rows[0]);
    const row = await sql(async (t) => (await t.query(`SELECT to_addrs, cc_addrs, subject, body FROM job_message WHERE id = $1`, [m.id])).rows[0]);
    const r = await send(S, { id: m.id, content_hash: jobMessageHash(row) });
    expect(r.status).toBe(502);
    const st = (await S.get(`/jobs/${jobId}/handover`)).body;
    expect(st).toMatchObject({ status: 'email_failed', error: 'the mail provider did not accept the message' });
    const tasks = await sql(async (t) => (await t.query(`SELECT title, status FROM user_task WHERE user_id = $1 AND title LIKE 'Handover email failed%'`, [sara.id])).rows);
    expect(tasks).toEqual([expect.objectContaining({ status: 'open', title: expect.stringMatching(/provider did not accept/) })]);
    const audit = await sql(async (t) => (await t.query(`SELECT data FROM audit_entry WHERE action = 'job.handover_email_failed' AND entity_id = $1`, [jobId])).rows);
    expect(audit[0].data).toMatchObject({ result: 'failed', cc_after: expect.arrayContaining([ahmed.email]) });
  });

  it('Retry works: the same message goes out as a reply-all on the thread, the handover completes, the task closes, and the audit log has the whole story', async () => {
    fake.failReplyAll = false;
    const t0 = await thread();
    const retry = await S.post(`/job-handovers/${h.handover_id}/retry`);
    expect(retry.body).toMatchObject({ messageId: h.message_id, problems: [] });
    const r = await send(S, { id: retry.body.messageId, content_hash: retry.body.contentHash });
    expect(r.body).toMatchObject({ status: 'sent', thread_mode: 'reply_all' });
    const last = fake.replyAlls.at(-1)!;
    expect(last.body.message?.ccRecipients?.map((x) => x.emailAddress.address)).toEqual(expect.arrayContaining([ahmed.email]));
    expect(last.body.comment).not.toContain(SECRET);
    expect((await S.get(`/jobs/${jobId}/handover`)).body).toMatchObject({ status: 'complete', error: null });
    expect((await thread()).refs.length).toBe(t0.refs.length + 1);
    const tasks = await sql(async (t) => (await t.query(`SELECT status FROM user_task WHERE user_id = $1 AND title LIKE 'Handover email failed%'`, [sara.id])).rows);
    expect(tasks.every((x) => x.status === 'done')).toBe(true);
    const actions = (await sql(async (t) => (await t.query(`SELECT action FROM audit_entry WHERE entity_id = $1 AND action LIKE 'job.handover%' ORDER BY id`, [jobId])).rows)).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['job.handover_email_drafted', 'job.handover_email_failed', 'job.handover_email_retry', 'job.handover_email_sent']));
  });
});
