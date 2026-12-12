// The inbox routes (step 3a, backend), over HTTP, against the fake Microsoft Graph, Gmail and IMAP servers (no real provider, no real account).
// What this file proves, per provider: the routes list and open mail LIVE; reading through the routes never marks anything read and sends no write to the provider; the unread count the API
// returns is the mailbox's own; only the person's own POST (read, unread, flag, unflag, archive) changes a mail; a mailbox connected read-only answers a plain 409; a provider that is down
// answers a plain 503; an attachment passes the malware scan and goes out as a download with nosniff. docs/records/INBOX-READ-STATE.md describes the rule and this evidence.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { clearOutlookCaches } from '@spot/mail';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from '../../../packages/mail/test/fake-imap.ts';
import { mime, passwordFor, tokensFor } from '../../../packages/mail/test/sync-kit.ts';
import { createApp } from '../src/app.module.ts';
import { INBOX_TEXT } from '../src/modules/inbox/inbox.strings.ts';
import { call, company, ins, q, server, type Who } from './access-walk.kit.ts';

type Kind = 'microsoft' | 'google' | 'imap';
let app: any, http: Server, cert: TestCert, google: FakeGoogle, graph: FakeGraph, imap: FakeImap;
let tenant = '', sara: Who, omar: Who, owner: Who, mina: Who, admin: Who, otherCoord: Who;
const saved = process.env.SPOT_RATE_LIMIT_SCALE;
const ago = (min: number) => Date.now() - min * 60_000;
const PDF = Buffer.from('%PDF-1.4 fake attachment');
const HTML = '<p>Hello <b>team</b></p><script>alert(1)</script><img src="https://tracker.example/p.gif">';

beforeAll(async () => {
  process.env.SPOT_RATE_LIMIT_SCALE = '1000';
  cert = await makeCert();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  imap = await new FakeImap(cert).start();
  const gcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base };
  const mcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base };
  app = await createApp({
    db: appDb(), now: () => new Date(), scanner: { scan: async (b) => ({ clean: !Buffer.from(b).toString().includes('EICAR') }) },
    inbox: { options: { google: gcfg, microsoft: mcfg, imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv }, deadlineMs: 4000 } },
  });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Inbox Freight', 'inbox-a.test', ['sara', 'omar'], { owner: 'plain', manager: 'mina' });
  tenant = a.tenant; [owner, sara, omar] = a.who as [Who, Who, Who]; admin = a.admin; mina = a.manager!;
  const b = await company('Inbox Other', 'inbox-b.test', ['bella']);
  otherCoord = b.who[1]!;
}, 120_000);
afterAll(async () => {
  http?.close();
  await Promise.all([google.stop(), graph.stop(), imap.stop()]);
  if (saved === undefined) delete process.env.SPOT_RATE_LIMIT_SCALE; else process.env.SPOT_RATE_LIMIT_SCALE = saved;
  await closeDbs();
});
beforeEach(() => {
  google.messages = []; google.requests = []; google.accessToken = 'at-1'; google.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly'; google.failNext = 0;
  graph.messages = []; graph.requests = []; graph.accessToken = 'ms-at-1'; graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read'; graph.failNext = 0;
  for (const f of imap.folders) { f.mails = []; f.uidNext = 1; }
  imap.folders = imap.folders.filter((f) => f.name !== 'Archive');
  imap.folders.push({ name: 'Archive', attrs: ['\\HasNoChildren', '\\Archive'], uidValidity: 5000, uidNext: 1, mails: [] });
  imap.commands = []; imap.move = true;
  clearOutlookCaches();
});

async function box(kind: Kind, over: { owner?: Who; tier?: 'read' | 'manage' } = {}): Promise<string> {
  const id = randomUUID();
  const who = over.owner ?? sara;
  const token = kind === 'google' ? tokensFor(id, google.accessToken) : kind === 'microsoft' ? tokensFor(id, graph.accessToken) : null;
  await ins(tenant, 'mailbox', {
    id, user_id: who.id, kind: 'personal', provider: kind, address: `${kind}-${id.slice(0, 6)}@inbox-a.test`, token_ciphertext: token, mail_tier: over.tier ?? 'manage',
    ...(kind === 'imap' ? { password_ciphertext: passwordFor(id, imap.password), imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls', username: imap.username } : {}),
  });
  await q(tenant, `INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant()) ON CONFLICT DO NOTHING`, [id]);
  return id;
}

function seed(kind: Kind) {
  const root = '<root-1@customer.example>';
  const first = mime({ id: 'root-1@customer.example', subject: 'Rate request FCL', fromName: 'Buyer One', from: 'buyer@customer.example', body: 'Please quote 1x40HC Jebel Ali to Hamad.' });
  const reply = mime({ id: 'reply-2@customer.example', subject: 'Re: Rate request FCL', from: 'buyer@customer.example', body: 'Any news?', extra: [`In-Reply-To: ${root}`, `References: ${root}`] });
  const other = mime({ id: 'html-3@customer.example', subject: 'Packing list', from: 'ops@carrier.example', html: HTML, attach: [{ name: 'pl.pdf', type: 'application/pdf', data: PDF }] });
  if (kind === 'google') {
    google.add(first, { labelIds: ['INBOX', 'UNREAD'], at: ago(30), threadId: 'th-1' }); google.add(reply, { labelIds: ['INBOX', 'UNREAD'], at: ago(20), threadId: 'th-1' }); google.add(other, { labelIds: ['INBOX', 'UNREAD'], at: ago(10), threadId: 'th-2' });
  } else if (kind === 'microsoft') {
    graph.add(first, { at: ago(30), conversationId: 'conv-1' }); graph.add(reply, { at: ago(20), conversationId: 'conv-1' });
    graph.add(other, { at: ago(10), conversationId: 'conv-2', bodyHtml: HTML, attachments: [{ id: 'att-pl', name: 'pl.pdf', contentType: 'application/pdf', bytes: PDF }] });
  } else {
    imap.add(first, { at: new Date(ago(30)) }); imap.add(reply, { at: new Date(ago(20)) }); imap.add(other, { at: new Date(ago(10)) });
  }
}
const unread = (kind: Kind) => kind === 'google' ? google.messages.filter((m) => m.labelIds.includes('INBOX') && m.labelIds.includes('UNREAD')).length
  : kind === 'microsoft' ? graph.messages.filter((m) => m.parentFolderId === graph.folderId('inbox') && !m.isRead).length : imap.folder().mails.filter((m) => !m.flags.has('\\Seen')).length;
const writes = (kind: Kind) => kind === 'google' ? google.forbiddenWrites() : kind === 'microsoft' ? graph.forbiddenWrites() : imap.commands.filter((c) => /\b(STORE|EXPUNGE|MOVE|COPY|APPEND|DELETE|SELECT)\b/.test(c));
const raw = async (path: string, who: Who) => { const r = await fetch(server.base + path, { headers: { cookie: who.cookie } }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };

describe.each(['microsoft', 'google', 'imap'] as const)('%s: the inbox routes', (kind) => {
  it('lists, searches and opens mail live; reading through the routes marks nothing read and writes nothing; the unread count is the mailbox\'s own', async () => {
    const id = await box(kind);
    seed(kind);
    imap.commands = [];
    const mine = await call('GET', '/inbox/mailboxes', sara);
    expect(mine.status).toBe(200);
    expect(mine.json.items.find((m: { id: string }) => m.id === id)).toMatchObject({ kind: 'personal', provider: kind, tier: 'manage', canManage: true });

    const folders = await call('GET', `/inbox/${id}/folders`, sara);
    expect(folders.status, JSON.stringify(folders.json)).toBe(200);
    const inbox = folders.json.folders.find((f: { kind: string }) => f.kind === 'inbox');
    expect(inbox.unread).toBe(3);

    const list = await call('GET', `/inbox/${id}/messages?folder=${encodeURIComponent(inbox.id)}&limit=2`, sara);
    expect(list.status, JSON.stringify(list.json)).toBe(200);
    expect(list.json.items.map((m: { subject: string }) => m.subject)).toEqual(['Packing list', 'Re: Rate request FCL']);
    expect(list.json.nextCursor).toBeTruthy();
    const page2 = await call('GET', `/inbox/${id}/messages?folder=${encodeURIComponent(inbox.id)}&limit=2&cursor=${encodeURIComponent(list.json.nextCursor)}`, sara);
    expect(page2.json.items.map((m: { subject: string }) => m.subject)).toEqual(['Rate request FCL']);
    expect(page2.json.nextCursor).toBeNull();
    const dflt = await call('GET', `/inbox/${id}/messages`, sara);   // no folder: the Inbox
    expect(dflt.json.items.length).toBe(3);
    const found = await call('GET', `/inbox/${id}/messages?q=Packing`, sara);
    expect(found.json.items.map((m: { subject: string }) => m.subject)).toEqual(['Packing list']);

    const pack = list.json.items[0];
    const msg = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(pack.id)}`, sara);
    expect(msg.status, JSON.stringify(msg.json)).toBe(200);
    expect(msg.json.html).toContain('Hello');
    // a mail's pictures load when it is opened (owner ruling, 12 Dec 2026); scripts never do
    expect(msg.json.html).not.toMatch(/<script/);
    expect(msg.json.html).toContain('tracker.example');
    expect(msg.json).toMatchObject({ remoteImagesBlocked: 0, imagesShown: true });
    // the reads that are not for the person's screen ask for them held back (?images=0)
    const held = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(pack.id)}?images=0`, sara);
    expect(held.json.html).not.toMatch(/<script|tracker\.example/);
    expect(held.json).toMatchObject({ remoteImagesBlocked: 1, imagesShown: false });

    const re = list.json.items[1];
    const thread = await call('GET', `/inbox/${id}/threads/${encodeURIComponent(re.threadId)}`, sara);
    expect(thread.json.messages.map((m: { subject: string }) => m.subject)).toEqual(['Rate request FCL', 'Re: Rate request FCL']);

    const pdf = msg.json.attachments.find((a: { name: string }) => a.name === 'pl.pdf');
    const dl = await raw(`/inbox/${id}/messages/${encodeURIComponent(pack.id)}/attachments/${encodeURIComponent(pdf.id)}`, sara);
    expect(dl.status).toBe(200);
    expect(dl.bytes.toString()).toBe(PDF.toString());
    expect(dl.headers.get('content-disposition')).toMatch(/^attachment; filename="pl\.pdf"/);
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
    expect(dl.headers.get('cache-control')).toBe('no-store');
    expect(dl.headers.get('content-type')).toBe('application/octet-stream');
    const view = await raw(`/inbox/${id}/messages/${encodeURIComponent(pack.id)}/attachments/${encodeURIComponent(pdf.id)}?view=1`, sara);
    expect(view.headers.get('content-disposition')).toMatch(/^inline/);
    expect(view.headers.get('content-type')).toBe('application/pdf');
    expect(view.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect((await fetch(`${server.base}/inbox/${id}/folders`, { headers: { cookie: sara.cookie } })).headers.get('cache-control')).toBe('no-store');

    // the rule, through the routes
    expect(unread(kind)).toBe(3);
    expect(writes(kind)).toEqual([]);
    const after = await call('GET', `/inbox/${id}/folders`, sara);
    expect(after.json.folders.find((f: { kind: string }) => f.kind === 'inbox').unread).toBe(unread(kind));
    expect((await call('GET', `/inbox/${id}/messages`, sara)).json.items.every((m: { read: boolean }) => m.read === false)).toBe(true);
    if (kind === 'imap') {
      for (const c of imap.commands.filter((x) => /\bUID FETCH\b/.test(x))) { expect(c).toMatch(/BODY\.PEEK/); expect(c).not.toMatch(/(^|[ (])BODY\[/); }
      expect(imap.commands.filter((c) => /\bSELECT\b/.test(c))).toEqual([]);
    }
  });

  it('a malware scan that refuses a file stops it; no scanner answer, no file', async () => {
    const id = await box(kind);
    const bad = mime({ subject: 'Invoice', attach: [{ name: 'x.pdf', type: 'application/pdf', data: Buffer.from('EICAR test file') }] });
    if (kind === 'google') google.add(bad, { labelIds: ['INBOX', 'UNREAD'], at: ago(5) }); else if (kind === 'microsoft') graph.add(bad, { at: ago(5), attachments: [{ id: 'att-x', name: 'x.pdf', contentType: 'application/pdf', bytes: Buffer.from('EICAR test file') }] }); else imap.add(bad, { at: new Date(ago(5)) });
    const list = await call('GET', `/inbox/${id}/messages`, sara);
    const m = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(list.json.items[0].id)}`, sara);
    const att = m.json.attachments.find((a: { name: string }) => a.name === 'x.pdf');
    const r = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(list.json.items[0].id)}/attachments/${encodeURIComponent(att.id)}`, sara);
    expect([r.status, r.json.error.code, r.json.error.message]).toEqual([422, 'refused_malware', INBOX_TEXT.scanRefused]);
  });

  it('the person\'s own POST changes the mail: read (opening it), unread, flag, unflag, archive; the count follows', async () => {
    if (kind === 'google') google.grantedScope += ' https://www.googleapis.com/auth/gmail.modify';
    if (kind === 'microsoft') graph.grantedScope += ' https://graph.microsoft.com/Mail.ReadWrite';
    const id = await box(kind);
    seed(kind);
    const first = async () => (await call('GET', `/inbox/${id}/messages`, sara)).json.items.find((m: { subject: string }) => m.subject === 'Rate request FCL');
    const one = await first();
    const url = (verb: string) => `/inbox/${id}/messages/${encodeURIComponent(one.id)}/${verb}`;
    expect((await call('GET', `/inbox/${id}/messages/${encodeURIComponent(one.id)}`, sara)).status).toBe(200);
    expect((await first()).read).toBe(false);   // opening through GET changes nothing
    expect((await call('POST', url('read'), sara)).json).toEqual({ ok: true });
    expect((await first()).read).toBe(true);
    expect(unread(kind)).toBe(2);
    expect((await call('GET', `/inbox/${id}/folders`, sara)).json.folders.find((f: { kind: string }) => f.kind === 'inbox').unread).toBe(2);
    expect((await call('POST', url('unread'), sara)).status).toBe(200);
    expect((await first()).read).toBe(false);
    expect((await call('POST', url('flag'), sara)).status).toBe(200);
    expect((await first()).flagged).toBe(true);
    expect((await call('POST', url('unflag'), sara)).status).toBe(200);
    expect((await first()).flagged).toBe(false);
    expect((await call('POST', url('archive'), sara)).status).toBe(200);
    expect(await first()).toBeUndefined();
    // a change needs the CSRF token like every other change
    const noCsrf = await fetch(server.base + url('read'), { method: 'POST', headers: { cookie: sara.cookie } });
    expect(noCsrf.status).toBe(403);
  });

  it('a mailbox connected read-only answers a plain 409 and the mail is untouched', async () => {
    const id = await box(kind, { tier: 'read' });
    seed(kind);
    const one = (await call('GET', `/inbox/${id}/messages`, sara)).json.items[0];
    expect((await call('GET', '/inbox/mailboxes', sara)).json.items.find((m: { id: string }) => m.id === id).canManage).toBe(false);
    for (const verb of ['read', 'unread', 'flag', 'unflag', 'archive']) {
      const r = await call('POST', `/inbox/${id}/messages/${encodeURIComponent(one.id)}/${verb}`, sara);
      expect([r.status, r.json.error.code, r.json.error.message]).toEqual([409, 'read_only', 'This mailbox is connected read-only.']);
    }
    expect(unread(kind)).toBe(3);
    expect(writes(kind)).toEqual([]);
  });

  it('nobody else gets in: another coordinator, the Manager, the plain Owner, the Admin and another company all see a mailbox that is not there', async () => {
    const id = await box(kind);
    seed(kind);
    const one = (await call('GET', `/inbox/${id}/messages`, sara)).json.items[0];
    for (const [who, name] of [[omar, 'omar'], [mina, 'mina'], [owner, 'owner'], [admin, 'admin'], [otherCoord, 'other company']] as const) {
      for (const [m, p] of [['GET', `/inbox/${id}/folders`], ['GET', `/inbox/${id}/messages`], ['GET', `/inbox/${id}/messages/${encodeURIComponent(one.id)}`], ['GET', `/inbox/${id}/threads/${encodeURIComponent(one.threadId)}`], ['POST', `/inbox/${id}/messages/${encodeURIComponent(one.id)}/read`]] as const) {
        expect((await call(m, p, who)).status, `${name} ${m} ${p}`).toBe(404);
      }
    }
    for (const who of [mina, owner, admin]) expect((await call('GET', '/inbox/mailboxes', who)).status).toBe(403);
    expect(unread(kind)).toBe(3);
  });

  it('a provider that is down answers 503 in plain words; a mail that is gone answers 404; a connection the provider refused asks for a new sign-in', async () => {
    const id = await box(kind);
    seed(kind);
    const bad = kind === 'imap' ? 'aW5ib3g.1000.999' : 'gone-id';
    const gone = await call('GET', `/inbox/${id}/messages/${bad}`, sara);
    expect([gone.status, gone.json.error.code, gone.json.error.message]).toEqual([404, 'mail_gone', INBOX_TEXT.notFound]);
    if (kind === 'microsoft') graph.failNext = 30; else if (kind === 'google') google.failNext = 30; else await imap.stop();
    try {
      const r = await call('GET', `/inbox/${id}/folders`, sara);
      expect([r.status, r.json.error.code, r.json.error.message]).toEqual([503, 'mail_unavailable', INBOX_TEXT.unavailable]);
    } finally {
      if (kind === 'imap') imap = await new FakeImap(cert).start();
      graph.failNext = 0; google.failNext = 0;
    }
    if (kind !== 'imap') {
      // the provider refuses the token: the mailbox is marked "reconnect needed" and the person is told plainly
      if (kind === 'microsoft') graph.accessToken = 'rotated'; else google.accessToken = 'rotated';
      const r = await call('GET', `/inbox/${id}/folders`, sara);
      expect([r.status, r.json.error.code, r.json.error.message]).toEqual([409, 'reconnect_needed', INBOX_TEXT.reconnect]);
      expect((await q(tenant, `SELECT status FROM mailbox WHERE id = $1`, [id]))[0].status).toBe('reconnect_needed');
    }
  });
});

describe('what the inbox keeps', () => {
  it('nothing of a mail reaches the database: no mail text, subject or sender in any row after a full read of a mailbox', async () => {
    const id = await box('microsoft');
    seed('microsoft');
    const before = await q(tenant, `SELECT (SELECT count(*) FROM inbound_ledger) AS ledger, (SELECT count(*) FROM triage_item) AS triage, (SELECT count(*) FROM audit_entry) AS audit`);
    const list = await call('GET', `/inbox/${id}/messages`, sara);
    for (const m of list.json.items) await call('GET', `/inbox/${id}/messages/${encodeURIComponent(m.id)}`, sara);
    await call('GET', `/inbox/${id}/messages?q=Packing`, sara);
    const after = await q(tenant, `SELECT (SELECT count(*) FROM inbound_ledger) AS ledger, (SELECT count(*) FROM triage_item) AS triage, (SELECT count(*) FROM audit_entry) AS audit`);
    expect(after).toEqual(before);
    const dump = (await q<{ t: string }>(tenant, `SELECT string_agg(x::text, ' ') AS t FROM (SELECT row_to_json(m) AS x FROM mailbox m UNION ALL SELECT row_to_json(a) FROM audit_entry a) s`))[0]!.t ?? '';
    for (const secret of ['Packing list', 'Rate request FCL', 'buyer@customer.example', 'Jebel Ali']) expect(dump).not.toContain(secret);
  });
});
