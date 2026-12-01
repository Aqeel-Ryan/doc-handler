import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { jobMessageHash } from '@marsa/module-workflow';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Thread continuity on Gmail (fake Gmail only): threadId is looked up in the SENDING mailbox, never copied from another person's. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, fake: FakeGoogle, api: Awaited<ReturnType<typeof startApi>>;
let sara: { id: string; email: string }, omar: { id: string; email: string };
let S: Client, O: Client, jobId: string;
const CUSTOMER = 'sara@argus.example';
const CC = [`ahmed.${run}@docs.example`];
const connect = async (c: Client, address: string) => {
  fake.address = address;
  for (const purpose of ['read', 'send'] as const) {
    fake.grantedScope = purpose === 'read' ? 'openid email https://www.googleapis.com/auth/gmail.readonly' : 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
    const url = new URL((await c.post('/mail/google/connect', { purpose })).body.url);
    expect((await c.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
  }
};
const kinds = ['status_update', 'enquiry_clarification', 'payment_reminder', 'delivery_request', 'invoice'] as const;
let n = 0;
const draft = (cc: string[] = []) => withTenant(db, T, async (tx) => {
  const subject = `Update ${++n}`, body = `Body ${n}`;
  const id = (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'test') RETURNING id`,
    [jobId, kinds[n % kinds.length], [CUSTOMER], cc, subject, body])).rows[0].id as string;
  return { id, content_hash: jobMessageHash({ to_addrs: [CUSTOMER], cc_addrs: cc, subject, body }) };
});
const send = (c: Client, m: { id: string; content_hash: string }, extra: Record<string, unknown> = {}) => c.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash, ...extra });
const thread = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM job_thread WHERE job_id = $1`, [jobId])).rows[0]);
const header = (raw: string, h: string) => raw.match(new RegExp(`^${h}:\\s*(.+)$`, 'im'))?.[1]?.trim();

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'ThreadGmail');
  fake = await new FakeGoogle().start();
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

describe('Gmail thread continuity', () => {
  it('first send starts the thread (no threadId, no In-Reply-To) and records it', async () => {
    expect((await send(S, await draft())).body).toMatchObject({ status: 'sent', thread_mode: 'new' });
    expect(fake.sent[0]!.threadId).toBeUndefined();
    expect(header(fake.sent[0]!.raw, 'In-Reply-To')).toBeUndefined();
    expect(await thread()).toMatchObject({ latest_message_id: fake.sent[0]!.messageId, provider: 'google', owner_user_id: sara.id });
  });

  it('the reply carries the stored CC list, the Gmail threadId and In-Reply-To / References', async () => {
    const first = fake.sent[0]!;
    expect((await send(S, await draft(CC))).body).toMatchObject({ status: 'sent', thread_mode: 'reply_headers' });
    const r = fake.sent[1]!;
    expect(r.threadId).toBe(`thread-${first.id}`);
    expect(header(r.raw, 'Cc')).toBe(CC[0]);
    expect(header(r.raw, 'In-Reply-To')).toBe(first.messageId);
    expect(header(r.raw, 'References')).toBe(first.messageId);
    expect(fake.forbiddenWrites()).toEqual([]);
  });

  it('after a mailbox switch: In-Reply-To is the latest message, References the whole chain, threadId is the NEW owner’s own', async () => {
    const t0 = await thread();
    fake.add(`Message-ID: ${t0.latest_message_id}\r\nFrom: ${sara.email}\r\nTo: ${CUSTOMER}\r\nCc: ${omar.email}\r\nSubject: Update\r\n\r\ncopy`, { threadId: `omar-own-thread-${run}`, labelIds: ['INBOX'] });
    expect((await send(O, await draft(CC))).body).toMatchObject({ status: 'sent', thread_mode: 'reply_headers' });
    const r = fake.sent.at(-1)!;
    expect(r.threadId).toBe(`omar-own-thread-${run}`);
    expect(header(r.raw, 'In-Reply-To')).toBe(t0.latest_message_id);
    expect(header(r.raw, 'References')!.split(/\s+/)).toEqual(t0.refs);
    const t1 = await thread();
    expect(t1.owner_user_id).toBe(omar.id);
    expect(t1.refs).toEqual([...t0.refs, r.messageId]);
  });

  it('a mailbox without the thread is blocked; a new thread starts only on purpose', async () => {
    fake.messages.length = 0; fake.hideSent = true;
    try {
      const n0 = fake.sent.length;
      const m = await draft();
      const b = await send(S, m);
      expect(b.status).toBe(409);
      expect(b.body.message).toMatch(/does not hold the conversation/);
      expect(fake.sent).toHaveLength(n0);
      expect((await send(S, m, { start_new_thread: true })).body).toMatchObject({ status: 'sent', thread_mode: 'new' });
      expect(fake.sent.at(-1)!.threadId).toBeUndefined();
      expect(header(fake.sent.at(-1)!.raw, 'In-Reply-To')).toBeUndefined();
    } finally { fake.hideSent = false; }
  });
});
