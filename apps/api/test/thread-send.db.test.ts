import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { textOfHtml } from '@marsa/mail';
import { jobMessageHash } from '@marsa/module-workflow';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Thread continuity on Outlook (fake Graph only). The first email to the customer starts the job's thread; later emails are native reply-alls inside it, also from another
 * person's mailbox after the job changed hands; a mailbox that does not hold the thread is stopped, and a new thread starts only when a person says so.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, fake: FakeGraph, api: Awaited<ReturnType<typeof startApi>>;
let sara: { id: string; email: string }, omar: { id: string; email: string };
let S: Client, O: Client;
let jobId: string;
const CUSTOMER = 'sara@argus.example';
const CC = [`ahmed.${run}@docs.example`];

const connect = async (c: Client, address: string) => {
  fake.address = address;
  fake.grantedScope += ' https://graph.microsoft.com/Mail.Send';
  const url = new URL((await c.post('/mail/microsoft/connect', { purpose: 'send' })).body.url);
  expect((await c.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
};
const kinds = ['status_update', 'enquiry_clarification', 'payment_reminder', 'delivery_request', 'invoice'] as const;
let n = 0;
const draft = (cc: string[] = [], language: string | null = null) => withTenant(db, T, async (tx) => {
  const subject = `Update ${++n}`, body = language === 'ar' ? `السيد/السيدة الفاضل،\n\nنص ${n}\n\nمع أطيب التحيات` : `Body ${n}`;
  const id = (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by, language) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'test', $7) RETURNING id`,
    [jobId, kinds[n % kinds.length], [CUSTOMER], cc, subject, body, language])).rows[0].id as string;
  return { id, content_hash: jobMessageHash({ to_addrs: [CUSTOMER], cc_addrs: cc, subject, body }) };
});
const send = (c: Client, m: { id: string; content_hash: string }, extra: Record<string, unknown> = {}) => c.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash, ...extra });
const thread = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM job_thread WHERE job_id = $1`, [jobId])).rows[0]);
const row = (id: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT status, thread_mode, thread_note, rfc_message_id FROM job_message WHERE id = $1`, [id])).rows[0]);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'ThreadSend');
  fake = await new FakeGraph().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db));
  await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  sara = await newUser(db, T, 'staff', { department: 'sales', email: `sara.${run}@us.example` });
  omar = await newUser(db, T, 'staff', { department: 'sales', email: `omar.${run}@us.example` });
  S = await new Client(api.base).signIn(sara.email);
  O = await new Client(api.base).signIn(omar.email);
  await connect(S, sara.email);
  await connect(O, omar.email);
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: CUSTOMER, mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 3 })).body.id;
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('Outlook thread continuity', () => {
  it('the first email to the customer starts the thread, from the sender’s mailbox, and records it', async () => {
    expect(await thread()).toBeUndefined();
    const m = await draft();
    expect((await send(S, m)).body).toMatchObject({ status: 'sent', thread_mode: 'new' });
    expect(fake.sent).toHaveLength(1);
    const t = await thread();
    expect(t).toMatchObject({ latest_message_id: fake.sent[0]!.internetMessageId, refs: [fake.sent[0]!.internetMessageId], provider: 'microsoft' });
    expect(t.owner_user_id).toBe(sara.id);
    expect((await row(m.id)).thread_mode).toBe('new');
  });

  it('the next email is Outlook’s native reply-all on the latest message, not a new message, with the stored CC list', async () => {
    const sentBefore = fake.sent.length;
    const m = await draft(CC);
    expect((await send(S, m)).body).toMatchObject({ status: 'sent', thread_mode: 'reply_all' });
    expect(fake.sent).toHaveLength(sentBefore); // no sendMail: the thread was not restarted
    expect(fake.replyAlls).toHaveLength(1);
    const r = fake.replyAlls[0]!;
    expect(r.to).toBe(fake.messages.find((x) => x.internetMessageId === fake.sent[0]!.internetMessageId)!.id);
    expect(r.body.comment).toBe(`Body ${n}`);
    expect(r.body.message?.toRecipients?.map((x) => x.emailAddress.address)).toEqual([CUSTOMER]);
    // The handover depends on this: people who were NOT on the original message are added by the reply-all itself (override of ccRecipients; only Mail.Send is used).
    expect(fake.messages.find((x) => x.id === r.to)!.raw).not.toContain(CC[0]!);
    expect(r.body.message?.ccRecipients?.map((x) => x.emailAddress.address)).toEqual(CC);
    expect(r.body.message).not.toHaveProperty('body'); // Graph refuses comment and body together; only the comment is used
    expect((await row(m.id)).thread_mode).toBe('reply_all');
    expect(fake.forbiddenWrites().map((x) => x.path.replace(/\/messages\/[^/]+\//, '/messages/{id}/'))).toEqual(['/v1.0/me/sendMail', '/v1.0/me/messages/{id}/replyAll']);
  });

  it('an Arabic reply goes through the same reply-all as HTML (message.body, contentType html, no comment), carrying the approved text; an English one stays a plain comment', async () => {
    const before = fake.replyAlls.length;
    const m = await draft(CC, 'ar');
    expect((await send(S, m)).body).toMatchObject({ status: 'sent', thread_mode: 'reply_all' });
    expect(fake.replyAlls).toHaveLength(before + 1);
    const r = fake.replyAlls.at(-1)!;
    expect(r.body).not.toHaveProperty('comment'); // Graph refuses comment and body together
    expect(r.body.message?.body?.contentType).toBe('html');
    expect(r.body.message?.body?.content).toContain('dir="rtl"');
    expect(textOfHtml(r.body.message!.body!.content)).toContain(`نص ${n}`);
    expect(r.body.message?.toRecipients?.map((x) => x.emailAddress.address)).toEqual([CUSTOMER]);
    expect(r.body.message?.ccRecipients?.map((x) => x.emailAddress.address)).toEqual(CC);
    const en = await draft(CC);
    expect((await send(S, en)).body).toMatchObject({ status: 'sent' });
    expect(fake.replyAlls.at(-1)!.body).toMatchObject({ comment: `Body ${n}` });
    expect(fake.replyAlls.at(-1)!.body.message).not.toHaveProperty('body');
    fake.replyAlls.length = before; // the next test counts from the first two
  });

  it('after the job changes owner the new owner replies INSIDE the same conversation (their mailbox holds it)', async () => {
    const before = await thread();
    const m = await draft(CC);
    const r = await send(O, m);
    expect(r.body).toMatchObject({ status: 'sent', thread_mode: 'reply_all' });
    expect(fake.replyAlls).toHaveLength(2);
    expect(fake.replyAlls[1]!.conversationId).toBe(fake.replyAlls[0]!.conversationId);
    const t = await thread();
    expect(t.owner_user_id).toBe(omar.id); // the thread now lives in the new owner's mailbox too
    expect(t.refs.slice(0, before.refs.length)).toEqual(before.refs); // the chain grew; the earlier ids are intact
    expect(t.refs.length).toBe(before.refs.length + 1);
  });

  it('a mailbox that does not hold the thread is stopped with a plain message: no new thread is started by itself', async () => {
    const held = fake.messages.splice(0, fake.messages.length); // this mailbox has none of the conversation
    try {
      const sent = fake.sent.length, replies = fake.replyAlls.length;
      const m = await draft();
      const r = await send(S, m); // the thread is now in Omar's mailbox; Sara's holds nothing of it
      expect(r.status).toBe(409);
      expect(r.body.message).toMatch(/does not hold the conversation|not recorded/);
      expect(fake.sent).toHaveLength(sent);
      expect(fake.replyAlls).toHaveLength(replies);
      expect((await row(m.id)).status).toBe('draft'); // nothing was claimed: it can still be sent
      // A person may start a new thread on purpose.
      const on = await send(S, m, { start_new_thread: true });
      expect(on.body).toMatchObject({ status: 'sent', thread_mode: 'new' });
      expect(fake.sent).toHaveLength(sent + 1);
      expect((await row(m.id)).thread_mode).toBe('new');
      expect((await thread()).refs).toHaveLength(1); // the new thread replaced the old chain
    } finally { fake.messages.push(...held); }
  });
});
