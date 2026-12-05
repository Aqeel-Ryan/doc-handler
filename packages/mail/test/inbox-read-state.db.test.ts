import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import { clearOutlookCaches, pollMailbox, type GoogleConfig, type MailItem, type MicrosoftConfig, type PollOptions } from '../src/index.ts';
import { imapFolderId, withMailPort, type InboxOptions } from '../src/inbox/index.ts';
import { manageMessage } from '../src/inbox/manage.ts';
import { InboxNotFound, MailReadOnly, MailUnavailable } from '../src/inbox/types.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from './fake-imap.ts';
import { mime, passwordFor, tokensFor } from './sync-kit.ts';

/**
 * THE READ-STATE RULE (decision 31), proved per provider against the fakes (no real Microsoft, Google or IMAP account):
 *   - after MARSA read NEW mail through (a) the inbox read port (folders, list, search, message, conversation, attachment) and (b) the intake sync, every mail is STILL UNREAD in the
 *     fake mailbox, no write request reached the provider (Graph and Gmail), and the IMAP wire shows EXAMINE and BODY.PEEK only (never SELECT, STORE, a bare BODY[], RFC822);
 *   - the unread count the port returns is the mailbox's own;
 *   - only the person's explicit call (manageMessage: read, unread, flag, archive) changes the state, and only with the 'manage' tier on a personal mailbox.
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

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HTML = '<p>Hello <b>team</b></p><script>alert(1)</script><img src="cid:logo1"><img src="https://tracker.example/p.gif">';

/** One shape of fixture for the three providers: two new unread mails, one of them HTML with an inline picture and a PDF, and a two-mail thread. */
function seed(kind: 'google' | 'microsoft' | 'imap') {
  const root = '<root-1@customer.example>';
  const first = mime({ id: 'root-1@customer.example', subject: 'Rate request FCL', fromName: 'Buyer One', from: 'buyer@customer.example', body: 'Please quote 1x40HC Jebel Ali to Hamad, ready 10 Dec.' });
  const reply = mime({ id: 'reply-2@customer.example', subject: 'Re: Rate request FCL', from: 'buyer@customer.example', body: 'Any news on the rate?', extra: [`In-Reply-To: ${root}`, `References: ${root}`] });
  const other = mime({ id: 'html-3@customer.example', subject: 'Packing list', from: 'ops@carrier.example', html: HTML, attach: [{ name: 'pl.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 fake') }] });
  const at = (m: number) => ago(m);
  if (kind === 'google') {
    google.add(first, { labelIds: ['INBOX', 'UNREAD'], at: at(30), threadId: 'th-1' });
    google.add(reply, { labelIds: ['INBOX', 'UNREAD'], at: at(20), threadId: 'th-1' });
    google.add(other, { labelIds: ['INBOX', 'UNREAD'], at: at(10), threadId: 'th-2' });
  } else if (kind === 'microsoft') {
    graph.add(first, { at: at(30), conversationId: 'conv-1' });
    graph.add(reply, { at: at(20), conversationId: 'conv-1' });
    graph.add(other, { at: at(10), conversationId: 'conv-2', bodyHtml: HTML, attachments: [
      { id: 'att-logo', name: 'logo.png', contentType: 'image/png', isInline: true, contentId: '<logo1>', bytes: PNG },
      { id: 'att-pl', name: 'pl.pdf', contentType: 'application/pdf', bytes: Buffer.from('%PDF-1.4 fake') }] });
  } else {
    imap.add(first, { at: new Date(at(30)) });
    imap.add(reply, { at: new Date(at(20)) });
    imap.add(other.replace('Content-Type: multipart/mixed', 'Content-Type: multipart/mixed'), { at: new Date(at(10)) });
  }
}

const unreadInFake = (kind: 'google' | 'microsoft' | 'imap'): number =>
  kind === 'google' ? google.messages.filter((m) => m.labelIds.includes('INBOX') && m.labelIds.includes('UNREAD')).length
  : kind === 'microsoft' ? graph.messages.filter((m) => m.parentFolderId === graph.folderId('inbox') && !m.isRead).length
  : imap.folder().mails.filter((m) => !m.flags.has('\\Seen')).length;
const writesInFake = (kind: 'google' | 'microsoft' | 'imap') =>
  kind === 'google' ? google.forbiddenWrites() : kind === 'microsoft' ? graph.forbiddenWrites() : imap.commands.filter((c) => /\b(STORE|EXPUNGE|MOVE|COPY|APPEND|DELETE|CREATE|RENAME|SELECT)\b/.test(c));
const stateOf = (kind: 'google' | 'microsoft' | 'imap') => (kind === 'google' ? JSON.stringify(google.messages.map((m) => [m.id, m.labelIds])) : kind === 'microsoft' ? JSON.stringify(graph.messages.map((m) => [m.id, m.isRead, m.flagged, m.parentFolderId])) : imap.flagsSnapshot());

describe.each(['microsoft', 'google', 'imap'] as const)('%s: the read-state rule', (kind) => {
  const folderOf = (list: Array<{ id: string; kind: string }>) => list.find((f) => f.kind === 'inbox')!.id;

  it('(a) reading through the inbox port leaves every mail unread, makes no write, and the unread count is the mailbox\'s own', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const before = stateOf(kind);
    expect(unreadInFake(kind)).toBe(3);
    imap.commands = []; graph.requests = []; google.requests = [];

    const out = await withMailPort(db, id, opts, async (port) => {
      const folders = await port.folders();
      const inbox = folderOf(folders);
      const page = await port.list(inbox, { limit: 10 });
      const found = await port.list(inbox, { limit: 10, q: 'Packing' });
      const html = page.items.find((m) => m.subject === 'Packing list')!;
      const msg = await port.message(html.id);
      const reply = page.items.find((m) => m.subject.startsWith('Re:'))!;
      const conv = await port.conversation(reply.threadId!);
      const pdf = msg.attachments.find((a) => a.name === 'pl.pdf')!;
      const bytes = await port.attachment(html.id, pdf.id);
      return { folders, page, found, msg, conv, bytes };
    });

    // what the person sees
    expect(out.page.items.map((m) => m.subject)).toEqual(['Packing list', 'Re: Rate request FCL', 'Rate request FCL']);   // newest first
    expect(out.page.items.every((m) => m.read === false)).toBe(true);
    expect(out.page.items[2]!.from).toMatchObject({ address: 'buyer@customer.example', name: 'Buyer One' });
    expect(out.page.items[2]!.preview).toContain('quote 1x40HC');
    expect(out.page.items[0]!.hasAttachments).toBe(true);
    expect(out.found.items.map((m) => m.subject)).toEqual(['Packing list']);
    expect(out.msg.html).not.toMatch(/<script|tracker\.example/);
    expect(out.msg.html).toContain('Hello');
    expect(out.msg.remoteImagesBlocked).toBe(1);
    expect(out.msg.attachments.some((a) => a.name === 'pl.pdf')).toBe(true);
    expect(out.conv.messages.map((m) => m.subject)).toEqual(['Rate request FCL', 'Re: Rate request FCL']);   // oldest first
    expect(Buffer.from(out.bytes.bytes).toString()).toContain('%PDF-1.4');
    if (kind === 'microsoft') expect(out.msg.html).toContain('data:image/png;base64,');   // the inline picture, by cid (Graph keeps it as an attachment)

    // the rule
    expect(unreadInFake(kind)).toBe(3);
    expect(stateOf(kind)).toBe(before);
    expect(writesInFake(kind)).toEqual([]);
    expect(out.folders.find((f) => f.kind === 'inbox')!.unread).toBe(unreadInFake(kind));
    if (kind === 'imap') {
      const fetches = imap.commands.filter((c) => /\bUID FETCH\b/.test(c));
      expect(fetches.length).toBeGreaterThan(0);
      for (const c of fetches) { expect(c).toMatch(/BODY\.PEEK\[/); expect(c).not.toMatch(/(^|[ (])BODY\[/); expect(c).not.toMatch(/RFC822(?!\.SIZE)/); }
      expect(imap.commands.some((c) => /\bEXAMINE\b/.test(c))).toBe(true);
      expect(imap.verbs().filter((v) => !['CAPABILITY', 'LOGIN', 'LIST', 'STATUS', 'EXAMINE', 'UID SEARCH', 'UID FETCH', 'LOGOUT', 'STARTTLS'].includes(v))).toEqual([]);
    } else {
      const reqs = kind === 'google' ? google.requests : graph.requests;
      expect(reqs.filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
    }
  });

  it('(b) the intake sync reads the new mail and leaves it unread, with no write', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const before = stateOf(kind);
    imap.commands = []; graph.requests = []; google.requests = [];
    const got: MailItem[] = [];
    const res = await pollMailbox(db, id, async (i) => { got.push(i); await i.attachments[0]?.bytes(); }, opts);
    expect(res).toMatchObject({ delivered: 3, stoppedBy: null });
    expect(got.map((g) => g.subject).sort()).toEqual(['Packing list', 'Rate request FCL', 'Re: Rate request FCL'].sort());
    expect(unreadInFake(kind)).toBe(3);
    expect(stateOf(kind)).toBe(before);
    expect(writesInFake(kind)).toEqual([]);
    if (kind === 'imap') {
      for (const c of imap.commands.filter((x) => /\bUID FETCH\b/.test(x))) { expect(c).not.toMatch(/(^|[ (])BODY\[/); expect(c).not.toMatch(/RFC822(?!\.SIZE)/); }
      expect(imap.verbs().filter((v) => !['CAPABILITY', 'LOGIN', 'LIST', 'STATUS', 'EXAMINE', 'UID SEARCH', 'UID FETCH', 'LOGOUT', 'STARTTLS'].includes(v))).toEqual([]);
    } else {
      expect((kind === 'google' ? google.requests : graph.requests).filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
    }
  });

  it('the person\'s own call marks read, then unread; the count follows; flag and archive work', async () => {
    const id = await makeMailbox(kind, { tier: 'manage' });
    if (kind === 'google') google.grantedScope += ' https://www.googleapis.com/auth/gmail.modify';
    if (kind === 'microsoft') graph.grantedScope += ' https://graph.microsoft.com/Mail.ReadWrite';
    if (kind === 'imap') imap.folders.push({ name: 'Archive', attrs: ['\\HasNoChildren', '\\Archive'], uidValidity: 5000, uidNext: 1, mails: [] });
    seed(kind);
    const list = () => withMailPort(db, id, opts, async (p) => { const f = folderOf(await p.folders()); return { items: (await p.list(f)).items, unread: (await p.folders()).find((x) => x.kind === 'inbox')!.unread }; });
    const first = (await list()).items.find((m) => m.subject === 'Rate request FCL')!;

    await manageMessage(db, id, first.id, { kind: 'read', read: true }, user, opts);
    let now = await list();
    expect(now.items.find((m) => m.subject === 'Rate request FCL')!.read).toBe(true);
    expect(now.unread).toBe(2);
    expect(unreadInFake(kind)).toBe(2);

    await manageMessage(db, id, first.id, { kind: 'read', read: false }, user, opts);
    now = await list();
    expect(now.items.find((m) => m.subject === 'Rate request FCL')!.read).toBe(false);
    expect(now.unread).toBe(3);

    await manageMessage(db, id, first.id, { kind: 'flag', flagged: true }, user, opts);
    expect((await list()).items.find((m) => m.subject === 'Rate request FCL')!.flagged).toBe(true);
    await manageMessage(db, id, first.id, { kind: 'flag', flagged: false }, user, opts);
    expect((await list()).items.find((m) => m.subject === 'Rate request FCL')!.flagged).toBe(false);

    await manageMessage(db, id, first.id, { kind: 'archive' }, user, opts);
    expect((await list()).items.map((m) => m.subject)).not.toContain('Rate request FCL');
    if (kind === 'imap') expect(imap.verbs()).toContain('UID MOVE');
    // reading the one that is left alone after all this still changes nothing
    expect(unreadInFake(kind)).toBe(2);
  });

  it('a mailbox connected read-only answers a plain refusal, and the mail is untouched', async () => {
    const id = await makeMailbox(kind, { tier: 'read' });
    seed(kind);
    const before = stateOf(kind);
    const one = await withMailPort(db, id, opts, async (p) => (await p.list(folderOf(await p.folders()))).items[0]!);
    await expect(manageMessage(db, id, one.id, { kind: 'read', read: true }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    expect(stateOf(kind)).toBe(before);
  });

  it('the tier says manage but the provider\'s grant is only for reading: the provider refuses and the answer is the same plain refusal', async () => {
    if (kind === 'imap') return;   // an IMAP login has no scopes: the server accepts the write
    const id = await makeMailbox(kind, { tier: 'manage' });
    seed(kind);
    const before = stateOf(kind);
    const one = await withMailPort(db, id, opts, async (p) => (await p.list(folderOf(await p.folders()))).items[0]!);
    await expect(manageMessage(db, id, one.id, { kind: 'read', read: true }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    expect(stateOf(kind)).toBe(before);
  });

  it('the common mailbox is never changed by one person (it stays on the read tier by a database rule)', async () => {
    await expect(makeMailbox(kind, { kind: 'common', tier: 'manage' })).rejects.toThrow(/mailbox_common_read_only|check constraint/);
    const id = await makeMailbox(kind, { kind: 'common', tier: 'read' });
    seed(kind);
    const one = await withMailPort(db, id, opts, async (p) => (await p.list(folderOf(await p.folders()))).items[0]!);
    await expect(manageMessage(db, id, one.id, { kind: 'read', read: true }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    await inTenant((tx) => tx.query(`UPDATE mailbox SET status = 'disconnected' WHERE id = $1`, [id]));   // one common mailbox per company
  });

  it('a mail that is gone is "not found", a provider that is down is "unavailable" (nothing is lost), and a stale id is refused', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const bad = kind === 'imap' ? `${imapFolderId('INBOX')}.1000.999` : 'does-not-exist';
    await expect(withMailPort(db, id, opts, (p) => p.message(bad))).rejects.toBeInstanceOf(InboxNotFound);
    await expect(withMailPort(db, id, opts, (p) => p.message('../../etc'))).rejects.toBeInstanceOf(InboxNotFound);
    if (kind === 'google') google.failNext = 5;
    if (kind === 'microsoft') graph.failNext = 20;
    if (kind === 'imap') await imap.stop();
    try {
      await expect(withMailPort(db, id, { ...opts, deadlineMs: 4000 }, (p) => p.folders())).rejects.toBeInstanceOf(MailUnavailable);
    } finally {
      if (kind === 'imap') { imap = await new FakeImap(cert).start(); }
      google.failNext = 0; graph.failNext = 0;
    }
  });
});

/**
 * The sender-side bulk headers (List-Unsubscribe, List-Id, Precedence bulk or list, Auto-Submitted) for the sorter: asked for in the SAME list call, as header fields, never the body, and never marking
 * anything read. Gmail (metadataHeaders on the messages.get the list already makes) and IMAP (BODY.PEEK[HEADER.FIELDS (...)] on the list's own FETCH) supply them; Microsoft Graph does not in the list call
 * (its internetMessageHeaders is the whole header block, only on $select: see docs/records/INBOX-3B.md), so there the signal is simply absent.
 */
describe.each(['microsoft', 'google', 'imap'] as const)('%s: bulk headers in the list call', (kind) => {
  it('the list item carries the four header flags where the provider gives them; the extra fetch never marks anything read; no write; the IMAP list stays on BODY.PEEK header fields', async () => {
    const id = await makeMailbox(kind);
    const bulk = mime({ id: 'bulk-1@vendor.example', subject: 'Container rates this week', from: 'promo@vendor.example', extra: ['List-Unsubscribe: <mailto:u@vendor.example>', 'List-Id: <weekly.vendor.example>', 'Precedence: bulk', 'Auto-Submitted: auto-generated'] });
    const plain = mime({ id: 'plain-1@customer.example', subject: 'Please quote', from: 'buyer@customer.example', extra: ['Auto-Submitted: no'] });
    if (kind === 'google') { google.add(bulk, { labelIds: ['INBOX', 'UNREAD'], at: ago(10), threadId: 'b1' }); google.add(plain, { labelIds: ['INBOX', 'UNREAD'], at: ago(5), threadId: 'b2' }); }
    else if (kind === 'microsoft') { graph.add(bulk, { at: ago(10), conversationId: 'b1' }); graph.add(plain, { at: ago(5), conversationId: 'b2' }); }
    else { imap.add(bulk, { at: new Date(ago(10)) }); imap.add(plain, { at: new Date(ago(5)) }); }
    const before = stateOf(kind);
    imap.commands = []; graph.requests = []; google.requests = [];
    const page = await withMailPort(db, id, opts, async (port) => port.list((await port.folders()).find((f) => f.kind === 'inbox')!.id, { limit: 10 }));
    const b = page.items.find((m) => m.subject === 'Container rates this week')!, p = page.items.find((m) => m.subject === 'Please quote')!;
    if (kind === 'microsoft') {
      expect(b.bulk).toBeUndefined();   // not cheap in the list call: the sorter simply lacks the signal here
      expect(graph.requests.some((r) => /internetMessageHeaders/i.test(r.path))).toBe(false);
    } else {
      expect(b.bulk).toEqual({ listUnsubscribe: true, listId: true, precedenceBulk: true, autoSubmitted: true, autoGenerated: true });
      expect(p.bulk).toBeUndefined();   // "Auto-Submitted: no" is not bulk
    }
    if (kind === 'imap') {
      const fetches = imap.commands.filter((c) => /\bUID FETCH\b/.test(c));
      expect(fetches.length).toBeGreaterThan(0);
      for (const c of fetches) { expect(c).toMatch(/BODY\.PEEK\[HEADER\.FIELDS \([^)]*LIST-UNSUBSCRIBE LIST-ID PRECEDENCE AUTO-SUBMITTED\)\]/); expect(c).not.toMatch(/(^|[ (])BODY\[/); expect(c).not.toMatch(/RFC822(?!\.SIZE)/); }
    }
    expect(unreadInFake(kind)).toBe(2);
    expect(stateOf(kind)).toBe(before);
    expect(writesInFake(kind)).toEqual([]);
  });
});
