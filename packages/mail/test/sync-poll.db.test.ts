import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import {
  clearOutlookCaches, countRecentMail, decryptTokens, encryptTokens, fetchOriginal, pollMailbox, type GoogleConfig, type MailItem, type MicrosoftConfig, type PollOptions,
} from '../src/index.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from './fake-imap.ts';
import { mime, passwordFor, tokensFor } from './sync-kit.ts';

/** The mailbox row's reading state (cursor, backoff, daily counters, status) against a fresh database, with fake Google, Graph and IMAP servers. */
let db: Db, tenant: string, user: string;
let google: FakeGoogle, graph: FakeGraph, imap: FakeImap, cert: TestCert;
let gcfg: GoogleConfig, mcfg: MicrosoftConfig;
let opts: PollOptions;
const ago = (min: number) => Date.now() - min * 60_000;
const inTenant = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(db, tenant, f);
const getRow = (id: string) => inTenant(async (tx) => (await tx.query(`SELECT *, to_char(daily_date, 'YYYY-MM-DD') AS day FROM mailbox WHERE id = $1`, [id])).rows[0]);

async function makeMailbox(provider: 'google' | 'microsoft' | 'imap', over: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  const v = {
    sync_state: 'active', paused: false, window_start: new Date(ago(60)), daily_cap: 500, backoff_until: null, failures: 0, status: 'connected', ...over,
  };
  const token = provider === 'google' ? tokensFor(id, google.accessToken) : provider === 'microsoft' ? tokensFor(id, graph.accessToken) : null;
  const pw = provider === 'imap' ? passwordFor(id, imap.password) : null;
  await inTenant(async (tx) => {
    await tx.query(
      `INSERT INTO mailbox (id, tenant_id, user_id, provider, address, status, token_ciphertext, password_ciphertext, imap_host, imap_port, imap_security, username, sync_state, paused, window_start, daily_cap, backoff_until, failures)
       VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [id, user, provider, `${provider}-${id.slice(0, 6)}@acme.example`, v.status, token, pw, provider === 'imap' ? 'localhost' : null, provider === 'imap' ? imap.port : null, provider === 'imap' ? 'tls' : null,
        provider === 'imap' ? imap.username : null, v.sync_state, v.paused, v.window_start, v.daily_cap, v.backoff_until, v.failures]);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
  });
  return id;
}

const collect = () => {
  const got: MailItem[] = [];
  return { got, handler: async (i: MailItem) => { got.push(i); }, subjects: () => got.map((g) => g.subject) };
};

beforeAll(async () => {
  db = appDb();
  tenant = await makeCompany();
  user = await inTenant((tx) => makeUser(tx));
  cert = await makeCert();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  imap = await new FakeImap(cert).start();
  gcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base };
  mcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base };
  opts = { google: gcfg, microsoft: mcfg, imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } };
});
afterAll(async () => {
  await Promise.all([google.stop(), graph.stop(), imap.stop()]);
  await closeDbs();
});
beforeEach(() => {
  google.messages = []; google.requests = []; google.accessToken = 'at-1'; google.revoked = false; google.minHistory = 0;
  graph.messages = []; graph.requests = []; graph.accessToken = 'ms-at-1'; graph.revoked = false;
  imap.folder().mails = []; imap.folder().uidNext = 1; imap.password = 'app-pass-Z9x!7q'; imap.connections = 0;
  clearOutlookCaches();
});

describe.each(['google', 'microsoft', 'imap'] as const)('%s mailbox row', (kind) => {
  const add = (subject: string, minAgo: number) => {
    if (kind === 'google') google.add(mime({ subject }), { at: ago(minAgo) });
    else if (kind === 'microsoft') graph.add(mime({ subject }), { at: ago(minAgo) });
    else imap.add(mime({ subject }), { at: new Date(ago(minAgo)) });
  };

  it('keeps cursor, counter and last sync in the row; a second poll reads only what is new', async () => {
    const id = await makeMailbox(kind);
    add('before', 120); add('one', 50); add('two', 40);
    const c = collect();
    const now = new Date();
    expect(await pollMailbox(db, id, c.handler, { ...opts, now })).toMatchObject({ delivered: 2, stoppedBy: null });
    expect(c.subjects()).toEqual(['one', 'two']);
    const r = await getRow(id);
    expect(r).toMatchObject({ daily_count: 2, day: now.toISOString().slice(0, 10), failures: 0, last_error: null, backoff_until: null });
    expect(r.cursor).toBeTruthy();
    expect(r.last_sync_at).toBeInstanceOf(Date);
    add('three', 1);
    c.got.length = 0;
    await pollMailbox(db, id, c.handler, opts);
    expect(c.subjects()).toEqual(['three']);
    expect((await getRow(id)).daily_count).toBe(3);
  });

  it('a handler that throws leaves the cursor and sets the backoff; the mail comes again', async () => {
    const id = await makeMailbox(kind);
    add('ok', 50); add('poison', 40);
    let fail = true;
    const seen: string[] = [];
    const handler = async (i: MailItem) => { seen.push(i.subject); if (i.subject === 'poison' && fail) throw new Error('boom'); };
    const now = new Date();
    expect(await pollMailbox(db, id, handler, { ...opts, now })).toMatchObject({ delivered: 1, stoppedBy: 'handler' });
    const r = await getRow(id);
    expect(r.failures).toBe(1);
    expect(r.backoff_until.getTime()).toBe(now.getTime() + 60_000);
    expect(r.last_error).toBe('A mail could not be processed (attempt 1); trying again in 1 min.');
    expect(r.daily_count).toBe(1);
    const cursor = r.cursor;
    expect(await pollMailbox(db, id, handler, { ...opts, now: new Date(now.getTime() + 10_000) })).toMatchObject({ delivered: 0, stoppedBy: 'backoff' });
    expect((await getRow(id)).cursor).toBe(cursor);
    fail = false;
    seen.length = 0;
    expect(await pollMailbox(db, id, handler, { ...opts, now: new Date(now.getTime() + 61_000) })).toMatchObject({ delivered: 1, stoppedBy: null });
    expect(seen).toEqual(['poison']);
    expect(await getRow(id)).toMatchObject({ failures: 0, backoff_until: null, last_error: null, daily_count: 2 });
  });

  it('skips a paused mailbox and a mailbox in backoff', async () => {
    add('x', 10);
    const paused = await makeMailbox(kind, { paused: true });
    const waiting = await makeMailbox(kind, { backoff_until: new Date(Date.now() + 600_000), failures: 2 });
    const c = collect();
    expect((await pollMailbox(db, paused, c.handler, opts)).stoppedBy).toBe('paused');
    expect((await pollMailbox(db, waiting, c.handler, opts)).stoppedBy).toBe('backoff');
    expect(c.got).toEqual([]);
    expect(await getRow(paused)).toMatchObject({ cursor: null, daily_count: 0 });
  });

  it('the daily cap is kept in the row: the last_error note, skipped the rest of the day, tomorrow it goes on', async () => {
    const id = await makeMailbox(kind, { daily_cap: 2 });
    add('a', 50); add('b', 40); add('c', 30);
    const c = collect();
    const now = new Date();
    expect(await pollMailbox(db, id, c.handler, { ...opts, now })).toMatchObject({ delivered: 2, stoppedBy: 'cap' });
    expect(await getRow(id)).toMatchObject({ daily_count: 2, last_error: 'Daily limit reached; reading continues tomorrow.', failures: 0 });
    expect((await pollMailbox(db, id, c.handler, { ...opts, now })).stoppedBy).toBe('cap');
    const tomorrow = new Date(now.getTime() + 86_400_000);
    expect(await pollMailbox(db, id, c.handler, { ...opts, now: tomorrow })).toMatchObject({ delivered: 1, stoppedBy: null });
    expect(c.subjects()).toEqual(['a', 'b', 'c']);
    expect(await getRow(id)).toMatchObject({ daily_count: 1, day: tomorrow.toISOString().slice(0, 10), last_error: null });
  });

  it('a refused sign-in sets reconnect_needed, a plain reason and an audit entry', async () => {
    const id = await makeMailbox(kind);
    add('x', 10);
    if (kind === 'google') google.accessToken = 'rotated'; else if (kind === 'microsoft') graph.accessToken = 'rotated'; else imap.password = 'rotated';
    expect((await pollMailbox(db, id, async () => {}, opts)).stoppedBy).toBe('reconnect');
    const r = await getRow(id);
    expect(r).toMatchObject({ status: 'reconnect_needed', status_reason: 'auth' });
    expect(r.last_error).toBeTruthy();
    const audits = await inTenant(async (tx) => (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'mailbox.reconnect_needed' AND entity_id = $1`, [id])).rows);
    expect(audits).toHaveLength(1);
    expect(audits[0].data).toEqual({ reason: 'auth' });
  });

  it('works inside a transaction the caller holds', async () => {
    const id = await makeMailbox(kind);
    add('in a tx', 10);
    const c = collect();
    await inTenant(async (tx) => { expect((await pollMailbox(tx, id, c.handler, opts)).delivered).toBe(1); });
    expect(c.subjects()).toEqual(['in a tx']);
    expect((await getRow(id)).daily_count).toBe(1);
  });

  it('fetchOriginal reads one mail again and returns null for a missing one; nothing is stored', async () => {
    const id = await makeMailbox(kind);
    add('open me', 10);
    const c = collect();
    await pollMailbox(db, id, c.handler, opts);
    const again = await fetchOriginal(db, id, c.got[0]!.providerId, opts);
    expect(again).toMatchObject({ subject: 'open me', messageId: c.got[0]!.messageId });
    const missing = kind === 'imap' ? `${imap.folder().uidValidity}:9999` : kind === 'google' ? 'nope' : 'AAMkNope';
    expect(await fetchOriginal(db, id, missing, opts)).toBeNull();
    expect(await fetchOriginal(db, randomUUID(), 'x', opts)).toBeNull();
    // a mailbox's state row holds no mail text
    expect(JSON.stringify(await getRow(id))).not.toContain('Jebel Ali');
  });
});

describe('the mailbox row, provider by provider', () => {
  it('no window yet: the first poll starts now and saves the window', async () => {
    const id = await makeMailbox('google', { window_start: null });
    google.add(mime({ subject: 'older' }), { at: ago(30) });
    const c = collect();
    const now = new Date();
    await pollMailbox(db, id, c.handler, { ...opts, now });
    expect(c.got).toEqual([]);
    expect((await getRow(id)).window_start.getTime()).toBe(now.getTime());
    google.add(mime({ subject: 'newer' }), { at: Date.now() + 1000 });
    await pollMailbox(db, id, c.handler, opts);
    expect(c.subjects()).toEqual(['newer']);
  });

  it('a mailbox in preview reads nothing; countRecentMail only counts', async () => {
    const id = await makeMailbox('google', { sync_state: 'preview' });
    google.add(mime(), { at: ago(5) }); google.add(mime(), { at: ago(6) });
    const c = collect();
    expect((await pollMailbox(db, id, c.handler, opts)).stoppedBy).toBe('preview');
    expect(c.got).toEqual([]);
    expect(await countRecentMail(db, id, 14, opts)).toBe(2);
    expect(google.requests.filter((q) => /\/messages\/[^/]+$/.test(q.path))).toEqual([]);
    expect(await getRow(id)).toMatchObject({ cursor: null, daily_count: 0 });
  });

  it('a refreshed token is saved sealed in the row', async () => {
    const id = await makeMailbox('google');
    await inTenant((tx) => tx.query(`UPDATE mailbox SET token_ciphertext = $2 WHERE id = $1`, [id, encryptTokens({ access_token: 'old', refresh_token: 'rt', expires_at: Date.now() - 1000, scope: 'x' }, id)]));
    google.add(mime({ subject: 'one' }), { at: ago(5) });
    const c = collect();
    await pollMailbox(db, id, c.handler, opts);
    expect(c.subjects()).toEqual(['one']);
    const r = await getRow(id);
    expect(decryptTokens(r.token_ciphertext, id).access_token).toBe(google.accessToken);
    expect(r.token_ciphertext).not.toContain(google.accessToken);
  });

  it('IMAP: five unreachable reads in a row ask for a reconnect', async () => {
    const id = await makeMailbox('imap', { failures: 4 });
    await inTenant((tx) => tx.query(`UPDATE mailbox SET imap_port = 1 WHERE id = $1`, [id]));
    expect((await pollMailbox(db, id, async () => {}, { ...opts, imap: { ...opts.imap, timeoutMs: 500 } })).stoppedBy).toBe('reconnect');
    expect(await getRow(id)).toMatchObject({ status: 'reconnect_needed', status_reason: 'unreachable', failures: 5 });
  });

  it('an unknown mailbox is not found', async () => {
    expect((await pollMailbox(db, randomUUID(), async () => {}, opts)).stoppedBy).toBe('not_found');
  });

  it('Microsoft: the Graph headers reach the handler', async () => {
    const id = await makeMailbox('microsoft');
    graph.add(mime({ subject: 'h' }), { at: ago(5), headers: [{ name: 'Authentication-Results', value: 'mail-eur01.protection.outlook.com; compauth=pass reason=100' }, { name: 'X-MS-Exchange-Organization-AuthAs', value: 'Anonymous' }] });
    const c = collect();
    await pollMailbox(db, id, c.handler, opts);
    expect(c.got[0]!.rawHeaders['x-ms-exchange-organization-authas']).toEqual(['Anonymous']);
    expect(c.got[0]!.senderCheck.verified).toBe(true);
  });
});
