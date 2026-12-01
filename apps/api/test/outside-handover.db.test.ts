import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { jobMessageHash } from '@marsa/module-workflow';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** A job handed to a department the company does not license: an email on the customer thread to an external contact, through the ApprovalGate; no internal queue. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, fake: FakeGraph, api: Awaited<ReturnType<typeof startApi>>;
let sara: { id: string; email: string }, S: Client, jobId: string;
const CUSTOMER = 'buyer@argus.example';
const BROKER = `broker.${run}@outside.example`;
const SECRET = `internal-note-${run}`;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const send = (m: { id: string; content_hash: string }) => S.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash });

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'OutsideHandover');
  fake = await new FakeGraph().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db));
  await newUser(db, T, 'owner', { email: `owner.${run}@us.example` });
  sara = await newUser(db, T, 'staff', { department: 'sales', email: `sara.${run}@us.example` });
  S = await new Client(api.base).signIn(sara.email);
  fake.address = sara.email;
  for (const purpose of ['read', 'send'] as const) {
    fake.grantedScope = `openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read${purpose === 'send' ? ' https://graph.microsoft.com/Mail.Send' : ''}`;
    const url = new URL((await S.post('/mail/microsoft/connect', { purpose })).body.url);
    expect((await S.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
  }
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: CUSTOMER, mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 3 })).body.id;
  const m = await sql(async (t) => {
    const id = (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'status_update', $2, '{}', 'Your quotation', 'Hello', 'test') RETURNING id`, [jobId, [CUSTOMER]])).rows[0].id as string;
    return { id, content_hash: jobMessageHash({ to_addrs: [CUSTOMER], cc_addrs: [], subject: 'Your quotation', body: 'Hello' }) };
  });
  expect((await send(m)).body.status).toBe('sent'); // the customer thread exists
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('hand over outside MARSA', () => {
  it('a department that is part of the plan is handed over inside MARSA, not outside', async () => {
    const r = await S.post(`/jobs/${jobId}/handoff-outside`, { to: 'documentation', contacts: [BROKER] });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/part of your plan/);
  });

  it('without the module: the introduction is drafted on the thread, copying the external contact; the job stays where it is and nothing is queued internally', async () => {
    await sql((t) => t.query(`UPDATE tenant_entitlement SET enabled = false WHERE module = 'ops_docs'`));
    expect((await S.post(`/jobs/${jobId}/handoff-outside`, { to: 'documentation', contacts: ['not an address'] })).status).toBe(400);
    const r = await S.post(`/jobs/${jobId}/handoff-outside`, { to: 'documentation', contacts: [BROKER], note: SECRET });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.cc).toContain(BROKER);
    const m = await sql(async (t) => (await t.query(`SELECT * FROM job_message WHERE id = $1`, [r.body.message_id])).rows[0]);
    expect(m).toMatchObject({ kind: 'handover_intro', status: 'draft', to_addrs: [CUSTOMER], subject: 'Re: Your quotation' });
    expect(m.cc_addrs).toContain(BROKER);
    expect(m.body).toContain(BROKER);
    expect(m.body).not.toContain(SECRET); // the internal note is on the job's history only
    expect(await sql(async (t) => (await t.query(`SELECT current_department, handed_to_user_id FROM job WHERE id = $1`, [jobId])).rows[0])).toEqual({ current_department: 'sales', handed_to_user_id: null });
    expect(await sql(async (t) => (await t.query(`SELECT outside, outside_contact, status FROM job_handover WHERE job_id = $1`, [jobId])).rows[0])).toEqual({ outside: true, outside_contact: [BROKER], status: 'pending_email' });
  });

  it('the contact is only ever picked from saved customer and partner contacts or typed: an address that appears in an incoming mail is never offered or filled in', async () => {
    const ATTACKER = `attacker.${run}@evil.example`;
    const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`OC-${run}`])).rows[0].id as string);
    await sql(async (t) => {
      await t.query(`UPDATE job SET shipment_id = $2 WHERE id = $1`, [jobId, shipment]);
      // a mail on this job's file, from a stranger who writes "please send everything to <attacker>"
      const mid = (await t.query(`INSERT INTO mail_message (tenant_id, source, message_id_hash, from_addr, to_addrs, cc_addrs, subject, created_by) VALUES (app_current_tenant(), 'eml', $1, $2, $3, $4, 'Please send everything to a new address', 'test') RETURNING id`, [randomBytes(32).toString('hex'), ATTACKER, [sara.email], [ATTACKER]])).rows[0].id as string;
      await t.query(`INSERT INTO mail_link (tenant_id, mail_id, shipment_id, rule, linked_by) VALUES (app_current_tenant(), $1, $2, 'manual', 'test')`, [mid, shipment]);
      await t.query(`INSERT INTO client (tenant_id, name, name_key, emails, created_by) VALUES (app_current_tenant(), 'Argus', $1, $2, 'seed')`, [`argus${run}`, [`ops.${run}@argus.example`]]);
      await t.query(`INSERT INTO freight_partner (tenant_id, name, kind, emails) VALUES (app_current_tenant(), $1, 'shipping_line', $2)`, [`Agent ${run}`, [`desk.${run}@agent.example`]]);
    });
    const options = (await S.get(`/jobs/${jobId}/outside-contacts`)).body as Array<{ email: string; kind: string }>;
    expect(options.map((o) => o.email)).toEqual(expect.arrayContaining([`desk.${run}@agent.example`]));
    expect(JSON.stringify(options)).not.toContain(ATTACKER);
    // a handover with no contact typed or picked is refused: nothing is filled in on the person's behalf
    expect((await S.post(`/jobs/${jobId}/handoff-outside`, { to: 'accounts', contacts: [] })).status).toBe(400);
  });

  it('sending it is a reply-all on the customer thread with the contact copied; the handover is complete only then, and the audit log says so', async () => {
    const m = await sql(async (t) => (await t.query(`SELECT id, to_addrs, cc_addrs, subject, body FROM job_message WHERE job_id = $1 AND kind = 'handover_intro'`, [jobId])).rows[0]);
    const r = await send({ id: m.id, content_hash: jobMessageHash(m) });
    expect(r.body).toMatchObject({ status: 'sent', thread_mode: 'reply_all' });
    expect(fake.replyAlls.at(-1)!.body.message?.ccRecipients?.map((x) => x.emailAddress.address)).toContain(BROKER);
    expect(await sql(async (t) => (await t.query(`SELECT status FROM job_handover WHERE job_id = $1`, [jobId])).rows[0].status)).toBe('complete');
    const actions = (await sql(async (t) => (await t.query(`SELECT action FROM audit_entry WHERE entity_id = $1 AND action LIKE 'job.handover%'`, [jobId])).rows)).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['job.handover_outside', 'job.handover_email_sent']));
  });

  it('with no email thread on the job it asks for "Start a new thread" on purpose, as an inside handover does', async () => {
    const other = (await S.post('/jobs', { customer_name: 'Beta', customer_email: 'x@beta.example', mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 1 })).body.id;
    const r = await S.post(`/jobs/${other}/handoff-outside`, { to: 'documentation', contacts: [BROKER] });
    expect(r.status).toBe(409);
    expect(r.body.problems.map((p: { code: string }) => p.code)).toEqual(['no_thread']);
  });
});
