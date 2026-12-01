import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@marsa/db';
import { liveCache } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The live Inbox against a fake Outlook (D-68): the provider's list and a parsed mail are held in this server's memory for a short time, so one visit does not
 * read Outlook again and again. Counted as requests that reach the fake Graph. Also: Refresh reads again, a person who may not read the mailbox never gets a
 * hit, the setting 0 turns it off, and disconnecting a mailbox drops everything held for it.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, deps: Deps, api: Awaited<ReturnType<typeof startApi>>, fake: FakeGraph;
let user: { id: string; email: string };
let c: Client;
let mailboxId: string;
const envBefore = { ...process.env };

const pdf = Buffer.from('%PDF-1.4\n% inbox cache test\n').toString('base64');
const raw = (id: string, subject: string) => [`Message-ID: <${id}-${run}@ext.example.test>`, 'Date: Tue, 20 Oct 2026 09:15:00 +0300', 'From: agent@ext.example.test', `To: ${user.email}`,
  `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '',
  `--B\r\nContent-Type: text/plain\r\n\r\nHello\r\n--B\r\nContent-Type: application/pdf; name="d.pdf"\r\nContent-Disposition: attachment; filename="d.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf}\r\n--B--`].join('\r\n');
const listCalls = () => fake.requests.filter((r) => r.path === '/v1.0/me/messages').length;
const downloads = () => fake.requests.filter((r) => r.path.endsWith('/$value')).length;
let mailId: string;
const messageUrl = () => `/inbox/mail/message?mailbox=${mailboxId}&id=${encodeURIComponent(mailId)}`;

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'InboxCache');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  fake = await new FakeGraph().start();
  fake.pageSize = 100;
  api = await startApi(deps);
  user = await newUser(db, T, 'operations', { email: `ic.${run}@example.test` });
  fake.address = user.email;
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  c = await new Client(api.base).signIn(user.email);
  const url = new URL((await c.post('/mail/microsoft/connect', {})).body.url);
  await c.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state')! });
  mailboxId = (await c.get('/mail/status')).body.mailbox.id;
  mailId = fake.add(raw('one', `First ${run}`)).id;
  fake.add(raw('two', `Second ${run}`));
});
afterAll(async () => {
  await api.close();
  await fake.stop();
  await db.end();
  liveCache.clear();
  for (const k of Object.keys(process.env)) if (!(k in envBefore)) delete process.env[k];
  Object.assign(process.env, envBefore);
});
beforeEach(() => { liveCache.clear(); fake.requests = []; process.env.INBOX_LIVE_CACHE_SECONDS = '20'; });

describe('the list', () => {
  it('is read from Outlook once for several visits, and again on Refresh', async () => {
    const a = await c.get('/inbox/mail');
    expect(a.status).toBe(200);
    expect(a.body.rows.map((r: { id: string }) => r.id)).toContain(mailId);
    await c.get('/inbox/mail');
    await c.get('/inbox/mail');
    expect(listCalls()).toBe(1);
    expect((await c.get('/inbox/mail?refresh=1')).status).toBe(200);
    expect(listCalls()).toBe(2);
    await c.get('/inbox/mail');
    expect(listCalls()).toBe(2);   // what Refresh read is what is kept now
  });

  it('is kept apart for a search and for a page', async () => {
    await c.get('/inbox/mail'); await c.get('/inbox/mail?skip=1'); await c.get('/inbox/mail?q=First');
    expect(listCalls()).toBe(3);
    await c.get('/inbox/mail?skip=1');
    expect(listCalls()).toBe(3);
  });

  it('the setting 0 turns it off: every visit reads Outlook', async () => {
    process.env.INBOX_LIVE_CACHE_SECONDS = '0';
    await c.get('/inbox/mail'); await c.get('/inbox/mail');
    expect(listCalls()).toBe(2);
    expect(liveCache.size).toBe(0);
  });
});

describe('a mail and its files', () => {
  it('the mail is downloaded once, and a file of it is taken from the same download', async () => {
    const a = await c.get(messageUrl());
    expect(a.status).toBe(200);
    expect(a.body.message.attachments).toHaveLength(1);
    await c.get(messageUrl());
    expect(downloads()).toBe(1);
    const file = await c.getRaw(`/inbox/mail/attachment?mailbox=${mailboxId}&id=${encodeURIComponent(mailId)}&n=0`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await file.arrayBuffer()).toString().startsWith('%PDF')).toBe(true);
    expect(downloads()).toBe(1);   // not two more
  });

  it('a file opened first and the mail after it are also one download', async () => {
    const file = await c.getRaw(`/inbox/mail/attachment?mailbox=${mailboxId}&id=${encodeURIComponent(mailId)}&n=0`);
    expect(file.status).toBe(200);
    expect((await c.get(messageUrl())).status).toBe(200);
    expect(downloads()).toBe(1);
  });

  it('a mail that is gone is not remembered as gone', async () => {
    const gone = `/inbox/mail/message?mailbox=${mailboxId}&id=AAMk-does-not-exist`;
    expect((await c.get(gone)).status).toBe(404);
    expect((await c.get(gone)).status).toBe(404);
    expect(downloads()).toBe(2);
    expect(liveCache.size).toBe(0);
  });
});

describe('who gets a hit', () => {
  it('nobody who may not read the mailbox: the mail, its file and the list are all refused, and Outlook is not asked', async () => {
    await c.get(messageUrl()); await c.get('/inbox/mail');   // now held
    fake.requests = [];
    const other = await new Client(api.base).signIn((await newUser(db, T, 'viewer', { email: `ic.other.${run}@example.test` })).email);
    expect((await other.get(messageUrl())).status).not.toBe(200);
    expect((await other.getRaw(`/inbox/mail/attachment?mailbox=${mailboxId}&id=${encodeURIComponent(mailId)}&n=0`)).status).not.toBe(200);
    const list = await other.get(`/inbox/mail?mailbox=${mailboxId}`);
    expect(list.status === 200 ? list.body.rows : []).toEqual([]);
    expect(downloads()).toBe(0);
  });

  it('the held list names no job or other person\'s data: only the provider\'s rows are kept', async () => {
    await c.get('/inbox/mail');
    const held = liveCache.keys().filter((k) => k.includes(':list:'));
    expect(held).toHaveLength(1);
    expect(held[0]!.startsWith(`${T}:${mailboxId}:`)).toBe(true);
    const value = liveCache.get<{ ok: boolean; rows: Array<Record<string, unknown>> }>(held[0]!)!;
    expect(value.rows.every((r) => !('job' in r) && !('mailbox' in r))).toBe(true);
  });
});

describe('disconnecting', () => {
  it('drops everything held for the mailbox, and the mailbox can no longer be read', async () => {
    await c.get('/inbox/mail'); await c.get(messageUrl());
    expect(liveCache.keys().filter((k) => k.includes(mailboxId)).length).toBeGreaterThanOrEqual(2);
    expect((await c.post(`/mailboxes/${mailboxId}/disconnect`, {})).status).toBeLessThan(300);
    expect(liveCache.keys().filter((k) => k.includes(mailboxId))).toEqual([]);
    fake.requests = [];
    expect((await c.get(messageUrl())).status).toBe(404);
    expect(downloads()).toBe(0);
  });
});
