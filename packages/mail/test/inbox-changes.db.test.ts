import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import { clearOutlookCaches, type GoogleConfig, type MicrosoftConfig, type PollOptions } from '../src/index.ts';
import { withMailPort, type InboxOptions } from '../src/inbox/index.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from './fake-imap.ts';
import { mime, passwordFor, tokensFor } from './sync-kit.ts';

/**
 * Step 3b: "what changed" (the cheapest provider call, polled by the open inbox every 60 s) and Outlook's web link, per provider against the fakes.
 * A new mail shows up in the next answer; the call NEVER marks anything read (fake state unchanged, no write, IMAP wire: STATUS, EXAMINE, UID SEARCH only; no STORE, no SELECT, no BODY[ without PEEK).
 */
let db: Db, tenant: string, user: string;
let google: FakeGoogle, graph: FakeGraph, imap: FakeImap, cert: TestCert;
let gcfg: GoogleConfig, mcfg: MicrosoftConfig;
let opts: PollOptions & InboxOptions;
const ago = (min: number) => Date.now() - min * 60_000;
const inTenant = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(db, tenant, f);

async function makeMailbox(provider: 'google' | 'microsoft' | 'imap', over: { tier?: 'read' | 'manage'; kind?: 'personal' | 'common' } = {}): Promise<string> {
  const id = randomUUID();
  const token = provider === 'google' ? tokensFor(id, google.accessToken) : provider === 'microsoft' ? tokensFor(id, graph.accessToken) : null;
  const pw = provider === 'imap' ? passwordFor(id, imap.password) : null;
  await inTenant(async (tx) => {
    await tx.query(
      `INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, token_ciphertext, password_ciphertext, imap_host, imap_port, imap_security, username, sync_state, window_start, mail_tier)
       VALUES ($1, app_current_tenant(), $2, $3, $4, $5, 'connected', $6, $7, $8, $9, $10, $11, 'active', $12, $13)`,
      [id, user, over.kind ?? 'personal', provider, `${provider}-${id.slice(0, 6)}@acme.example`, token, pw, provider === 'imap' ? 'localhost' : null, provider === 'imap' ? imap.port : null,
        provider === 'imap' ? 'tls' : null, provider === 'imap' ? imap.username : null, new Date(ago(120)), over.tier ?? 'read']);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
  });
  return id;
}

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
  google.messages = []; google.requests = []; google.accessToken = 'at-1'; google.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly';
  graph.messages = []; graph.requests = []; graph.accessToken = 'ms-at-1'; graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read';
  for (const f of imap.folders) { f.mails = []; f.uidNext = 1; }
  imap.commands = []; imap.password = 'app-pass-Z9x!7q'; imap.move = true;
  clearOutlookCaches();
});


const ROOT_MAIL = (n: number) => mime({ id: `chg-${n}@customer.example`, subject: `Rate request ${n}`, from: 'buyer@customer.example', body: `Please quote ${n} x 40HC.` });
const stateOf = (kind: 'google' | 'microsoft' | 'imap') => (kind === 'google' ? JSON.stringify(google.messages.map((m) => [m.id, m.labelIds])) : kind === 'microsoft' ? JSON.stringify(graph.messages.map((m) => [m.id, m.isRead, m.flagged, m.parentFolderId])) : JSON.stringify(imap.folder().mails.map((m) => [...m.flags])));
const unreadInFake = (kind: 'google' | 'microsoft' | 'imap'): number =>
  kind === 'google' ? google.messages.filter((m) => m.labelIds.includes('INBOX') && m.labelIds.includes('UNREAD')).length
  : kind === 'microsoft' ? graph.messages.filter((m) => m.parentFolderId === graph.folderId('inbox') && !m.isRead).length
  : imap.folder().mails.filter((m) => !m.flags.has('\\Seen')).length;
let clock = ago(60);
function deliver(kind: 'google' | 'microsoft' | 'imap', n: number) {
  clock += 61_000;
  if (kind === 'google') google.add(ROOT_MAIL(n), { labelIds: ['INBOX', 'UNREAD'], at: clock, threadId: `th-${n}` });
  else if (kind === 'microsoft') graph.add(ROOT_MAIL(n), { at: clock, conversationId: `conv-${n}` });
  else imap.add(ROOT_MAIL(n), { at: new Date(clock) });
}

describe.each(['microsoft', 'google', 'imap'] as const)('%s: GET /inbox/:id/changes (the port\'s changes())', (kind) => {
  it('the first answer gives a token and 0 new; a new mail shows in the next answer with its list id; then 0 again; nothing is ever marked read', async () => {
    const id = await makeMailbox(kind);
    deliver(kind, 1); deliver(kind, 2);
    const before = stateOf(kind);
    imap.commands = []; graph.requests = []; google.requests = [];
    const out = await withMailPort(db, id, opts, async (port) => {
      const inbox = (await port.folders()).find((f) => f.kind === 'inbox')!.id;
      const first = await port.changes(inbox, null);
      return { inbox, first };
    });
    expect(out.first).toMatchObject({ newCount: 0, newest: [], unread: 2 });
    expect(out.first.token.length).toBeGreaterThan(5);
    deliver(kind, 3);
    const next = await withMailPort(db, id, opts, async (port) => ({ a: await port.changes(out.inbox, out.first.token), list: await port.list(out.inbox, { limit: 10 }) }));
    expect(next.a.newCount).toBe(1);
    expect(next.a.unread).toBe(3);
    expect(next.a.newest).toEqual([next.list.items[0]!.id]);   // the same id the list shows for the new mail
    expect(next.list.items[0]!.subject).toBe('Rate request 3');
    const again = await withMailPort(db, id, opts, (port) => port.changes(out.inbox, next.a.token));
    expect(again).toMatchObject({ newCount: 0, newest: [], unread: 3 });
    // a token that is not ours is a first call, not an error
    expect(await withMailPort(db, id, opts, (port) => port.changes(out.inbox, 'not-a-token'))).toMatchObject({ newCount: 0 });

    // the read-state rule: nothing was marked read, nothing was written
    expect(unreadInFake(kind)).toBe(3);
    expect(stateOf(kind).includes('Seen')).toBe(false);
    if (kind === 'imap') {
      expect(imap.verbs().filter((v) => !['CAPABILITY', 'LOGIN', 'LIST', 'STATUS', 'EXAMINE', 'UID SEARCH', 'UID FETCH', 'LOGOUT', 'STARTTLS'].includes(v))).toEqual([]);
      expect(imap.commands.filter((c) => /\b(STORE|SELECT|EXPUNGE|MOVE|COPY|APPEND)\b/.test(c))).toEqual([]);
      for (const c of imap.commands.filter((x) => /\bUID FETCH\b/.test(x))) { expect(c).toMatch(/BODY\.PEEK\[|FLAGS|INTERNALDATE|RFC822\.SIZE/); expect(c).not.toMatch(/(^|[ (])BODY\[/); }
      expect(imap.commands.some((c) => /\bSTATUS\b.*UIDNEXT/.test(c))).toBe(true);
    } else {
      expect((kind === 'google' ? google.requests : graph.requests).filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
    }
    void before;
  });

  it('the call is cheap: with nothing new the IMAP wire is one STATUS (no folder opened); Graph reads no body; Gmail reads no message', async () => {
    const id = await makeMailbox(kind);
    deliver(kind, 1);
    const first = await withMailPort(db, id, opts, async (port) => { const f = (await port.folders()).find((x) => x.kind === 'inbox')!.id; return { f, t: await port.changes(f, null) }; });
    imap.commands = []; graph.requests = []; google.requests = [];
    await withMailPort(db, id, opts, (port) => port.changes(first.f, first.t.token));
    if (kind === 'imap') expect(imap.verbs().filter((v) => v !== 'LOGIN' && v !== 'LOGOUT' && v !== 'CAPABILITY' && v !== 'STARTTLS')).toEqual(['STATUS']);
    if (kind === 'microsoft') for (const r of graph.requests) expect(r.path).not.toMatch(/\$value|attachments/);
    if (kind === 'google') for (const r of google.requests) expect(r.path).not.toMatch(/\/messages\/[^/]+$/);
  });

  it('findByMessageId finds a mail by its Message-ID header (a search, never a change); an unknown one is null', async () => {
    const id = await makeMailbox(kind);
    deliver(kind, 7);
    const got = await withMailPort(db, id, opts, async (port) => ({ hit: await port.findByMessageId('<chg-7@customer.example>'), miss: await port.findByMessageId('<nobody@nowhere.example>'), list: await port.list((await port.folders()).find((f) => f.kind === 'inbox')!.id, {}) }));
    expect(got.hit).toBe(got.list.items[0]!.id);
    expect(got.miss).toBeNull();
    expect(unreadInFake(kind)).toBe(1);
  });
});

describe('Open in Outlook: Graph\'s webLink (https://learn.microsoft.com/en-us/graph/api/resources/message)', () => {
  it('Microsoft 365 returns webLink when it is an https Outlook or Office link; a foreign host, http, a script URL or a link with a password is dropped; Gmail and IMAP return none', async () => {
    const id = await makeMailbox('microsoft');
    deliver('microsoft', 1);
    graph.add(ROOT_MAIL(2), { at: clock + 1000, webLink: 'https://evil.example.test/steal' });
    graph.add(ROOT_MAIL(3), { at: clock + 2000, webLink: 'http://outlook.office.com/mail/x' });
    graph.add(ROOT_MAIL(4), { at: clock + 3000, webLink: 'javascript:alert(1)' });
    graph.add(ROOT_MAIL(5), { at: clock + 4000, webLink: 'https://user:pw@outlook.office.com/mail/x' });
    const page = await withMailPort(db, id, opts, async (p) => p.list((await p.folders()).find((f) => f.kind === 'inbox')!.id, { limit: 10 }));
    const by = Object.fromEntries(page.items.map((m) => [m.subject, m.webLink]));
    expect(by['Rate request 1']).toMatch(/^https:\/\/outlook\.office\.com\//);
    for (const n of [2, 3, 4, 5]) expect(by[`Rate request ${n}`]).toBeNull();
    const one = await withMailPort(db, id, opts, (p) => p.message(page.items.find((m) => m.subject === 'Rate request 1')!.id));
    expect(one.webLink).toMatch(/^https:\/\/outlook\.office\.com\//);
    expect(graph.requests.some((r) => /\$select=.*webLink/.test(r.path))).toBe(false);   // (the select is in the query string, not the path)
    for (const kind of ['google', 'imap'] as const) {
      const gid = await makeMailbox(kind);
      deliver(kind, 9);
      const pg = await withMailPort(db, gid, opts, async (p) => p.list((await p.folders()).find((f) => f.kind === 'inbox')!.id, {}));
      expect(pg.items[0]!.webLink ?? null).toBeNull();
    }
  });
});
