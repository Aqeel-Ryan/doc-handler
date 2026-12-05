import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  clearOutlookCaches, decryptTokens, encryptTokens, fetchWithStore, pollWithStore, type GoogleConfig, type MailItem, type MicrosoftConfig, type PollOptions, type ReadRow,
} from '../src/index.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from './fake-imap.ts';
import { GOOGLE_PASS, MemoryStore, mime, passwordFor, row, tokensFor } from './sync-kit.ts';

/**
 * Reading mail from Gmail, Microsoft Graph and IMAP, against the in-process fakes, with the mailbox state kept in memory
 * (sync-poll.db.test.ts does the same against the real mailbox row). No real mailbox is contacted.
 */
let google: FakeGoogle, graph: FakeGraph, imap: FakeImap, cert: TestCert;
let gcfg: GoogleConfig, mcfg: MicrosoftConfig;
const MS_PASS = 'mail-eur01.protection.outlook.com; spf=pass smtp.mailfrom=customer.example; dkim=none; dmarc=none action=none header.from=customer.example; compauth=pass reason=100';
const ago = (min: number) => Date.now() - min * 60_000;
const day = 86_400_000;

beforeAll(async () => {
  cert = await makeCert();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  imap = await new FakeImap(cert).start();
  gcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base };
  mcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base };
});
afterAll(async () => { await Promise.all([google.stop(), graph.stop(), imap.stop()]); });
function resetServers() {
  imap.connections = 0;
  google.messages = []; google.requests = []; google.accessToken = 'at-1'; google.revoked = false; google.minHistory = 0;
  graph.messages = []; graph.requests = []; graph.accessToken = 'ms-at-1'; graph.revoked = false; graph.mailForbidden = false;
  imap.folder().mails = []; imap.folder().uidNext = 1; imap.password = 'app-pass-Z9x!7q'; imap.commands = [];
  clearOutlookCaches();
}
beforeEach(resetServers);

interface Rig {
  name: string;
  store: MemoryStore;
  opts: PollOptions;
  /** A mail that arrived `minAgo` minutes ago. Returns its subject. */
  add(subject: string, minAgo: number, extra?: { auth?: string[] }): void;
  /** The provider refuses the stored sign-in from now on. */
  breakAuth(): void;
  /** How many requests the provider has seen. */
  requests(): number;
  /** An id the mailbox does not have. */
  missingId(): Promise<string>;
}

function rig(kind: 'google' | 'microsoft' | 'imap', over: Partial<ReadRow> = {}): Rig {
  const base = row({ provider: kind, ...over });
  if (kind === 'google') {
    const store = new MemoryStore({ ...base, token_ciphertext: tokensFor(base.id, google.accessToken) });
    return {
      name: kind, store, opts: { google: gcfg, microsoft: null },
      add: (subject, minAgo, e = {}) => { google.add(mime({ subject, auth: e.auth }), { at: ago(minAgo) }); },
      breakAuth: () => { google.accessToken = 'revoked-elsewhere'; },
      requests: () => google.requests.length, missingId: async () => 'does-not-exist',
    };
  }
  if (kind === 'microsoft') {
    const store = new MemoryStore({ ...base, token_ciphertext: tokensFor(base.id, graph.accessToken) });
    return {
      name: kind, store, opts: { google: null, microsoft: mcfg },
      add: (subject, minAgo, e = {}) => { graph.add(mime({ subject, auth: e.auth }), { at: ago(minAgo) }); },
      breakAuth: () => { graph.accessToken = 'revoked-elsewhere'; },
      requests: () => graph.requests.length, missingId: async () => 'AAMkMissing',
    };
  }
  const store = new MemoryStore({
    ...base, imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls', username: imap.username, password_ciphertext: passwordFor(base.id, imap.password),
  } as ReadRow);
  return {
    name: kind, store, opts: { google: null, microsoft: null, imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } },
    add: (subject, minAgo, e = {}) => { imap.add(mime({ subject, auth: e.auth }), { at: new Date(ago(minAgo)) }); },
    breakAuth: () => { imap.password = 'changed-on-the-server'; },
    requests: () => imap.connections, missingId: async () => `${imap.folder().uidValidity}:9999`,
  };
}

const collector = () => {
  const got: MailItem[] = [];
  return { got, handler: async (i: MailItem) => { got.push(i); }, subjects: () => got.map((g) => g.subject) };
};
const lastError = (r: Rig) => (r.store.mb as unknown as { last_error?: string }).last_error ?? null;

describe.each(['google', 'microsoft', 'imap'] as const)('%s', (kind) => {
  it('the first poll starts at window_start: older mail is not read', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('before the window', 120); r.add('first', 50); r.add('second', 40);
    const c = collector();
    const res = await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['first', 'second']);
    expect(res).toMatchObject({ delivered: 2, stoppedBy: null });
    expect(r.store.mb.cursor).not.toBeNull();
    expect(r.store.mb.failures).toBe(0);
    expect(c.got[0]).toMatchObject({ mailboxId: r.store.mb.id, from: { address: 'buyer@customer.example' } });
    expect(c.got[0]!.providerId).toBeTruthy();
  });

  it('a second poll returns only new mail', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('one', 50);
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['one']);
    c.got.length = 0;
    expect((await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts)).delivered).toBe(0);
    r.add('two', 5);
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['two']);
    c.got.length = 0;
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.got).toEqual([]);
  });

  it('a mailbox with no window starts now and keeps that window', async () => {
    const r = rig(kind, { window_start: null });
    r.add('older than the first poll', 30);
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, { ...r.opts, now: new Date() });
    expect(c.got).toEqual([]);
    expect(r.store.mb.window_start).toBeInstanceOf(Date);
  });

  it('the cursor does not move when the handler throws, and the mail is delivered again', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('ok', 50); r.add('poison', 40); r.add('after', 30);
    const seen: string[] = [];
    let fail = true;
    const handler = async (i: MailItem) => { seen.push(i.subject); if (i.subject === 'poison' && fail) throw new Error('handler broke: secret mail text must not be kept'); };
    const first = await pollWithStore(r.store, r.store.mb.id, handler, r.opts);
    expect(first).toMatchObject({ delivered: 1, stoppedBy: 'handler' });
    expect(seen).toEqual(['ok', 'poison']);
    expect(r.store.mb.failures).toBe(1);
    expect(r.store.mb.backoff_until).toBeInstanceOf(Date);
    expect(lastError(r)).toBe('A mail could not be processed (attempt 1); trying again in 1 min.');
    expect(lastError(r)).not.toMatch(/secret|broke/);
    const cursorAfterFailure = r.store.mb.cursor;

    // still backing off: nothing is read
    seen.length = 0;
    expect((await pollWithStore(r.store, r.store.mb.id, handler, r.opts)).stoppedBy).toBe('backoff');
    expect(seen).toEqual([]);

    fail = false;
    const later = new Date(Date.now() + 5 * 60_000);
    const again = await pollWithStore(r.store, r.store.mb.id, handler, { ...r.opts, now: later });
    expect(seen).toEqual(['poison', 'after']);   // 'ok' is not delivered twice
    expect(again).toMatchObject({ delivered: 2, stoppedBy: null });
    expect(r.store.mb.cursor).not.toBe(cursorAfterFailure);
    expect(r.store.mb.failures).toBe(0);
    expect(r.store.mb.backoff_until).toBeNull();
  });

  it('a paused mailbox and a mailbox in backoff are skipped without a request to the provider', async () => {
    const paused = rig(kind, { paused: true });
    paused.add('x', 10);
    expect((await pollWithStore(paused.store, paused.store.mb.id, async () => { throw new Error('no'); }, paused.opts)).stoppedBy).toBe('paused');
    expect(paused.requests()).toBe(0);

    resetServers();
    const waiting = rig(kind, { backoff_until: new Date(Date.now() + 600_000), failures: 3 });
    waiting.add('x', 10);
    const c = collector();
    expect((await pollWithStore(waiting.store, waiting.store.mb.id, c.handler, waiting.opts)).stoppedBy).toBe('backoff');
    expect(waiting.requests()).toBe(0);
    expect(c.got).toEqual([]);
    // the backoff has passed: it reads again
    expect((await pollWithStore(waiting.store, waiting.store.mb.id, c.handler, { ...waiting.opts, now: new Date(Date.now() + 11 * 60_000) })).delivered).toBe(1);
  });

  it('a mailbox that is still in preview, or disconnected, reads nothing', async () => {
    const preview = rig(kind, { sync_state: 'preview' });
    preview.add('x', 10);
    const c = collector();
    expect((await pollWithStore(preview.store, preview.store.mb.id, c.handler, preview.opts)).stoppedBy).toBe('preview');
    const gone = rig(kind, { status: 'disconnected' });
    expect((await pollWithStore(gone.store, gone.store.mb.id, c.handler, gone.opts)).stoppedBy).toBe('not_active');
    expect(preview.requests()).toBe(0);
    expect(c.got).toEqual([]);
  });

  it('the daily cap: stops at the cap with a plain note, skips the rest of the day, continues the next day', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)), daily_cap: 2 });
    r.add('a', 50); r.add('b', 40); r.add('c', 30);
    const c = collector();
    const first = await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['a', 'b']);
    expect(first).toMatchObject({ delivered: 2, stoppedBy: 'cap' });
    expect(r.store.mb.daily_count).toBe(2);
    expect(lastError(r)).toBe('Daily limit reached; reading continues tomorrow.');
    expect(r.store.mb.failures).toBe(0);

    const before = r.requests();
    expect((await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts)).stoppedBy).toBe('cap');
    expect(r.requests()).toBe(before);   // not even asked

    const tomorrow = new Date(Date.now() + day);
    const next = await pollWithStore(r.store, r.store.mb.id, c.handler, { ...r.opts, now: tomorrow });
    expect(c.subjects()).toEqual(['a', 'b', 'c']);   // each exactly once
    expect(next).toMatchObject({ delivered: 1, stoppedBy: null });
    expect(r.store.mb.daily_count).toBe(1);
    expect(lastError(r)).toBeNull();
  });

  it('a refused sign-in marks the mailbox reconnect_needed, with a plain reason', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('x', 10);
    r.breakAuth();
    const c = collector();
    const res = await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(res.stoppedBy).toBe('reconnect');
    expect(r.store.mb.status).toBe('reconnect_needed');
    expect(r.store.mb.status_reason).toBe('auth');
    expect(lastError(r)).toMatch(kind === 'imap' ? /password|sign/i : /asked to sign in again/);
    expect(r.store.audits).toHaveLength(1);
    // and it is not read again until a person reconnects it
    expect((await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts)).stoppedBy).toBe('not_active');
  });

  it('a provider outage is a backoff (1, 2, 4 minutes), not a reconnect', async () => {
    if (kind === 'imap') return;   // IMAP counts failures towards "reconnect"; covered in the db test
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('x', 10);
    (kind === 'google' ? google : graph).failNext = 50;
    const c = collector();
    process.env.GRAPH_RETRIES = '0';
    const t0 = new Date();
    const one = await pollWithStore(r.store, r.store.mb.id, c.handler, { ...r.opts, now: t0 });
    expect(one.stoppedBy).toBe('error');
    expect(r.store.mb.failures).toBe(1);
    expect(r.store.mb.backoff_until!.getTime()).toBe(t0.getTime() + 60_000);
    const t1 = new Date(t0.getTime() + 61_000);
    await pollWithStore(r.store, r.store.mb.id, c.handler, { ...r.opts, now: t1 });
    expect(r.store.mb.backoff_until!.getTime()).toBe(t1.getTime() + 120_000);
    expect(r.store.mb.status).toBe('connected');
    (kind === 'google' ? google : graph).failNext = 0;
    delete process.env.GRAPH_RETRIES;
  });

  it('the sender check is attached: provider-stamped pass, a forged header ignored, Reply-To different from From', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    const pass = kind === 'microsoft' ? MS_PASS : GOOGLE_PASS;
    const provider = kind === 'microsoft' ? 'microsoft' : kind === 'google' ? 'google' : 'imap';
    r.add('stamped', 50, { auth: [pass] });
    r.add('forged', 40, { auth: ['evil.example; spf=pass; dkim=pass; dmarc=pass'] });
    r.add('none', 30);
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    const by = Object.fromEntries(c.got.map((i) => [i.subject, i.senderCheck]));
    // IMAP has no provider of its own that stamps: nothing is believed there (INSIDE_MAIL_NOTE says so to the person)
    expect(by.stamped!.verified).toBe(provider !== 'imap');
    expect(by.forged).toMatchObject({ verified: false, note: expect.stringMatching(/not stamped by our mail provider/) });
    expect(by.none).toMatchObject({ verified: false });
  });

  it('fetchOriginal: the same mail again by its providerId; null when the mailbox no longer has it', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('show me', 10);
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    const again = await fetchWithStore(r.store, r.store.mb.id, c.got[0]!.providerId, r.opts);
    expect(again).toMatchObject({ subject: 'show me', providerId: c.got[0]!.providerId, messageId: c.got[0]!.messageId, text: c.got[0]!.text });
    expect(await fetchWithStore(r.store, r.store.mb.id, await r.missingId(), r.opts)).toBeNull();
    expect(await fetchWithStore(r.store, 'no-such-mailbox', 'x', r.opts)).toBeNull();
    const off = rig(kind, { status: 'disconnected' });
    expect(await fetchWithStore(off.store, off.store.mb.id, c.got[0]!.providerId, off.opts)).toBeNull();
  });

  it('fetchOriginal with a refused sign-in marks the mailbox and throws', async () => {
    const r = rig(kind, { window_start: new Date(ago(60)) });
    r.add('x', 10);
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    r.breakAuth();
    await expect(fetchWithStore(r.store, r.store.mb.id, c.got[0]!.providerId, r.opts)).rejects.toThrow();
    expect(r.store.mb.status).toBe('reconnect_needed');
  });
});

describe('Gmail', () => {
  it('lists an attached .eml and .msg', async () => {
    const eml = Buffer.from(mime({ subject: 'inner' }));
    const msg = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]);
    google.add(mime({ subject: 'with files', attach: [{ name: 'a.eml', type: 'message/rfc822', data: eml }, { name: 'b.msg', type: 'application/vnd.ms-outlook', data: msg }] }), { at: ago(5) });
    const r = rig('google');
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.got[0]!.attachments.map((a) => a.filename)).toEqual(['a.eml', 'b.msg']);
    expect(Buffer.from(await c.got[0]!.attachments[1]!.bytes()).equals(msg)).toBe(true);
  });

  it('skips drafts, spam and trash; reads on from the history id; starts again from the window when the history is gone', async () => {
    const r = rig('google', { window_start: new Date(ago(60)) });
    google.add(mime({ subject: 'inbox one' }), { at: ago(50) });
    google.add(mime({ subject: 'spam' }), { at: ago(49), labelIds: ['SPAM'] });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['inbox one']);
    expect(r.store.mb.cursor).toMatch(/^\d+$/);

    google.add(mime({ subject: 'inbox two' }), { at: ago(5) });
    google.add(mime({ subject: 'trashed' }), { at: ago(4), labelIds: ['TRASH'] });
    google.add(mime({ subject: 'inbox three' }), { at: ago(3) });
    c.got.length = 0;
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['inbox two', 'inbox three']);

    google.minHistory = google.history + 1;   // Google no longer remembers the cursor
    c.got.length = 0;
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['inbox one', 'inbox two', 'inbox three']);   // read again from the window (the handler is idempotent)
  });

  it('a different address behind the token starts again from the window', async () => {
    const r = rig('google', { window_start: new Date(ago(60)) });
    google.add(mime({ subject: 'one' }), { at: ago(5) });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    r.store.mb.cursor_validity = 'someone-else@example.test';
    c.got.length = 0;
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['one']);
  });

  it('refreshes an expired token and saves the new one sealed', async () => {
    const r = rig('google', { window_start: new Date(ago(60)) });
    r.store.mb.token_ciphertext = encryptTokens({ access_token: 'old-access', refresh_token: 'rt', expires_at: Date.now() - 1000, scope: 'x' }, r.store.mb.id);
    google.add(mime({ subject: 'one' }), { at: ago(5) });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['one']);
    expect(decryptTokens(r.store.mb.token_ciphertext!, r.store.mb.id).access_token).toBe(google.accessToken);
    expect(r.store.mb.token_ciphertext).not.toContain(google.accessToken);
    expect(google.forbiddenWrites()).toEqual([]);
  });

  it('a mailbox whose provider is not set up is left alone', async () => {
    const r = rig('google');
    expect((await pollWithStore(r.store, r.store.mb.id, async () => {}, { google: null })).stoppedBy).toBe('not_set_up');
    expect(r.store.mb.failures).toBe(0);
  });

  it('a revoked refresh token marks reconnect_needed', async () => {
    const r = rig('google');
    r.store.mb.token_ciphertext = encryptTokens({ access_token: 'old', refresh_token: 'rt', expires_at: Date.now() - 1000, scope: 'x' }, r.store.mb.id);
    google.revoked = true;
    expect((await pollWithStore(r.store, r.store.mb.id, async () => {}, r.opts)).stoppedBy).toBe('reconnect');
    expect(r.store.mb.status).toBe('reconnect_needed');
  });
});

describe('Microsoft 365 headers', () => {
  const read = async (add: Parameters<FakeGraph['add']>[1], raw = mime({ subject: 'h' })) => {
    const r = rig('microsoft', { window_start: new Date(ago(60)) });
    graph.add(raw, { at: ago(5), ...add });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    return c.got[0]!;
  };

  it('exposes internetMessageHeaders as rawHeaders, top first, with the X-MS-Exchange-Organization-* headers', async () => {
    const item = await read({ headers: [
      { name: 'Authentication-Results', value: MS_PASS }, { name: 'X-MS-Exchange-Organization-AuthAs', value: 'Anonymous' }, { name: 'X-MS-Exchange-Organization-SCL', value: '1' },
      { name: 'Authentication-Results', value: 'evil.example; dmarc=pass' },
    ] });
    expect(item.rawHeaders['authentication-results']).toEqual([MS_PASS, 'evil.example; dmarc=pass']);
    expect(item.rawHeaders['x-ms-exchange-organization-authas']).toEqual(['Anonymous']);
    expect(item.rawHeaders['x-ms-exchange-organization-scl']).toEqual(['1']);
    expect(item.senderCheck.verified).toBe(true);
  });

  it('falls back to PidTagTransportMessageHeaders (0x007D) when Graph gives no internetMessageHeaders', async () => {
    const item = await read({ headers: null, transport: `Authentication-Results: ${MS_PASS}\r\nX-MS-Exchange-Organization-AuthAs: Internal` });
    expect(item.rawHeaders['x-ms-exchange-organization-authas']).toEqual(['Internal']);
    expect(item.rawHeaders['authentication-results']).toEqual([MS_PASS]);
    expect(item.senderCheck.verified).toBe(true);
  });

  it('with neither, the MIME headers are still there', async () => {
    const item = await read({ headers: null }, mime({ subject: 'only mime', auth: [MS_PASS] }));
    expect(item.rawHeaders['authentication-results']).toEqual([MS_PASS]);
    expect(item.rawHeaders['subject']).toEqual(['only mime']);
  });

  it('only GET reached the mailbox', async () => {
    await read({});
    expect(graph.forbiddenWrites()).toEqual([]);
  });
});

describe('IMAP', () => {
  it('a server that was renumbered (new UIDVALIDITY) is read again from the window start', async () => {
    const r = rig('imap', { window_start: new Date(ago(60)) });
    imap.add(mime({ subject: 'one' }), { at: new Date(ago(10)) });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['one']);
    expect(JSON.parse(r.store.mb.cursor!).f.INBOX.val).toBe(String(imap.folder().uidValidity));
    imap.renumber();
    c.got.length = 0;
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['one']);
    expect(JSON.parse(r.store.mb.cursor!).f.INBOX.val).toBe(String(imap.folder().uidValidity));
  });

  it('opens the folder read-only and never changes a flag', async () => {
    const r = rig('imap', { window_start: new Date(ago(60)) });
    imap.add(mime({ subject: 'one' }), { at: new Date(ago(10)) });
    const flags = imap.flagsSnapshot();
    await pollWithStore(r.store, r.store.mb.id, async () => {}, r.opts);
    expect(imap.flagsSnapshot()).toBe(flags);
    expect(imap.verbs()).not.toContain('SELECT');
    expect(imap.verbs()).not.toContain('STORE');
  });

  it('repeated unreachable errors end as reconnect_needed', async () => {
    const r = rig('imap', { failures: 4 });
    (r.store.mb as unknown as { imap_port: number }).imap_port = 1;   // nothing listens here
    expect((await pollWithStore(r.store, r.store.mb.id, async () => {}, { ...r.opts, imap: { ...r.opts.imap, timeoutMs: 500 } })).stoppedBy).toBe('reconnect');
    expect(r.store.mb.status_reason).toBe('unreachable');
  });
});

// SENT MAIL (owner's G4): the readers that read the Sent folder mark what they read from it, so the intake may only LINK it to an RFQ. IMAP: see imap-folders.unit.test.ts.
describe('mail read from Sent is marked sent', () => {
  it('gmail: the SENT label (and not INBOX) marks it; a mail the person sent to themselves (SENT and INBOX) is read as any other', async () => {
    const r = rig('google', { window_start: new Date(ago(60)) });
    google.add(mime({ subject: 'inbox one' }), { at: ago(50) });
    google.add(mime({ subject: 'sent one' }), { at: ago(40), labelIds: ['SENT'] });
    google.add(mime({ subject: 'to myself' }), { at: ago(30), labelIds: ['SENT', 'INBOX'] });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(Object.fromEntries(c.got.map((g) => [g.subject, !!g.sent]))).toEqual({ 'inbox one': false, 'sent one': true, 'to myself': false });
  });
  it('microsoft: a mail in Sent Items is marked sent; Inbox mail is not', async () => {
    const r = rig('microsoft', { window_start: new Date(ago(60)) });
    graph.add(mime({ subject: 'inbox one' }), { at: ago(50) });
    graph.add(mime({ subject: 'sent one' }), { at: ago(40), folder: 'sentitems' });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(Object.fromEntries(c.got.map((g) => [g.subject, !!g.sent]))).toEqual({ 'inbox one': false, 'sent one': true });
  });
});

// IMAP FOLDERS (owner's G5): every folder except Drafts, Trash and Junk (SPECIAL-USE flags, RFC 6154, with a name fallback); Sent is read only to link. EXAMINE and PEEK only.
describe('IMAP intake reads every folder except Drafts, Trash and Junk; Sent only to link', () => {
  const extra = [
    { name: 'Clients', attrs: ['\\HasNoChildren'], uidValidity: 7000, uidNext: 1, mails: [] },
    { name: 'Junk E-mail', attrs: ['\\HasNoChildren'], uidValidity: 7100, uidNext: 1, mails: [] },   // no flag: found by name
    { name: 'Bin', attrs: ['\\HasNoChildren', '\\Trash'], uidValidity: 7200, uidNext: 1, mails: [] },
    { name: '[Gmail]/All Mail', attrs: ['\\HasNoChildren', '\\All'], uidValidity: 7300, uidNext: 1, mails: [] },
  ];
  it('a mail filed by a rule into another folder is read; Drafts, Trash, Junk and All Mail are not; Sent is marked sent; the wire shows only EXAMINE and PEEK', async () => {
    imap.folders.push(...extra.map((f) => ({ ...f, mails: [] as never[] })));
    try {
      const r = rig('imap', { window_start: new Date(ago(60)) });
      imap.add(mime({ subject: 'in inbox' }), { at: new Date(ago(50)) });
      imap.add(mime({ subject: 'filed by a rule' }), { at: new Date(ago(45)), folder: 'Clients' });
      imap.add(mime({ subject: 'a draft' }), { at: new Date(ago(44)), folder: 'Drafts' });
      imap.add(mime({ subject: 'in trash' }), { at: new Date(ago(43)), folder: 'Trash' });
      imap.add(mime({ subject: 'junk by name' }), { at: new Date(ago(42)), folder: 'Junk E-mail' });
      imap.add(mime({ subject: 'binned' }), { at: new Date(ago(41)), folder: 'Bin' });
      imap.add(mime({ subject: 'all mail copy' }), { at: new Date(ago(40)), folder: '[Gmail]/All Mail' });
      imap.add(mime({ subject: 'answered from outlook' }), { at: new Date(ago(30)), folder: 'Sent' });
      const flags = imap.flagsSnapshot();
      const c = collector();
      await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
      expect(Object.fromEntries(c.got.map((g) => [g.subject, !!g.sent]))).toEqual({ 'in inbox': false, 'filed by a rule': false, 'answered from outlook': true });
      expect(c.got.find((g) => g.subject === 'in inbox')!.providerId).toMatch(/^\d+:\d+$/);   // INBOX keeps the old id form
      expect(c.got.find((g) => g.subject === 'filed by a rule')!.providerId).toMatch(/^[A-Za-z0-9_-]+\.7000\.1$/);
      // the wire: read-only. Nothing is selected for writing, no flag changed, no fetch without PEEK
      expect(imap.flagsSnapshot()).toBe(flags);
      for (const v of imap.verbs()) expect(['CAPABILITY', 'LOGIN', 'LIST', 'STATUS', 'EXAMINE', 'UID FETCH', 'UID SEARCH', 'LOGOUT', 'NOOP', 'ID'], v).toContain(v);
      for (const cmd of imap.commands.filter((x) => /FETCH/i.test(x))) expect(cmd).not.toMatch(/BODY\[(?!.*PEEK)/i);
      // a second pass finds nothing new, and a new mail in the filed folder is the only one read
      c.got.length = 0;
      await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
      expect(c.got).toEqual([]);
      imap.add(mime({ subject: 'filed again' }), { at: new Date(ago(2)), folder: 'Clients' });
      await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
      expect(c.subjects()).toEqual(['filed again']);
    } finally { imap.folders.splice(imap.folders.length - extra.length, extra.length); imap.folder('Sent').mails = []; imap.folder('Sent').uidNext = 1; imap.folder('Drafts').mails = []; imap.folder('Drafts').uidNext = 1; imap.folder('Trash').mails = []; imap.folder('Trash').uidNext = 1; }
  });
  it('a mailbox read before folders were read (a plain INBOX cursor) goes on from that UID', async () => {
    const r = rig('imap', { window_start: new Date(ago(60)) });
    imap.add(mime({ subject: 'old' }), { at: new Date(ago(50)) });
    const old = imap.folder();
    r.store.mb.cursor = '1'; r.store.mb.cursor_validity = String(old.uidValidity);
    imap.add(mime({ subject: 'new' }), { at: new Date(ago(10)) });
    const c = collector();
    await pollWithStore(r.store, r.store.mb.id, c.handler, r.opts);
    expect(c.subjects()).toEqual(['new']);
  });
});
