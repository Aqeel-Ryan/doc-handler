import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';

/**
 * A local stand-in for Microsoft's OAuth and Graph mail endpoints, for tests. It records every request so a
 * test can prove which calls were made (and that nothing but GET ever reached the mailbox). Like Graph, it
 * reports arrival times to the second, pages with @odata.nextLink, and serves a message's MIME at /$value.
 */
export interface FakeGraphMessage { id: string; conversationId: string; raw: string; received: number; parentFolderId: string; isDraft: boolean; internetMessageId?: string;
  /** What Graph returns as internetMessageHeaders (default: the headers of `raw`). `null`: Graph returns none. */
  headers?: Array<{ name: string; value: string }> | null;
  /** PidTagTransportMessageHeaders (0x007D), when the test wants it. */
  transport?: string;
  /** The inbox tests: Graph's own read state and flag (a message arrives unread, and only a PATCH changes it). */
  isRead?: boolean; flagged?: boolean;
  /** What Graph returns as the body (default: the text after the headers of `raw`, as text). */
  bodyHtml?: string; bodyText?: string;
  attachments?: FakeGraphAttachment[];
  /** What Graph returns as webLink (default: an Outlook on the web link). A test sets a hostile one to prove it is dropped. */
  webLink?: string;
  /** A draft made through the compose calls: its parts, from which `raw` is drawn again after every change. */
  draft?: { from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; inReplyTo?: string; references?: string } }
export interface FakeGraphAttachment { id: string; name: string; contentType: string; isInline?: boolean; contentId?: string; bytes: Buffer }

const FOLDERS = ['inbox', 'sentitems', 'junkemail', 'deleteditems', 'drafts', 'archive'] as const;
const DISPLAY: Record<string, string> = { inbox: 'Inbox', sentitems: 'Sent Items', junkemail: 'Junk Email', deleteditems: 'Deleted Items', drafts: 'Drafts', archive: 'Archive' };
type Folder = (typeof FOLDERS)[number];


/** An unfolded header of a raw mail. */
const hdr = (raw: string, name: string): string => {
  const head = raw.split(/\r?\n\r?\n/)[0]!.replace(/\r?\n[ \t]+/g, ' ');
  return head.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? '';
};
const people = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
  const m = x.match(/^"?([^"<]*?)"?\s*<([^>]+)>$/);
  return { emailAddress: { name: m ? m[1]!.trim() : x, address: m ? m[2]! : x } };
});
const bodyOf = (m: FakeGraphMessage) => m.bodyText ?? (m.raw.split(/\r?\n\r?\n/).slice(1).join('\n\n') || '');
const plain = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** A message as Graph returns it for the inbox (all the fields the port selects; a fake ignores $select). */
function inboxJson(m: FakeGraphMessage, expand: boolean) {
  const html = m.bodyHtml !== undefined;
  const text = html ? plain(m.bodyHtml!) : bodyOf(m);
  return {
    id: m.id, conversationId: m.conversationId, subject: hdr(m.raw, 'Subject'), from: people(hdr(m.raw, 'From'))[0] ?? null,
    toRecipients: people(hdr(m.raw, 'To')), ccRecipients: people(hdr(m.raw, 'Cc')), bccRecipients: people(hdr(m.raw, 'Bcc')),
    ...(m.isDraft ? { internetMessageHeaders: [['In-Reply-To', hdr(m.raw, 'In-Reply-To')], ['References', hdr(m.raw, 'References')]].filter(([, v]) => v).map(([name, value]) => ({ name, value })) } : {}), internetMessageId: m.internetMessageId ?? hdr(m.raw, 'Message-ID'),
    receivedDateTime: new Date(m.received).toISOString().replace('.000Z', 'Z'), bodyPreview: text.slice(0, 255), hasAttachments: (m.attachments ?? []).some((a) => !a.isInline),
    isRead: !!m.isRead, webLink: m.webLink ?? `https://outlook.office.com/owa/?ItemID=${encodeURIComponent(m.id)}&exvsurl=1&viewmodel=ReadMessageItem`, flag: { flagStatus: m.flagged ? 'flagged' : 'notFlagged' }, parentFolderId: m.parentFolderId, isDraft: m.isDraft,
    body: html ? { contentType: 'html', content: m.bodyHtml } : { contentType: 'text', content: text },
    ...(expand ? { attachments: (m.attachments ?? []).map((a) => ({ id: a.id, name: a.name, contentType: a.contentType, size: a.bytes.length, isInline: !!a.isInline, contentId: a.contentId ?? null })) } : {}),
  };
}

/** Graph's $filter on messages, the clauses the inbox port sends (anything else is a 400, as Graph answers a filter it cannot run). */
function filterOf(f: string): ((m: FakeGraphMessage) => boolean) | null {
  if (!f) return () => true;
  const tests: Array<(m: FakeGraphMessage) => boolean> = [];
  for (const c of f.split(/\s+and\s+/)) {
    let r: RegExpMatchArray | null;
    if ((r = c.match(/^receivedDateTime (ge|lt) (\S+)$/))) { const at = Date.parse(r[2]!); const ge = r[1] === 'ge'; tests.push((m) => (ge ? m.received >= at : m.received < at)); }
    else if (c === 'isRead eq false') tests.push((m) => !m.isRead);
    else if (c === "flag/flagStatus eq 'flagged'") tests.push((m) => !!m.flagged);
    else if (c === 'hasAttachments eq true') tests.push((m) => (m.attachments ?? []).some((a) => !a.isInline) || /multipart\/mixed/i.test(hdr(m.raw, 'Content-Type')));
    else return null;
  }
  return (m) => tests.every((t) => t(m));
}
/** Graph's $search (KQL), the words the inbox port sends: from:, to:, subject:, hasAttachments:true, received>= and received<=, and plain words. */
function searchOf(q: string): (m: FakeGraphMessage) => boolean {
  const tests: Array<(m: FakeGraphMessage) => boolean> = [];
  const has = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase());
  for (const w of q.split(/\s+/).filter(Boolean)) {
    let r: RegExpMatchArray | null;
    if ((r = w.match(/^(from|to|subject):(.+)$/i))) { const k = r[1]!.toLowerCase(), v = r[2]!; tests.push((m) => has(hdr(m.raw, k === 'from' ? 'From' : k === 'to' ? 'To' : 'Subject'), v)); }
    else if (/^hasAttachments:true$/i.test(w)) tests.push((m) => (m.attachments ?? []).some((a) => !a.isInline) || /multipart\/mixed/i.test(hdr(m.raw, 'Content-Type')));
    else if ((r = w.match(/^received(>=|<=)(\d{4}-\d{2}-\d{2})$/))) { const at = Date.parse(`${r[2]}T00:00:00Z`); const ge = r[1] === '>='; tests.push((m) => (ge ? m.received >= at : m.received < at + 86_400_000)); }
    else tests.push((m) => has(`${hdr(m.raw, 'Subject')} ${hdr(m.raw, 'From')} ${m.bodyHtml ? plain(m.bodyHtml) : bodyOf(m)}`, w));
  }
  return (m) => tests.every((t) => t(m));
}

export class FakeGraph {
  server!: Server;
  base = '';
  requests: Array<{ method: string; path: string }> = [];
  messages: FakeGraphMessage[] = [];
  address = 'person@example.test';
  accessToken = 'ms-at-1';
  revoked = false;
  /** 403 on mail: the person or their administrator withdrew access. */
  mailForbidden = false;
  grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read';
  failNext = 0;
  /** The next N requests are answered 429 with a Retry-After of `retryAfter` seconds (Graph throttling). */
  throttleNext = 0;
  retryAfter = '0';
  /** The next request waits this many milliseconds before it is answered (a slow Graph call). */
  delayNextMs = 0;
  /** The next reply-alls are refused with a server error (a send that fails after approval). */
  failReplyAll = false;
  /** Messages created through POST /me/messages and then sent (what a person sent from this mailbox). */
  created: Array<{ id: string; raw: string; internetMessageId: string; conversationId: string }> = [];
  sent: Array<{ id: string; raw: string; internetMessageId: string; conversationId: string }> = [];
  /** Native reply-alls (POST /me/messages/{id}/replyAll): the message answered, the recipients and comment as posted, and the copy that appeared in Sent Items. */
  replyAlls: Array<{ to: string; body: { comment?: string; message?: { body?: { contentType: string; content: string }; toRecipients?: Array<{ emailAddress: { address: string } }>; ccRecipients?: Array<{ emailAddress: { address: string } }> } }; internetMessageId: string; conversationId: string }> = [];
  /** createReply and friends mark the SOURCE read (the behaviour a Q&A report of May 2026 describes). The port must put the state back. */
  createFlipsRead = false;
  /** The next send of a draft fails with 503 (Graph down). */
  failSend = false;
  /** Pieces of a large file being uploaded: by draft id and file name. */
  private uploads = new Map<string, { total: number; chunks: Buffer[]; contentType: string }>();
  /** Folders the person made (round 3.1): id, name and the folder they sit in (null: at the top). */
  customFolders: Array<{ id: string; displayName: string; parentId: string | null }> = [];
  /** Folders removed for good (a DELETE of a folder already inside Deleted Items): MARSA must never cause one. */
  purged = 0;
  /** GETs of folders whose path matches are answered 503 (Graph failing on exactly those reads). */
  failFolderReads: RegExp | null = null;
  /** Messages Graph refuses to change (403), one by one. */
  refuseIds = new Set<string>();
  /** Graph gives a moved message a new id (the default here too); false keeps the id (older tests). */
  newIdOnMove = true;
  /** Small pages so paging is exercised. */
  pageSize = 2;
  /** A paging link to another host (the client must refuse it). */
  hostileNextLink = false;


  /** Draws a draft's MIME again from its parts (the fake keeps the structured form; a test reads `raw` or what was sent). */
  private drawDraft(m: FakeGraphMessage): void {
    const d = m.draft!;
    const html = m.bodyHtml ?? '';
    m.raw = [`From: ${d.from}`, `To: ${d.to.join(', ')}`, ...(d.cc.length ? [`Cc: ${d.cc.join(', ')}`] : []), ...(d.bcc.length ? [`Bcc: ${d.bcc.join(', ')}`] : []), `Subject: ${d.subject}`,
      `Message-ID: ${m.internetMessageId ?? ''}`, ...(d.inReplyTo ? [`In-Reply-To: ${d.inReplyTo}`] : []), ...(d.references ? [`References: ${d.references}`] : []), 'Content-Type: text/html; charset=UTF-8', '', html].join('\r\n');
  }

  /** A new draft in the Drafts folder. */
  private newDraft(o: { subject?: string; to?: string[]; cc?: string[]; bcc?: string[]; html?: string; conversationId?: string; inReplyTo?: string; references?: string; attachments?: FakeGraphAttachment[] }): FakeGraphMessage {
    const m = this.add('', { folder: 'drafts', isDraft: true, isRead: true, bodyHtml: o.html ?? '', conversationId: o.conversationId });
    m.internetMessageId = `<draft-${randomUUID().slice(0, 8)}@graph.example>`;
    m.draft = { from: this.address, to: o.to ?? [], cc: o.cc ?? [], bcc: o.bcc ?? [], subject: o.subject ?? '', ...(o.inReplyTo ? { inReplyTo: o.inReplyTo } : {}), ...(o.references ? { references: o.references } : {}) };
    if (o.attachments) m.attachments = o.attachments;
    this.drawDraft(m);
    return m;
  }

  /** A draft made from a MIME document (what "create a message from MIME" does). */
  private draftFromMime(text: string): FakeGraphMessage {
    const m = this.add(text, { folder: 'drafts', isDraft: true, isRead: true });
    m.internetMessageId = hdr(text, 'Message-ID') || `<draft-${randomUUID().slice(0, 8)}@graph.example>`;
    const html = text.match(/Content-Type: text\/html[^]*?\r?\n\r?\n([^]*?)(?:\r?\n--|$)/i)?.[1] ?? '';
    m.bodyHtml = /Content-Transfer-Encoding:\s*base64/i.test(text.slice(0, text.indexOf(html) + 1)) ? Buffer.from(html.replace(/\s+/g, ''), 'base64').toString('utf8') : html;
    return m;
  }

  /** The compose calls: drafts, replies, files, discard, send. Returns null when the request is not one of them. */
  private compose(req: IncomingMessage, url: URL, raw: string): [number, unknown] | null {
    const rw = this.grantedScope.includes('Mail.ReadWrite');
    const deny: [number, unknown] = [403, { error: { code: 'ErrorAccessDenied' } }];
    const draftOf = (id: string) => this.messages.find((x) => x.id === decodeURIComponent(id) && x.isDraft);
    const asDraftJson = (m: FakeGraphMessage) => inboxJson(m, true);
    if (req.method === 'POST' && url.pathname === '/v1.0/me/messages') {
      if (!rw) return deny;
      if (String(req.headers['content-type']).startsWith('application/json')) {
        const b = JSON.parse(raw || '{}');
        const addr = (xs: any[] | undefined) => (xs ?? []).map((r) => String(r.emailAddress.address));
        const m = this.newDraft({ subject: b.subject, to: addr(b.toRecipients), cc: addr(b.ccRecipients), html: b.body?.content ?? '' });
        return [201, asDraftJson(m)];
      }
      const m = this.draftFromMime(Buffer.from(raw, 'base64').toString('utf8'));
      this.created.push({ id: m.id, raw: m.raw, internetMessageId: m.internetMessageId!, conversationId: m.conversationId });
      return [201, asDraftJson(m)];
    }
    const verb = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/(createReply|createReplyAll|createForward)$/);
    if (req.method === 'POST' && verb) {
      if (!rw) return deny;
      const orig = this.messages.find((x) => x.id === decodeURIComponent(verb[1]!));
      if (!orig) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (this.createFlipsRead) orig.isRead = true;
      const from = people(hdr(orig.raw, 'From')).map((p) => p.emailAddress.address), to = people(hdr(orig.raw, 'To')).map((p) => p.emailAddress.address), cc = people(hdr(orig.raw, 'Cc')).map((p) => p.emailAddress.address);
      const subj = hdr(orig.raw, 'Subject');
      const quoted = `<br><br><div>From: ${from.join(', ')}<br>Subject: ${subj}</div><blockquote>${orig.bodyHtml ?? plain(bodyOf(orig))}</blockquote>`;
      const id = hdr(orig.raw, 'Message-ID') || orig.internetMessageId || '';
      const m = verb[2] === 'createForward'
        ? this.newDraft({ subject: `FW: ${subj}`, html: quoted, attachments: (orig.attachments ?? []).map((a) => ({ ...a, id: `att-${randomUUID().slice(0, 6)}` })) })
        : this.newDraft({ subject: `RE: ${subj}`, to: verb[2] === 'createReply' ? from : [...from, ...to.filter((a) => a !== this.address)], cc: verb[2] === 'createReplyAll' ? cc : [], html: quoted, conversationId: orig.conversationId, inReplyTo: id, references: [hdr(orig.raw, 'References'), id].filter(Boolean).join(' ') });
      return [201, asDraftJson(m)];
    }
    const one = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)$/);
    if (req.method === 'PATCH' && one && draftOf(one[1]!) && !!draftOf(one[1]!)!.draft) {
      if (!rw) return deny;
      const m = draftOf(one[1]!)!;
      const b = JSON.parse(raw || '{}');
      const addr = (xs: any[]) => xs.map((r) => String(r.emailAddress.address));
      if (b.subject !== undefined) m.draft!.subject = b.subject;
      if (b.toRecipients) m.draft!.to = addr(b.toRecipients);
      if (b.ccRecipients) m.draft!.cc = addr(b.ccRecipients);
      if (b.bccRecipients) m.draft!.bcc = addr(b.bccRecipients);
      if (b.body) m.bodyHtml = b.body.content;
      this.drawDraft(m);
      return [200, asDraftJson(m)];
    }
    if (req.method === 'DELETE' && one) {
      if (!rw) return deny;
      const i = this.messages.findIndex((x) => x.id === decodeURIComponent(one[1]!));
      if (i < 0) return [404, { error: { code: 'ErrorItemNotFound' } }];
      this.messages.splice(i, 1);
      return [204, ''];
    }
    const att = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/attachments(?:\/(createUploadSession|[^/]+))?$/);
    if (att && req.method !== 'GET') {
      if (!rw) return deny;
      const m = draftOf(att[1]!);
      if (!m) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (req.method === 'POST' && !att[2]) {
        const b = JSON.parse(raw);
        const a = { id: `att-${randomUUID().slice(0, 6)}`, name: b.name, contentType: b.contentType, bytes: Buffer.from(b.contentBytes, 'base64'), ...(b.isInline ? { isInline: true, contentId: b.contentId } : {}) };
        (m.attachments ??= []).push(a);
        return [201, { id: a.id, name: a.name, size: a.bytes.length }];
      }
      if (req.method === 'POST' && att[2] === 'createUploadSession') {
        const b = JSON.parse(raw).AttachmentItem;
        const key = `${m.id}/${b.name}`;
        this.uploads.set(key, { total: b.size, chunks: [], contentType: b.contentType ?? 'application/octet-stream' });
        return [201, { uploadUrl: `${this.base}/upload/${encodeURIComponent(m.id)}/${encodeURIComponent(b.name)}` }];
      }
      if (req.method === 'DELETE' && att[2]) {
        const i = (m.attachments ?? []).findIndex((x) => x.id === decodeURIComponent(att[2]!));
        if (i < 0) return [404, { error: { code: 'ErrorItemNotFound' } }];
        m.attachments!.splice(i, 1);
        return [204, ''];
      }
    }
    const send = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/send$/);
    if (req.method === 'POST' && send && draftOf(send[1]!)) {
      if (!this.grantedScope.includes('Mail.Send')) return deny;
      if (this.failSend) return [503, { error: { code: 'ServiceUnavailable' } }];
      const m = draftOf(send[1]!)!;
      m.isDraft = false; m.parentFolderId = this.folderId('sentitems');
      this.sent.push({ id: m.id, raw: m.raw, internetMessageId: m.internetMessageId ?? '', conversationId: m.conversationId });
      return [202, ''];
    }
    return null;
  }

  async start() {
    this.server = createServer((req, res) => this.handle(req).then(([status, body, type]) => {
      res.writeHead(status, { 'content-type': type ?? 'application/json', ...(status === 429 ? { 'retry-after': this.retryAfter } : {}) });
      res.end(typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify(body));
    }));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop() { return new Promise<void>((r) => this.server.close(() => r())); }

  env(): Record<string, string> {
    return {
      MICROSOFT_CLIENT_ID: 'fake-ms-client', MICROSOFT_CLIENT_SECRET: 'fake-ms-secret', MICROSOFT_AUTH_URL: `${this.base}/authorize`,
      MICROSOFT_TOKEN_URL: `${this.base}/token`, MICROSOFT_API_BASE: this.base, MICROSOFT_REDIRECT_URI: 'http://localhost:3000/mail/microsoft/callback',
    };
  }

  folderId(f: Folder) { return `folder-${f}`; }
  /** A folder id the inbox may name: a well-known one (by id or by its well-known name) or one the person made. */
  inboxFolderId(id: string): string | null {
    if (this.customFolders.some((f) => f.id === id)) return id;
    const w = id.replace(/^folder-/, '');
    return (FOLDERS as readonly string[]).includes(w) ? this.folderId(w as Folder) : null;
  }

  /** Adds a mail to the mailbox (newest last). Arrival time is kept to the second, as Graph reports it. */
  add(raw: string, o: { webLink?: string; at?: number; folder?: Folder; conversationId?: string; isDraft?: boolean; headers?: FakeGraphMessage['headers']; transport?: string; isRead?: boolean; flagged?: boolean; bodyHtml?: string; bodyText?: string; attachments?: FakeGraphAttachment[] } = {}): FakeGraphMessage {
    const m = {
      id: `AAMk${randomUUID().replace(/-/g, '').slice(0, 16)}`, conversationId: o.conversationId ?? `conv-${randomUUID().slice(0, 8)}`,
      raw, received: Math.floor((o.at ?? Date.now()) / 1000) * 1000, parentFolderId: this.folderId(o.folder ?? 'inbox'), isDraft: o.isDraft ?? false,
      ...(o.headers !== undefined ? { headers: o.headers } : {}), ...(o.transport ? { transport: o.transport } : {}),
      isRead: o.isRead ?? false, flagged: o.flagged ?? false, ...(o.webLink ? { webLink: o.webLink } : {}), ...(o.bodyHtml !== undefined ? { bodyHtml: o.bodyHtml } : {}), ...(o.bodyText !== undefined ? { bodyText: o.bodyText } : {}), ...(o.attachments ? { attachments: o.attachments } : {}),
    };
    this.messages.push(m);
    return m;
  }

  /** Mailbox requests other than GET (should always be empty). Token calls are not mailbox writes. */
  forbiddenWrites() {
    return this.requests.filter((r) => r.method !== 'GET' && r.path !== '/token');
  }

  private async body(req: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  }

  private async handle(req: IncomingMessage): Promise<[number, unknown, string?]> {
    const url = new URL(req.url ?? '/', this.base);
    this.requests.push({ method: req.method ?? '', path: url.pathname });
    const raw = await this.body(req);
    if (url.pathname === '/token') {
      const p = new URLSearchParams(raw);
      if (p.get('grant_type') === 'authorization_code') {
        if (p.get('code') !== 'good-code') return [400, { error: 'invalid_grant' }];
        return [200, { access_token: this.accessToken, refresh_token: 'ms-rt-1', expires_in: 3600, scope: this.grantedScope }];
      }
      if (this.revoked) return [400, { error: 'invalid_grant', error_description: 'AADSTS70008: The refresh token has expired.' }];
      this.accessToken = `ms-at-${randomUUID().slice(0, 6)}`;
      return [200, { access_token: this.accessToken, refresh_token: `ms-rt-${randomUUID().slice(0, 6)}`, expires_in: 3600, scope: this.grantedScope }];
    }
    // the upload URL Graph hands out is pre-authenticated: no bearer token
    const upload = url.pathname.match(/^\/upload\/([^/]+)\/([^/]+)$/);
    if (req.method === 'PUT' && upload) {
      const key = `${decodeURIComponent(upload[1]!)}/${decodeURIComponent(upload[2]!)}`;
      const u = this.uploads.get(key);
      const m = this.messages.find((x) => x.id === decodeURIComponent(upload[1]!));
      if (!u || !m) return [404, {}];
      u.chunks.push(Buffer.from(raw, 'utf8'));
      if (u.chunks.reduce((n, c) => n + c.length, 0) >= u.total) { (m.attachments ??= []).push({ id: `att-${randomUUID().slice(0, 6)}`, name: decodeURIComponent(upload[2]!), contentType: u.contentType, bytes: Buffer.concat(u.chunks) }); this.uploads.delete(key); return [201, {}]; }
      return [200, { nextExpectedRanges: [`${u.chunks.reduce((n, c) => n + c.length, 0)}-`] }];
    }
    if (req.headers.authorization !== `Bearer ${this.accessToken}`) return [401, { error: { code: 'InvalidAuthenticationToken' } }];
    if (this.delayNextMs > 0) { const d = this.delayNextMs; this.delayNextMs = 0; await new Promise<void>((r) => setTimeout(r, d)); }
    if (this.throttleNext > 0) { this.throttleNext--; return [429, { error: { code: 'TooManyRequests' } }]; }
    if (this.failNext > 0) { this.failNext--; return [503, { error: { code: 'ServiceUnavailable' } }]; }
    const composed = this.compose(req, url, raw);
    if (composed) return composed;
    // Sending with only Mail.Send, as Microsoft allows it: sendMail with the MIME. 202, no body; the copy appears in Sent Items.
    if (req.method === 'POST' && url.pathname === '/v1.0/me/sendMail') {
      if (!this.grantedScope.includes('Mail.Send')) return [403, { error: { code: 'ErrorAccessDenied' } }];
      const text = Buffer.from(raw, 'base64').toString('utf8');
      const m = { id: `AAMk${randomUUID().replace(/-/g, '').slice(0, 16)}`, raw: text, internetMessageId: text.match(/^Message-ID:\s*(.+)$/im)?.[1]?.trim() ?? `<${randomUUID()}@graph.example>`, conversationId: `conv-${randomUUID().slice(0, 8)}` };
      this.sent.push(m);
      this.messages.push({ id: m.id, conversationId: m.conversationId, raw: text, received: Math.floor(Date.now() / 1000) * 1000, parentFolderId: this.folderId('sentitems'), isDraft: false, internetMessageId: m.internetMessageId });
      return [202, ''];
    }
    // Creating a message needs Mail.ReadWrite, which MARSA never asks for. With only Mail.Send, Microsoft answers 403 here.
    if (req.method === 'POST' && url.pathname === '/v1.0/me/messages') {
      if (!this.grantedScope.includes('Mail.ReadWrite')) return [403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } }];
      const text = Buffer.from(raw, 'base64').toString('utf8');
      const m = { id: `AAMk${randomUUID().replace(/-/g, '').slice(0, 16)}`, raw: text, internetMessageId: text.match(/^Message-ID:\s*(.+)$/im)?.[1]?.trim() ?? `<${randomUUID()}@graph.example>`, conversationId: `conv-${randomUUID().slice(0, 8)}` };
      this.created.push(m);
      return [201, { id: m.id, internetMessageId: m.internetMessageId, conversationId: m.conversationId }];
    }
    // The native reply-all: needs only Mail.Send (createReplyAll, which would make a draft first, needs Mail.ReadWrite). The answer appears in Sent Items in the same conversation.
    const replyAll = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/replyAll$/);
    if (req.method === 'POST' && replyAll) {
      if (!this.grantedScope.includes('Mail.Send')) return [403, { error: { code: 'ErrorAccessDenied' } }];
      if (this.failReplyAll) return [500, { error: { code: 'ErrorInternalServerError' } }];
      const orig = this.messages.find((x) => x.id === decodeURIComponent(replyAll[1]!));
      if (!orig) return [404, { error: { code: 'ErrorItemNotFound' } }];
      const body = JSON.parse(raw || '{}');
      if (body.comment !== undefined && body.message?.body !== undefined) return [400, { error: { code: 'ErrorInvalidRequest', message: 'Specify either a comment or the body of the message, not both.' } }];   // as the docs say
      const m = { id: `AAMk${randomUUID().replace(/-/g, '').slice(0, 16)}`, internetMessageId: `<${randomUUID()}@graph.example>`, conversationId: orig.conversationId };
      this.replyAlls.push({ to: orig.id, body, internetMessageId: m.internetMessageId, conversationId: m.conversationId });
      this.messages.push({ id: m.id, conversationId: m.conversationId, raw: `In-Reply-To: ${orig.internetMessageId ?? ''}\r\n\r\n${body.comment ?? body.message?.body?.content ?? ''}`, received: Math.floor(Date.now() / 1000) * 1000, parentFolderId: this.folderId('sentitems'), isDraft: false, internetMessageId: m.internetMessageId });
      return [202, ''];
    }
    const send = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/send$/);
    if (req.method === 'POST' && send) {
      if (!this.grantedScope.includes('Mail.Send')) return [403, { error: { code: 'ErrorAccessDenied' } }];
      const m = this.created.find((x) => x.id === decodeURIComponent(send[1]!));
      if (!m) return [404, { error: { code: 'ErrorItemNotFound' } }];
      this.sent.push(m);
      return [202, ''];
    }
    // ── the person's own folders (round 3.1): make, rename, delete (Graph moves a deleted folder to Deleted Items; here its mail goes there) ──
    const rw = this.grantedScope.includes('Mail.ReadWrite');
    const mkFolder = url.pathname.match(/^\/v1\.0\/me\/mailFolders(?:\/([^/]+)\/childFolders)?$/);
    if (req.method === 'POST' && mkFolder) {
      if (!rw) return [403, { error: { code: 'ErrorAccessDenied' } }];
      const b = JSON.parse(raw || '{}');
      const parentId = mkFolder[1] ? decodeURIComponent(mkFolder[1]) : null;
      if (parentId && !this.customFolders.some((f) => f.id === parentId) && !this.inboxFolderId(parentId)) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (Object.keys(b).join() !== 'displayName') return [400, { error: { code: 'ErrorInvalidRequest' } }];
      if (this.customFolders.some((f) => f.parentId === parentId && f.displayName.toLowerCase() === String(b.displayName).toLowerCase())) return [409, { error: { code: 'ErrorFolderExists' } }];
      const f = { id: `cf-${randomUUID().slice(0, 8)}`, displayName: String(b.displayName), parentId };
      this.customFolders.push(f);
      return [201, { id: f.id, displayName: f.displayName, parentFolderId: parentId, unreadItemCount: 0, totalItemCount: 0, childFolderCount: 0 }];
    }
    const oneFolder = url.pathname.match(/^\/v1\.0\/me\/mailFolders\/(cf-[^/]+)$/);
    if ((req.method === 'PATCH' || req.method === 'DELETE') && (oneFolder || /^\/v1\.0\/me\/mailFolders\/[^/]+$/.test(url.pathname))) {
      if (!rw) return [403, { error: { code: 'ErrorAccessDenied' } }];
      const f = oneFolder ? this.customFolders.find((x) => x.id === decodeURIComponent(oneFolder[1]!)) : undefined;
      if (!f && oneFolder) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (!f) return [403, { error: { code: 'ErrorAccessDenied', message: 'a default folder cannot be changed' } }];   // Graph refuses a change of a well-known folder
      if (req.method === 'PATCH') {
        const b = JSON.parse(raw || '{}');
        if (Object.keys(b).join() !== 'displayName') return [400, { error: { code: 'ErrorInvalidRequest' } }];
        f.displayName = String(b.displayName);
        return [200, { id: f.id, displayName: f.displayName, parentFolderId: f.parentId }];
      }
      // like Graph: a folder is moved under Deleted Items with what is in it; deleting it THERE removes it and its mail for good
      const trash = this.folderId('deleteditems');
      const inTrash = (x: { parentId: string | null }): boolean => { let p = x.parentId; for (let i = 0; p && i < 20; i++) { if (p === trash) return true; p = this.customFolders.find((y) => y.id === p)?.parentId ?? null; } return false; };
      if (!inTrash(f)) { f.parentId = trash; return [204, '']; }
      const gone = new Set([f.id]);
      for (let grew = true; grew;) { grew = false; for (const x of this.customFolders) if (x.parentId && gone.has(x.parentId) && !gone.has(x.id)) { gone.add(x.id); grew = true; } }
      this.messages = this.messages.filter((m) => !gone.has(m.parentFolderId));
      this.customFolders = this.customFolders.filter((x) => !gone.has(x.id));
      this.purged += gone.size;
      return [204, ''];
    }
    if (req.method !== 'GET' && req.method !== 'PATCH' && !(req.method === 'POST' && /\/move$/.test(url.pathname))) return [405, { error: { code: 'MethodNotAllowed' } }];

    if (url.pathname === '/v1.0/me') return [200, { mail: this.address, userPrincipalName: this.address }];
    if (this.mailForbidden && url.pathname.startsWith('/v1.0/me/m')) return [403, { error: { code: 'ErrorAccessDenied' } }];
    if (req.method === 'GET' && this.failFolderReads?.test(url.pathname)) return [503, { error: { code: 'ServiceUnavailable' } }];
    const folder = url.pathname.match(/^\/v1\.0\/me\/mailFolders\/([a-z]+)$/);
    if (folder?.[1] === 'msgfolderroot') return [200, { id: 'folder-root' }];
    if (folder) return FOLDERS.includes(folder[1] as Folder) ? [200, { id: this.folderId(folder[1] as Folder) }] : [404, {}];


    // ── the live inbox (docs/plans/INBOX.md): folder list, a folder's messages, a conversation, one message, an attachment, and the person's own changes ──
    const inboxFolder = (id: string): string | null => this.inboxFolderId(id);
    if (req.method === 'GET' && url.pathname === '/v1.0/me/mailFolders') {
      const kids = (id: string | null) => this.customFolders.filter((c) => c.parentId === id).length;
      const counts = (id: string) => { const inF = this.messages.filter((m) => m.parentFolderId === id); return { totalItemCount: inF.length, unreadItemCount: inF.filter((m) => !m.isRead).length }; };
      return [200, { value: [
        ...FOLDERS.map((f) => ({ id: this.folderId(f), displayName: DISPLAY[f], childFolderCount: kids(this.folderId(f)), ...counts(this.folderId(f)) })),
        ...this.customFolders.filter((c) => c.parentId === null).map((c) => ({ id: c.id, displayName: c.displayName, childFolderCount: kids(c.id), ...counts(c.id) })),
      ] }];
    }
    const childList = url.pathname.match(/^\/v1\.0\/me\/mailFolders\/([^/]+)\/childFolders$/);
    if (req.method === 'GET' && childList) {
      const pid = decodeURIComponent(childList[1]!);
      return [200, { value: this.customFolders.filter((c) => c.parentId === pid).map((c) => { const inF = this.messages.filter((m) => m.parentFolderId === c.id); return { id: c.id, displayName: c.displayName, childFolderCount: 0, totalItemCount: inF.length, unreadItemCount: inF.filter((m) => !m.isRead).length }; }) }];
    }
    // one folder by its id (the "what changed" call reads its unread count)
    const folderOne = url.pathname.match(/^\/v1\.0\/me\/mailFolders\/((?:folder|cf)-[A-Za-z0-9-]+)$/);
    if (req.method === 'GET' && folderOne) {
      const fid = inboxFolder(folderOne[1]!);
      if (!fid) return [404, {}];
      const inF = this.messages.filter((m) => m.parentFolderId === fid);
      const own = this.customFolders.find((c) => c.id === fid);
      return [200, { id: fid, parentFolderId: own ? own.parentId ?? 'folder-root' : 'folder-root', unreadItemCount: inF.filter((m) => !m.isRead).length, totalItemCount: inF.length }];
    }
    const lister = url.pathname.match(/^\/v1\.0\/me\/mailFolders\/([^/]+)\/messages$/);
    const everywhere = req.method === 'GET' && url.pathname === '/v1.0/me/messages' && (url.searchParams.get('$select') ?? '').includes('bodyPreview') && !/^(conversationId|internetMessageId) eq /.test(url.searchParams.get('$filter') ?? '');   // the inbox's "search all folders"
    if (req.method === 'GET' && (lister || everywhere)) {
      const fid = lister ? inboxFolder(decodeURIComponent(lister[1]!)) : 'all';
      if (!fid) return [404, { error: { code: 'ErrorItemNotFound' } }];
      const fq = url.searchParams.get('$filter') ?? '', ob = url.searchParams.get('$orderby') ?? '';
      const search = url.searchParams.get('$search');
      if (search && (fq || ob)) return [400, { error: { code: 'ErrorInvalidRequest', message: '$search cannot be combined with $filter or $orderby' } }];
      const keep = filterOf(fq);
      if (!keep) return [400, { error: { code: 'ErrorInvalidUrlQueryFilter' } }];
      const obm = ob.match(/^(receivedDateTime|subject|from\/emailAddress\/name) (asc|desc)$/);
      if (ob && !obm) return [400, { error: { code: 'ErrorInvalidUrlQuery' } }];
      // Graph: a property in $orderby must also be in $filter, and come first there
      if (fq && obm && !fq.startsWith(obm[1]!)) return [400, { error: { code: 'InefficientFilter', message: 'The restriction or sort order is too complex for this operation.' } }];
      let list = this.messages.filter((m) => (fid === 'all' ? !m.isDraft : m.parentFolderId === fid) && keep(m));
      if (search) list = list.filter(searchOf(search.replace(/^"|"$/g, '')));
      else {
        const key = (m: FakeGraphMessage): string | number => obm?.[1] === 'subject' ? hdr(m.raw, 'Subject').toLowerCase() : obm?.[1] === 'from/emailAddress/name' ? (people(hdr(m.raw, 'From'))[0]?.emailAddress.name ?? '').toLowerCase() : m.received;
        const sign = obm?.[2] === 'asc' ? 1 : -1;
        list = list.sort((a, b) => { const x = key(a), y = key(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sign; });
      }
      if ((url.searchParams.get('$expand') ?? '').includes('0x0E08')) {
        const top = Math.min(Number(url.searchParams.get('$top') ?? 10), 100);
        const skip = Number(url.searchParams.get('$skiptoken') ?? 0);
        const next = new URL(url); next.searchParams.set('$skiptoken', String(skip + top));
        return [200, { value: list.slice(skip, skip + top).map((m) => ({ ...inboxJson(m, false), singleValueExtendedProperties: [{ id: 'Integer 0x0e08', value: String(m.raw.length) }] })), ...(skip + top < list.length ? { '@odata.nextLink': next.toString() } : {}) }];
      }
      const top = Math.min(Number(url.searchParams.get('$top') ?? 10), 100);
      const skip = Number(url.searchParams.get('$skiptoken') ?? 0);
      const page = list.slice(skip, skip + top);
      const next = new URL(url);
      next.searchParams.set('$skiptoken', String(skip + top));
      return [200, { value: page.map((m) => inboxJson(m, false)), ...(skip + top < list.length ? { '@odata.nextLink': next.toString() } : {}) }];
    }
    const conv = req.method === 'GET' && url.pathname === '/v1.0/me/messages' ? (url.searchParams.get('$filter') ?? '').match(/^conversationId eq '(.*)'$/)?.[1]?.replace(/''/g, "'") : undefined;
    if (conv !== undefined) {
      const inConv = this.messages.filter((m) => m.conversationId === conv);
      return [200, { value: inConv.map((m) => inboxJson(m, url.searchParams.get('$expand')?.startsWith('attachments') ?? false)) }];
    }
    const att = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)\/attachments\/([^/]+)(\/\$value)?$/);
    if (req.method === 'GET' && att) {
      const a = this.messages.find((x) => x.id === decodeURIComponent(att[1]!))?.attachments?.find((x) => x.id === decodeURIComponent(att[2]!));
      if (!a) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (att[3]) return [200, a.bytes, a.contentType];
      return [200, { id: a.id, name: a.name, contentType: a.contentType, size: a.bytes.length }];
    }
    const change = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)(\/move)?$/);
    if ((req.method === 'PATCH' || (req.method === 'POST' && change?.[2])) && change) {
      if (!this.grantedScope.includes('Mail.ReadWrite') || this.refuseIds.has(decodeURIComponent(change[1]!))) return [403, { error: { code: 'ErrorAccessDenied' } }];
      const m = this.messages.find((x) => x.id === decodeURIComponent(change[1]!));
      if (!m) return [404, { error: { code: 'ErrorItemNotFound' } }];
      const b = JSON.parse(raw || '{}');
      if (change[2]) {
        const dest = inboxFolder(String(b.destinationId ?? ''));
        if (!dest) return [400, { error: { code: 'ErrorInvalidIdMalformed' } }];
        if (Object.keys(b).join() !== 'destinationId') return [400, { error: { code: 'ErrorInvalidRequest' } }];
        m.parentFolderId = dest;
        if (this.newIdOnMove) m.id = `AAMk${randomUUID().replace(/-/g, '').slice(0, 16)}`;   // like Graph: a moved message has a new id
        return [201, { id: m.id, parentFolderId: m.parentFolderId, isRead: !!m.isRead }];
      }
      if (typeof b.isRead === 'boolean') m.isRead = b.isRead;
      if (b.flag?.flagStatus) m.flagged = b.flag.flagStatus === 'flagged';
      return [200, { id: m.id }];
    }

    if (url.pathname === '/v1.0/me/mailFolders/sentitems/messages') {
      const f = url.searchParams.get('$filter') ?? '';
      const conv = f.match(/^conversationId eq '(.*)'$/)?.[1]?.replace(/''/g, "'");
      if (conv) {
        const inConv = this.messages.filter((m) => m.parentFolderId === this.folderId('sentitems') && m.conversationId === conv);
        return [200, { value: inConv.map((m) => ({ id: m.id, internetMessageId: m.internetMessageId, conversationId: m.conversationId, sentDateTime: new Date(m.received).toISOString() })) }];
      }
      const id = f.match(/^internetMessageId eq '(.*)'$/)?.[1]?.replace(/''/g, "'");
      const hits = this.messages.filter((m) => m.parentFolderId === this.folderId('sentitems') && (id ? m.internetMessageId === id : false));
      return [200, { value: hits.slice(0, 1).map((m) => ({ id: m.id, internetMessageId: m.internetMessageId, conversationId: m.conversationId })) }];
    }
    if (url.pathname === '/v1.0/me/messages' && /^internetMessageId eq /.test(url.searchParams.get('$filter') ?? '')) {
      const want = url.searchParams.get('$filter')!.match(/^internetMessageId eq '(.*)'$/)?.[1]?.replace(/''/g, "'");
      const hit = this.messages.find((m) => want && (m.internetMessageId === want || m.raw.split(/\r?\n/).some((h) => /^message-id:/i.test(h) && h.replace(/^[^:]*:\s*/, '').trim() === want)));
      return [200, { value: hit ? [{ id: hit.id, conversationId: hit.conversationId }] : [] }];
    }
    if (url.pathname === '/v1.0/me/messages') {
      const since = Date.parse(url.searchParams.get('$filter')?.match(/receivedDateTime ge (\S+)/)?.[1] ?? '1970-01-01T00:00:00Z');
      const top = Math.min(Number(url.searchParams.get('$top') ?? 10), this.pageSize);
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const all = this.messages.filter((m) => m.received >= since).sort((a, b) => a.received - b.received);
      const page = all.slice(skip, skip + top);
      const next = new URL(url);
      next.searchParams.set('$skip', String(skip + top));
      const nextLink = skip + top < all.length ? (this.hostileNextLink ? `https://evil.example.test${next.pathname}${next.search}` : next.toString()) : undefined;
      return [200, {
        value: page.map((m) => ({ id: m.id, conversationId: m.conversationId, receivedDateTime: new Date(m.received).toISOString().replace('.000Z', 'Z'), parentFolderId: m.parentFolderId, isDraft: m.isDraft, from: people(hdr(m.raw, 'From'))[0] ?? null })),
        ...(nextLink ? { '@odata.nextLink': nextLink } : {}),
      }];
    }
    const one = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)(\/\$value)?$/);
    if (one) {
      const m = this.messages.find((x) => x.id === decodeURIComponent(one[1]!));
      if (!m) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (one[2]) return [200, Buffer.from(m.raw), 'message/rfc822'];
      if (/[,(]contentId[,)]/.test(url.searchParams.get('$expand') ?? '')) {
        return [400, { error: { message: "Could not find a property named 'contentId' on type 'microsoft.graph.attachment'." } }];
      }
      const sel = url.searchParams.get('$select') ?? '';
      if (sel.includes('subject')) return [200, inboxJson(m, (url.searchParams.get('$expand') ?? '').startsWith('attachments'))];
      const own = m.raw.split(/\r?\n\r?\n/)[0]!.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).filter((l) => l.includes(':')).map((l) => ({ name: l.slice(0, l.indexOf(':')), value: l.slice(l.indexOf(':') + 1).trim() }));
      return [200, {
        id: m.id, conversationId: m.conversationId, receivedDateTime: new Date(m.received).toISOString().replace('.000Z', 'Z'), parentFolderId: m.parentFolderId,
        ...(sel.includes('internetMessageHeaders') && m.headers !== null ? { internetMessageHeaders: m.headers ?? own } : {}),
        ...(url.searchParams.get('$expand')?.includes('0x007D') && m.transport ? { singleValueExtendedProperties: [{ id: 'String 0x007D', value: m.transport }] } : {}),
      }];
    }
    return [404, { error: { code: `not implemented in fake: ${req.method} ${url.pathname}` } }];
  }
}
