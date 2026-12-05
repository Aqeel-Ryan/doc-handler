import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import { clearOutlookCaches, type GoogleConfig, type MicrosoftConfig } from '../src/index.ts';
import { imapMessageId, withMailPort, type InboxOptions } from '../src/inbox/index.ts';
import { MailReadOnly, MailUnavailable } from '../src/inbox/types.ts';
import { ComposeGone, ComposeInvalid, withComposePort, type ComposeOptions, type ComposePort, type SourceMail } from '../src/compose/index.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';
import { FakeImap, FakeSmtp, makeCert, type TestCert } from './fake-imap.ts';
import { mime, passwordFor, tokensFor } from './sync-kit.ts';
import { FooterUnavailable } from '../src/compose/index.ts';
import { png } from './footer-fixtures.ts';

/**
 * Composing ordinary mail (step 3c), per provider, against the fakes (no real Microsoft, Google or IMAP account): reply, reply all and forward drafts with the right recipients, subject and
 * threading headers; a draft changed and deleted; Send consumes the draft and the fake shows exactly ONE message sent; a second Send is "gone" (already sent); the provider down leaves the draft;
 * the read tier refuses; composing never marks other mail read; files: the caps, and the bytes pass through memory.
 */
type Kind = 'microsoft' | 'google' | 'imap';
const KINDS: Kind[] = ['microsoft', 'google', 'imap'];
let db: Db, tenant: string, user: string;
let google: FakeGoogle, graph: FakeGraph, imap: FakeImap, smtp: FakeSmtp, cert: TestCert;
let gcfg: GoogleConfig, mcfg: MicrosoftConfig;
let opts: ComposeOptions & InboxOptions;
const inTenant = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(db, tenant, f);
const OWN = (k: Kind) => `${k}-me@acme.example`;
const COMMON = 'rfq@acme.example';

async function makeMailbox(provider: Kind, over: { tier?: 'read' | 'manage'; kind?: 'personal' | 'common'; user?: string } = {}): Promise<string> {
  const id = randomUUID();
  const kind = over.kind ?? 'personal';
  const token = provider === 'google' ? tokensFor(id, google.accessToken) : provider === 'microsoft' ? tokensFor(id, graph.accessToken) : null;
  const pw = provider === 'imap' ? passwordFor(id, imap.password) : null;
  const address = kind === 'common' ? COMMON : OWN(provider);
  await inTenant(async (tx) => {
    if (kind === 'common') await tx.query(`UPDATE mailbox SET status = 'disconnected' WHERE kind = 'common'`);
    await tx.query(
      `INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, token_ciphertext, password_ciphertext, imap_host, imap_port, imap_security, username, smtp_host, smtp_port, smtp_security, sync_state, window_start, mail_tier, send_allowed, sent_folder, save_sent_copy)
       VALUES ($1, app_current_tenant(), $2, $3, $4, $5, 'connected', $6, $7, $8, $9, $10, $11, $12, $13, $14, 'active', now() - interval '2 hours', $15, $16, $17, true)`,
      [id, over.user ?? user, kind, provider, `${address.replace('@', `.${id.slice(0, 4)}@`)}`, token, pw, provider === 'imap' ? 'localhost' : null, provider === 'imap' ? imap.port : null, provider === 'imap' ? 'tls' : null, provider === 'imap' ? imap.username : null,
        provider === 'imap' ? 'localhost' : null, provider === 'imap' ? smtp.port : null, provider === 'imap' ? 'tls' : null, over.tier ?? 'manage', kind === 'personal', provider === 'imap' ? 'Sent' : null]);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
    // the address of the mailbox row is unique per company; the port uses the row's own address, so tests compare with it
  });
  return id;
}
const addressOf = (id: string) => inTenant(async (tx) => (await tx.query(`SELECT address FROM mailbox WHERE id = $1`, [id])).rows[0].address as string);

beforeAll(async () => {
  db = appDb();
  tenant = await makeCompany();
  user = await inTenant((tx) => makeUser(tx));
  cert = await makeCert();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  imap = await new FakeImap(cert).start();
  smtp = await new FakeSmtp(cert).start();
  smtp.username = imap.username; smtp.password = imap.password;
  gcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base };
  mcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base };
  opts = { google: gcfg, microsoft: mcfg, imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } };
});
afterAll(async () => { await Promise.all([google.stop(), graph.stop(), imap.stop(), smtp.stop()]); await closeDbs(); });
beforeEach(() => {
  google.messages = []; google.requests = []; google.drafts.clear(); google.sent = []; google.failDraftSend = false; google.accessToken = 'at-1'; google.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.modify';
  graph.messages = []; graph.requests = []; graph.sent = []; graph.created = []; graph.failSend = false; graph.createFlipsRead = false; graph.accessToken = 'ms-at-1';
  graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send';
  for (const f of imap.folders) { f.mails = []; f.uidNext = 1; }
  imap.commands = []; smtp.sent = []; smtp.failNextSend = false; imap.move = true;
  clearOutlookCaches();
});

const BUYER = 'buyer@customer.example', PEER = 'peer@customer.example', CC1 = 'cc1@customer.example';
const srcMail = (own: string) => mime({ id: 'src-1@customer.example', subject: 'RE: Rate request FCL', fromName: 'Buyer One', from: BUYER, to: `${own}, ${PEER}`, extra: [`Cc: ${CC1}`, 'In-Reply-To: <root-0@customer.example>', 'References: <root-0@customer.example>'],
  body: 'Please quote 1x40HC Jebel Ali to Hamad.', attach: [{ name: 'pl.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 fake') }] });

/** Puts the source mail in the mailbox and returns its inbox id. */
async function seed(kind: Kind, mailbox: string, raw: string): Promise<string> {
  if (kind === 'google') return google.add(raw, { labelIds: ['INBOX', 'UNREAD'], threadId: 'th-1' }).id;
  if (kind === 'microsoft') { const m = graph.add(raw, { conversationId: 'conv-1', folder: 'inbox', isRead: false }); if (/pl\.pdf/.test(raw)) m.attachments = [{ id: 'att-src', name: 'pl.pdf', contentType: 'application/pdf', bytes: Buffer.from('%PDF-1.4 fake') }]; return m.id; }
  const m = imap.add(raw, { folder: 'INBOX' });
  void mailbox;
  return imapMessageId('INBOX', String(imap.folder('INBOX').uidValidity), m.uid);
}

const sourceOf = (mailbox: string, id: string, o: { sameMailbox?: boolean; fromCommon?: boolean } = {}): Promise<SourceMail> =>
  withMailPort(db, mailbox, opts, async (p) => {
    const message = await p.message(id, { showImages: false });
    return { id, sameMailbox: o.sameMailbox ?? true, fromCommon: o.fromCommon ?? false, message, fetchAttachment: async (aid) => { const a = await p.attachment(id, aid); return { name: a.name, type: a.type, bytes: a.bytes }; } };
  });

const compose = <T>(mailbox: string, f: (p: ComposePort) => Promise<T>) => withComposePort(db, mailbox, user, opts, (p) => f(p));
const draftsIn = (kind: Kind): number => kind === 'google' ? google.drafts.size : kind === 'microsoft' ? graph.messages.filter((m) => m.isDraft).length : imap.folder('Drafts').mails.length;
const sentCount = (kind: Kind): number => kind === 'google' ? google.sent.length : kind === 'microsoft' ? graph.sent.length : smtp.sent.length;
const sentRaw = (kind: Kind): string => kind === 'google' ? google.sent[0]!.raw : kind === 'microsoft' ? graph.sent[0]!.raw : smtp.sent[0]!.raw;

describe.each(KINDS)('composing on %s', (kind) => {
  let mb: string, own: string;
  beforeEach(async () => { mb = await makeMailbox(kind); own = await addressOf(mb); });

  it('a new draft is made in the provider, changed (HTML sanitised, a plain-text part made) and deleted', async () => {
    const d = await compose(mb, (p) => p.start({ kind: 'new' }));
    expect(draftsIn(kind)).toBe(1);
    expect(d.from).toBe(own);
    const saved = await compose(mb, (p) => p.save(d.id, { to: [BUYER, BUYER.toUpperCase()], cc: [CC1], subject: 'Quote\r\nBcc: evil@x.test', html: '<p>Hello <b>buyer</b></p><script>alert(1)</script><img src="https://tracker.example/p.gif">' }));
    expect(saved.to).toEqual([BUYER]);   // trimmed, lower-cased, no duplicate
    expect(saved.cc).toEqual([CC1]);
    expect(saved.subject).toBe('Quote Bcc: evil@x.test');   // a line break can never start another header
    expect(saved.html).not.toMatch(/script|tracker\.example/);
    expect(saved.text).toBe('Hello buyer');
    expect(draftsIn(kind)).toBe(1);   // changed in place (or replaced), never duplicated
    await expect(compose(mb, (p) => p.save(saved.id, { to: ['not-an-address'] }))).rejects.toBeInstanceOf(ComposeInvalid);
    await compose(mb, (p) => p.remove(saved.id));
    expect(draftsIn(kind)).toBe(0);
    await expect(compose(mb, (p) => p.get(saved.id))).rejects.toBeInstanceOf(ComposeGone);
  });

  it('a reply, a reply all and a forward carry the right recipients, subject, headers and (forward) files', async () => {
    const id = await seed(kind, mb, srcMail(own));
    const src = await sourceOf(mb, id);
    const base = { commonAddress: null, ccCommon: false, source: src };
    const reply = await compose(mb, (p) => p.start({ kind: 'reply', ...base }));
    expect(reply.to).toEqual([BUYER]);
    expect(reply.cc).toEqual([]);
    expect(reply.subject).toBe('Re: Rate request FCL');   // "RE:" once, never "Re: RE:"
    expect(reply.html).toMatch(/Please quote/);   // the original is quoted under the person's words
    if (kind !== 'microsoft') { expect(reply.inReplyTo).toBe('<src-1@customer.example>'); expect(reply.references).toEqual(['<root-0@customer.example>', '<src-1@customer.example>']); }
    const all = await compose(mb, (p) => p.start({ kind: 'replyAll', ...base }));
    expect(all.to).toEqual([BUYER, PEER]);   // our own address is not in it
    expect(all.cc).toEqual([CC1]);
    const fwd = await compose(mb, (p) => p.start({ kind: 'forward', ...base }));
    expect(fwd.to).toEqual([]);
    expect(fwd.subject).toBe('Fwd: Rate request FCL');
    expect(fwd.attachments.map((a) => a.name)).toEqual(['pl.pdf']);
    expect(fwd.inReplyTo).toBeNull();
    expect(draftsIn(kind)).toBe(3);
  });

  it('reading, replying and composing never mark any mail read (the original is not marked answered either)', async () => {
    graph.createFlipsRead = true;   // Graph's createReply has been seen to mark the source read: the port puts the state back
    const id = await seed(kind, mb, srcMail(own));
    const before = kind === 'imap' ? imap.flagsSnapshot() : '';
    const src = await sourceOf(mb, id);
    await compose(mb, (p) => p.start({ kind: 'reply', commonAddress: null, ccCommon: false, source: src }));
    await compose(mb, (p) => p.start({ kind: 'forward', commonAddress: null, ccCommon: false, source: src }));
    if (kind === 'microsoft') expect(graph.messages.find((m) => m.id === id)!.isRead).toBe(false);
    if (kind === 'google') expect(google.messages.find((m) => m.id === id)!.labelIds).toContain('UNREAD');
    if (kind === 'imap') {
      const inbox = imap.folder('INBOX').mails[0]!;
      expect([...inbox.flags]).toEqual([]);   // no \Seen, no \Answered
      expect(imap.flagsSnapshot().includes('Answered')).toBe(false);
      void before;
    }
  });

  it('a reply to mail of the common mailbox is made in the person\'s own mailbox, the common address in Cc, and the reply-all list holds neither the person nor the common mailbox', async () => {
    // the common mailbox is another mailbox: its mail is read through its own port; the draft is made in the own mailbox (not "same mailbox")
    const id = await seed(kind, mb, mime({ id: 'c-1@customer.example', subject: 'Enquiry', from: BUYER, to: COMMON, extra: [`Cc: ${PEER}`] }));
    const src = await sourceOf(mb, id, { sameMailbox: false, fromCommon: true });
    const all = await compose(mb, (p) => p.start({ kind: 'replyAll', commonAddress: COMMON, ccCommon: true, source: src }));
    expect(all.to).toEqual([BUYER]);
    expect(all.cc).toEqual([PEER, COMMON]);
    expect(all.to).not.toContain(own);
    const off = await compose(mb, (p) => p.start({ kind: 'reply', commonAddress: COMMON, ccCommon: false, source: src }));
    expect(off.cc).toEqual([]);
  });

  it('Send consumes the draft: ONE message is sent; a second click finds no draft (already sent)', async () => {
    const id = await seed(kind, mb, srcMail(own));
    const src = await sourceOf(mb, id);
    const d = await compose(mb, (p) => p.start({ kind: 'reply', commonAddress: null, ccCommon: false, source: src }));
    const ready = await compose(mb, (p) => p.save(d.id, { html: '<p>Rate attached.</p>', bcc: ['hidden@x.test'] }));
    await compose(mb, (p) => p.sendDraft(ready.id));
    expect(sentCount(kind)).toBe(1);
    const raw = sentRaw(kind);
    expect(raw).toMatch(/Subject: Re: Rate request FCL/);
    expect(raw).toMatch(/buyer@customer\.example/);
    if (kind !== 'microsoft') expect(raw).toMatch(/In-Reply-To: <src-1@customer\.example>/);
    if (kind === 'imap') {
      expect(smtp.sent[0]!.to).toEqual(expect.arrayContaining([BUYER, 'hidden@x.test']));   // Bcc went in the envelope
      expect(smtp.sent[0]!.raw).not.toMatch(/^Bcc:/im);   // and not in what the others read
    }
    expect(draftsIn(kind)).toBe(0);
    await expect(compose(mb, (p) => p.sendDraft(ready.id))).rejects.toSatisfy((e: unknown) => e instanceof ComposeGone || e instanceof ComposeInvalid);
    expect(sentCount(kind)).toBe(1);   // still exactly one
  });

  it('with the provider down the draft stays and nothing is lost; the next click sends it once', async () => {
    const d = await compose(mb, (p) => p.start({ kind: 'new' }));
    const ready = await compose(mb, (p) => p.save(d.id, { to: [BUYER], subject: 'Hello', text: 'Hi' }));
    if (kind === 'microsoft') graph.failSend = true; else if (kind === 'google') google.failDraftSend = true; else smtp.failNextSend = true;
    await expect(compose(mb, (p) => p.sendDraft(ready.id))).rejects.toBeInstanceOf(MailUnavailable);
    expect(sentCount(kind)).toBe(0);
    expect(draftsIn(kind)).toBe(1);
    const again = await compose(mb, (p) => p.get(ready.id));
    expect(again.subject).toBe('Hello');
    graph.failSend = false; google.failDraftSend = false;
    await compose(mb, (p) => p.sendDraft(ready.id));
    expect(sentCount(kind)).toBe(1);
  });

  it('files: added and removed; 20 MB a file and 25 MB in all; a bad id is never touched', async () => {
    const d = await compose(mb, (p) => p.start({ kind: 'new' }));
    const one = await compose(mb, (p) => p.addAttachment(d.id, { name: 'rates.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 a rate sheet') }));
    expect(one.attachments.map((a) => a.name)).toEqual(['rates.pdf']);
    await expect(compose(mb, (p) => p.addAttachment(one.id, { name: 'big.bin', type: 'x', bytes: new Uint8Array(20 * 1024 * 1024 + 1) }))).rejects.toBeInstanceOf(ComposeInvalid);
    const next = await compose(mb, (p) => p.addAttachment(one.id, { name: 'a.bin', type: 'application/octet-stream', bytes: new Uint8Array(12 * 1024 * 1024).fill(97) }));
    const last = await compose(mb, (p) => p.addAttachment(next.id, { name: 'b.bin', type: 'application/octet-stream', bytes: new Uint8Array(12 * 1024 * 1024).fill(98) }));
    expect(last.attachments).toHaveLength(3);
    await expect(compose(mb, (p) => p.addAttachment(last.id, { name: 'c.bin', type: 'application/octet-stream', bytes: new Uint8Array(2 * 1024 * 1024) }))).rejects.toBeInstanceOf(ComposeInvalid);   // 24 MB + 2 MB > 25 MB
    const without = await compose(mb, (p) => p.removeAttachment(last.id, last.attachments[0]!.id));
    expect(without.attachments).toHaveLength(2);
    // a mail that is not a draft is refused, never changed or deleted
    const inbox = await seed(kind, mb, srcMail(own));
    await expect(compose(mb, (p) => p.remove(inbox))).rejects.toSatisfy((e: unknown) => e instanceof ComposeGone || e instanceof ComposeInvalid);
    await expect(compose(mb, (p) => p.save(inbox, { subject: 'x' }))).rejects.toSatisfy((e: unknown) => e instanceof ComposeGone || e instanceof ComposeInvalid);
  }, 60_000);

  it('a mailbox on the read tier, or a common mailbox, refuses with MailReadOnly before any provider call', async () => {
    const reader = await makeMailbox(kind, { tier: 'read' });
    graph.requests = []; google.requests = []; imap.commands = [];
    await expect(compose(reader, (p) => p.start({ kind: 'new' }))).rejects.toBeInstanceOf(MailReadOnly);
    const common = await makeMailbox(kind, { kind: 'common', tier: 'read' });
    await expect(compose(common, (p) => p.start({ kind: 'new' }))).rejects.toBeInstanceOf(MailReadOnly);
    expect(graph.requests.filter((r) => r.method !== 'POST' || r.path !== '/token')).toEqual([]);
    expect(google.requests).toEqual([]);
    expect(imap.commands).toEqual([]);
  });

  it('a person cannot compose in another person\'s mailbox', async () => {
    const other = await inTenant((tx) => makeUser(tx));
    await expect(withComposePort(db, mb, other, opts, (p) => p.start({ kind: 'new' }))).rejects.toBeInstanceOf(MailReadOnly);
  });
});

describe('a sign-in the provider no longer accepts', () => {
  it('shows "reconnect needed" as it does for reading: the mailbox is marked and nothing is composed', async () => {
    const mb = await makeMailbox('microsoft');
    graph.accessToken = 'ms-at-rotated';   // the stored token is refused (401)
    const { MailNeedsReconnect } = await import('../src/inbox/types.ts');
    await expect(compose(mb, (p) => p.start({ kind: 'new' }))).rejects.toBeInstanceOf(MailNeedsReconnect);
    expect((await inTenant(async (tx) => (await tx.query(`SELECT status FROM mailbox WHERE id = $1`, [mb])).rows[0])).status).toBe('reconnect_needed');
  });
});

describe('the compose door itself', () => {
  it('refuses a call outside the whitelist and a call without a grant, before any request', async () => {
    const { Outlook } = await import('../src/microsoft.ts');
    const { Gmail } = await import('../src/google.ts');
    const tokens = { access_token: graph.accessToken, refresh_token: 'rt', expires_at: Date.now() + 3_600_000, scope: '' };
    const o = new Outlook(mcfg, tokens, async () => {});
    const g = new Gmail(gcfg, { ...tokens, access_token: google.accessToken }, async () => {});
    const grant = { kind: 'compose_click' as const, userId: 'u' };
    graph.requests = []; google.requests = [];
    await expect(o.compose({} as never, { method: 'POST', path: '/v1.0/me/messages' })).rejects.toThrow(/no person/);
    await expect(o.compose(grant, { method: 'POST', path: '/v1.0/me/sendMail', json: {} })).rejects.toThrow(/not allowed/);
    await expect(o.compose(grant, { method: 'DELETE', path: '/v1.0/me/mailFolders/inbox' })).rejects.toThrow(/not allowed/);
    await expect(o.compose(grant, { method: 'PATCH', path: '/v1.0/me/messages/abc', json: { flag: { flagStatus: 'flagged' } } })).rejects.toThrow(/subject, body and recipients/);
    await expect(g.compose({} as never, 'POST', '/gmail/v1/users/me/drafts')).rejects.toThrow(/no person/);
    await expect(g.compose(grant, 'POST', '/gmail/v1/users/me/messages/abc/trash')).rejects.toThrow(/not allowed/);
    await expect(g.compose(grant, 'DELETE', '/gmail/v1/users/me/messages/abc')).rejects.toThrow(/not allowed/);
    expect(graph.requests.length + google.requests.length).toBe(0);
  });
});


// ── step 3c part 2: the footer (decision 36) on ordinary mail: it is part of the draft the provider holds, from the moment the draft is made ──
/** A tiny object store for these tests (the mail package does not depend on @spot/storage). */
class MemoryStore { private m = new Map<string, Uint8Array>(); async put(k: string, b: Uint8Array, _t: string) { this.m.set(k, b); } async get(k: string) { const b = this.m.get(k); if (!b) throw new Error('no such key'); return b; } }

describe.each(KINDS)('the footer on an ordinary draft on %s', (kind) => {
  const LOGO = png(120, 40);
  let store: MemoryStore, ctx: ComposeOptions & InboxOptions;
  const footerFor = async (userId: string, lines: string[], withLogo: boolean) => {
    let key: string | null = null, sha: string | null = null;
    if (withLogo) {
      key = `footers/${tenant}/${userId}/${randomUUID()}.png`; await store.put(key, LOGO, 'image/png');
      sha = (await import('node:crypto')).createHash('sha256').update(LOGO).digest('hex');
    }
    await inTenant((tx) => tx.query(
      `INSERT INTO user_footer (tenant_id, user_id, text_lines, logo_key, logo_mime, logo_bytes_len, logo_width, logo_height, logo_sha256) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET text_lines = EXCLUDED.text_lines, logo_key = EXCLUDED.logo_key, logo_mime = EXCLUDED.logo_mime, logo_bytes_len = EXCLUDED.logo_bytes_len, logo_width = EXCLUDED.logo_width, logo_height = EXCLUDED.logo_height, logo_sha256 = EXCLUDED.logo_sha256`,
      [userId, lines, key, key ? 'image/png' : null, key ? LOGO.length : null, key ? 120 : null, key ? 40 : null, sha]));
  };
  beforeEach(async () => { store = new MemoryStore(); ctx = { ...opts, footerObjects: store }; await inTenant((tx) => tx.query(`DELETE FROM user_footer`)); });
  const asUser = <T>(mailbox: string, userId: string, f: (p: ComposePort) => Promise<T>, o: ComposeOptions = ctx) => withComposePort(db, mailbox, userId, o, (p) => f(p));

  it('a new draft carries the footer (escaped, one block per line, dir=auto), the logo as an INLINE cid picture, and the lines in the text part after "-- "', async () => {
    await footerFor(user, ['Sara <Coordinator>', 'Acme Freight W.L.L.', '+974 4400 0000'], true);
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new' }));
    expect(d.html).toContain('data-marsa-footer');
    expect(d.html).toContain('Sara &lt;Coordinator&gt;');
    expect(d.html).not.toContain('Sara <Coordinator>');
    expect(d.html).toMatch(/<div dir="auto">Acme Freight W\.L\.L\.<\/div>/);
    expect(d.html).toContain('src="cid:marsa-footer-logo"');
    expect(d.html).not.toMatch(/src="https?:/);
    // Graph keeps the HTML only (Outlook makes the text part itself), so the "-- " line is the MIME providers' (Gmail, IMAP)
    expect(d.text).toMatch(kind === 'microsoft' ? /Sara <Coordinator>\nAcme Freight W\.L\.L\.\n\+974 4400 0000/ : /-- \nSara <Coordinator>\nAcme Freight W\.L\.L\.\n\+974 4400 0000/);
    expect(d.attachments).toEqual([expect.objectContaining({ inline: true, type: 'image/png', size: LOGO.length })]);
    expect(d.attachmentBytes).toBe(0);   // the logo is not one of the person's files
  });

  it('an ARABIC footer is kept as written and each line sets its own direction', async () => {
    await footerFor(user, ['سارة الأحمد', 'منسقة الشحن', 'شركة الخليج للشحن'], false);
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new' }));
    expect(d.html).toContain('<div dir="auto">سارة الأحمد</div>');
    expect(d.text).toContain(kind === 'microsoft' ? 'سارة الأحمد\nمنسقة الشحن' : '-- \nسارة الأحمد\nمنسقة الشحن');
    expect(d.attachments).toEqual([]);
  });

  it('a person with no footer gets none: the draft is exactly what it was before', async () => {
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new' }));
    expect(d.html).not.toContain('data-marsa-footer');
    expect(d.text).not.toContain('-- ');
    expect(d.attachments).toEqual([]);
  });

  it('a footer is the PERSON\'S OWN: another person\'s footer is never put on this person\'s draft', async () => {
    const other = await inTenant((tx) => makeUser(tx));
    await footerFor(other, ['Omar Other'], false);
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new' }));
    expect(d.html + d.text).not.toContain('Omar Other');
  });

  it('a reply and a forward carry the footer above the quoted original', async () => {
    await footerFor(user, ['Sara Coordinator'], true);
    const mb = await makeMailbox(kind);
    const own = await addressOf(mb);
    const id = await seed(kind, mb, srcMail(own));
    for (const k of ['reply', 'forward'] as const) {
      const src = await sourceOf(mb, id);
      const d = await asUser(mb, user, (p) => p.start({ kind: k, source: src, commonAddress: null, ccCommon: false }));
      expect(d.html, k).toContain('data-marsa-footer');
      expect(d.html.indexOf('data-marsa-footer'), k).toBeLessThan(d.html.indexOf('Please quote'));
      expect(d.text, k).toContain(kind === 'microsoft' ? 'Sara Coordinator' : '-- \nSara Coordinator');
      expect(d.attachments.filter((a) => a.inline), k).toHaveLength(1);
    }
  });

  it('storage down: the logo cannot be read, so NO draft is made (plain failure, nothing half done)', async () => {
    await footerFor(user, ['Sara'], true);
    const mb = await makeMailbox(kind);
    const before = draftsIn(kind);
    const down: ComposeOptions = { ...opts, footerObjects: { get: async () => { throw new Error('connect ECONNREFUSED'); } } };
    await expect(asUser(mb, user, (p) => p.start({ kind: 'new' }), down)).rejects.toBeInstanceOf(FooterUnavailable);
    await expect(asUser(mb, user, (p) => p.start({ kind: 'new' }), { ...opts, footerObjects: null })).rejects.toBeInstanceOf(FooterUnavailable);
    expect(draftsIn(kind)).toBe(before);
    // a footer WITHOUT a logo needs no storage at all
    await footerFor(user, ['Sara'], false);
    await expect(asUser(mb, user, (p) => p.start({ kind: 'new' }), { ...opts, footerObjects: null })).resolves.toMatchObject({ html: expect.stringContaining('data-marsa-footer') });
  });

  it('send-new: the words the person wrote come first and the footer goes after them (also the cid logo)', async () => {
    await footerFor(user, ['Sara'], true);
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new', initial: { html: '<div dir="auto">My words</div>', text: 'My words' } }));
    expect(d.html.indexOf('My words')).toBeLessThan(d.html.indexOf('data-marsa-footer'));
    expect(d.text.indexOf('My words')).toBeLessThan(d.text.indexOf('Sara'));
    expect(d.attachments.filter((x) => x.inline)).toHaveLength(1);
  });

  it('a person may delete the footer from one mail by editing the draft: no rule puts it back', async () => {
    await footerFor(user, ['Sara'], false);
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new' }));
    const saved = await asUser(mb, user, (p) => p.save(d.id, { to: [BUYER], html: '<p>Just this</p>' }));
    expect(saved.html).not.toContain('data-marsa-footer');
    expect((await asUser(mb, user, (p) => p.get(saved.id))).html).not.toContain('data-marsa-footer');
  });

  it('a footer that was in the draft stays through an edit of the words around it (the marker and the logo reference pass the editor\'s cleaning)', async () => {
    await footerFor(user, ['Sara'], true);
    const mb = await makeMailbox(kind);
    const d = await asUser(mb, user, (p) => p.start({ kind: 'new' }));
    const saved = await asUser(mb, user, (p) => p.save(d.id, { html: `<p>Hello</p>${d.html}` }));
    expect(saved.html).toContain('data-marsa-footer');
    expect(saved.html).toContain('cid:marsa-footer-logo');
    expect(saved.attachments.filter((a) => a.inline)).toHaveLength(1);
  });
});
