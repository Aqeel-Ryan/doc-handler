import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearOutlookCaches, Outlook, ReconnectNeeded, type MicrosoftConfig, type Tokens } from '../src/index.ts';
import { FakeGraph } from './fake-graph.ts';

/**
 * How many calls the Outlook client makes to Graph, and how it behaves when Graph is slow or throttles. Against the in-process fake Graph: nothing
 * here reaches Microsoft. The Inbox reads Outlook live, so every call saved here is time a person does not wait.
 */
let fake: FakeGraph;
let cfg: MicrosoftConfig;
const tokens = (): Tokens => ({ access_token: fake.accessToken, refresh_token: 'rt', expires_at: Date.now() + 3_600_000, scope: '' });
const client = (key: string | null = 'T:mailbox-1') => new Outlook(cfg, tokens(), async () => {}, key);
const folderCalls = () => fake.requests.filter((r) => /^\/v1\.0\/me\/mailFolders\/[a-z]+$/.test(r.path)).length;
const env = { ...process.env };

beforeAll(async () => {
  fake = await new FakeGraph().start();
  cfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${fake.base}/authorize`, tokenUrl: `${fake.base}/token`, apiBase: fake.base };
});
afterAll(async () => { await fake.stop(); });
beforeEach(() => {
  fake.requests = []; fake.failNext = 0; fake.throttleNext = 0; fake.delayNextMs = 0; fake.mailForbidden = false; fake.retryAfter = '0';
  clearOutlookCaches();
  process.env.GRAPH_RETRIES = '2'; process.env.GRAPH_TIMEOUT_MS = '15000'; process.env.OUTLOOK_FOLDER_CACHE_SECONDS = '3600';
});
afterEach(() => { for (const k of ['GRAPH_RETRIES', 'GRAPH_TIMEOUT_MS', 'OUTLOOK_FOLDER_CACHE_SECONDS']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; } });

describe('the folders that are never read', () => {
  it('are looked up once for a mailbox, however many clients ask (a new client is built for every request)', async () => {
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(3);
    await client().listRecent(20, 0);
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(3);   // not 9
    expect(fake.requests.filter((r) => r.path === '/v1.0/me/messages')).toHaveLength(3);
  });

  it('are looked up once when requests arrive together', async () => {
    await Promise.all([client().listRecent(20, 0), client().listRecent(20, 0), client().listSince(new Date(0))]);
    expect(folderCalls()).toBe(3);
  });

  it('are kept apart per mailbox', async () => {
    await client('T:one').listRecent(20, 0);
    await client('T:two').listRecent(20, 0);
    expect(folderCalls()).toBe(6);
  });

  it('are looked up all over again when the cache is switched off, or for a client with no mailbox key', async () => {
    process.env.OUTLOOK_FOLDER_CACHE_SECONDS = '0';
    await client().listRecent(20, 0);
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(6);
    fake.requests = []; clearOutlookCaches(); process.env.OUTLOOK_FOLDER_CACHE_SECONDS = '3600';
    await client(null).listRecent(20, 0);
    await client(null).listRecent(20, 0);
    expect(folderCalls()).toBe(6);
  });

  it('are still left out of the list (the answer is the same as before the cache)', async () => {
    fake.add('Subject: kept\r\n\r\nhi', { folder: 'inbox' });
    fake.add('Subject: junk\r\n\r\nhi', { folder: 'junkemail' });
    fake.add('Subject: gone\r\n\r\nhi', { folder: 'deleteditems' });
    const read = async () => (await client().listSince(new Date(0))).length;
    expect(await read()).toBe(1);
    expect(await read()).toBe(1);   // second time from the cache
    fake.messages = [];
  });

  it('a TRUSTED sender\'s mail is read even from Junk (owner, 13 Dec 2026); Deleted Items stay out', async () => {
    fake.add('From: Boss <boss@trusted.test>\r\nSubject: from junk\r\n\r\nhi', { folder: 'junkemail' });
    fake.add('From: Spam <spam@bad.test>\r\nSubject: spam\r\n\r\nhi', { folder: 'junkemail' });
    fake.add('From: Boss <boss@trusted.test>\r\nSubject: deleted\r\n\r\nhi', { folder: 'deleteditems' });
    expect((await client().listSince(new Date(0))).length).toBe(0);
    expect((await client().listSince(new Date(0), 500, new Set(['boss@trusted.test']))).length).toBe(1);
    fake.messages = [];
  });

  it('are not remembered after a failed lookup, so a hiccup cannot leave junk un-skipped for an hour', async () => {
    process.env.GRAPH_RETRIES = '0';
    fake.failNext = 1;   // one of the three lookups is answered 503
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(3);
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(6);   // looked up again, completely this time
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(6);   // and now remembered
  });

  it('are forgotten when Graph refuses the mailbox', async () => {
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(3);
    fake.mailForbidden = true;
    await expect(client().listRecent(20, 0)).rejects.toBeInstanceOf(ReconnectNeeded);
    fake.mailForbidden = false;
    fake.requests = [];
    await client().listRecent(20, 0);
    expect(folderCalls()).toBe(3);
  });
});

describe('reading one message for the Inbox', () => {
  it('raw() is one Graph call; message() (which the sync needs) is two', async () => {
    const m = fake.add('Subject: hello\r\n\r\nbody');
    fake.requests = [];
    const raw = await client().raw(m.id);
    expect(Buffer.from(raw).toString()).toContain('Subject: hello');
    expect(fake.requests.map((r) => r.path.replace(m.id, ':id'))).toEqual(['/v1.0/me/messages/:id/$value']);
    fake.requests = [];
    const full = await client().message(m.id);
    expect(full.conversationId).toBe(m.conversationId);
    expect(fake.requests).toHaveLength(2);
  });
});

describe('when Graph is slow or throttles', () => {
  it('a 503 is tried again and the read succeeds', async () => {
    process.env.GRAPH_RETRIES = '2';
    fake.failNext = 1;
    await expect(client(null).address()).resolves.toBe(fake.address);
    expect(fake.requests.filter((r) => r.path === '/v1.0/me')).toHaveLength(2);
  });

  it('a 429 is tried again after the Retry-After Graph gave', async () => {
    fake.throttleNext = 1; fake.retryAfter = '1';
    const t0 = Date.now();
    await expect(client(null).address()).resolves.toBe(fake.address);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    expect(fake.requests.filter((r) => r.path === '/v1.0/me')).toHaveLength(2);
  });

  it('gives up after the retries and says which kind of answer it was', async () => {
    fake.failNext = 5;
    await expect(client(null).address()).rejects.toThrow('Graph GET /v1.0/me 503');
    expect(fake.requests.filter((r) => r.path === '/v1.0/me')).toHaveLength(3);   // the first try and two more
  });

  it('with retries off, the first failure is the answer', async () => {
    process.env.GRAPH_RETRIES = '0';
    fake.failNext = 1;
    await expect(client(null).address()).rejects.toThrow('Graph GET /v1.0/me 503');
    expect(fake.requests.filter((r) => r.path === '/v1.0/me')).toHaveLength(1);
  });

  it('a call that takes too long is stopped, not waited for', async () => {
    process.env.GRAPH_TIMEOUT_MS = '150'; process.env.GRAPH_RETRIES = '0';
    fake.delayNextMs = 1500;
    const t0 = Date.now();
    await expect(client(null).address()).rejects.toThrow(/timed out after 150ms/);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('a call that took too long once is tried again and succeeds', async () => {
    process.env.GRAPH_TIMEOUT_MS = '150'; process.env.GRAPH_RETRIES = '1';
    fake.delayNextMs = 1000;
    await expect(client(null).address()).resolves.toBe(fake.address);
  });

  it('a refusal (401, 403) is never tried again', async () => {
    fake.mailForbidden = true;
    await expect(client(null).listRecent(20, 0)).rejects.toBeInstanceOf(ReconnectNeeded);
    expect(fake.requests.filter((r) => r.path === '/v1.0/me/messages')).toHaveLength(0);   // stopped at the first folder lookup
  });

  it('only ever reads: nothing but GET reached the mailbox', async () => {
    await client().listRecent(20, 0);
    expect(fake.forbiddenWrites()).toEqual([]);
  });
});
