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
  transport?: string }

const FOLDERS = ['inbox', 'sentitems', 'junkemail', 'deleteditems', 'drafts'] as const;
type Folder = (typeof FOLDERS)[number];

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
  /** Small pages so paging is exercised. */
  pageSize = 2;
  /** A paging link to another host (the client must refuse it). */
  hostileNextLink = false;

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

  /** Adds a mail to the mailbox (newest last). Arrival time is kept to the second, as Graph reports it. */
  add(raw: string, o: { at?: number; folder?: Folder; conversationId?: string; isDraft?: boolean; headers?: FakeGraphMessage['headers']; transport?: string } = {}): FakeGraphMessage {
    const m = {
      id: `AAMk${randomUUID().replace(/-/g, '').slice(0, 16)}`, conversationId: o.conversationId ?? `conv-${randomUUID().slice(0, 8)}`,
      raw, received: Math.floor((o.at ?? Date.now()) / 1000) * 1000, parentFolderId: this.folderId(o.folder ?? 'inbox'), isDraft: o.isDraft ?? false,
      ...(o.headers !== undefined ? { headers: o.headers } : {}), ...(o.transport ? { transport: o.transport } : {}),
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
    if (req.headers.authorization !== `Bearer ${this.accessToken}`) return [401, { error: { code: 'InvalidAuthenticationToken' } }];
    if (this.delayNextMs > 0) { const d = this.delayNextMs; this.delayNextMs = 0; await new Promise<void>((r) => setTimeout(r, d)); }
    if (this.throttleNext > 0) { this.throttleNext--; return [429, { error: { code: 'TooManyRequests' } }]; }
    if (this.failNext > 0) { this.failNext--; return [503, { error: { code: 'ServiceUnavailable' } }]; }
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
    if (req.method !== 'GET') return [405, { error: { code: 'MethodNotAllowed' } }];

    if (url.pathname === '/v1.0/me') return [200, { mail: this.address, userPrincipalName: this.address }];
    if (this.mailForbidden && url.pathname.startsWith('/v1.0/me/m')) return [403, { error: { code: 'ErrorAccessDenied' } }];
    const folder = url.pathname.match(/^\/v1\.0\/me\/mailFolders\/([a-z]+)$/);
    if (folder) return FOLDERS.includes(folder[1] as Folder) ? [200, { id: this.folderId(folder[1] as Folder) }] : [404, {}];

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
        value: page.map((m) => ({ id: m.id, conversationId: m.conversationId, receivedDateTime: new Date(m.received).toISOString().replace('.000Z', 'Z'), parentFolderId: m.parentFolderId, isDraft: m.isDraft })),
        ...(nextLink ? { '@odata.nextLink': nextLink } : {}),
      }];
    }
    const one = url.pathname.match(/^\/v1\.0\/me\/messages\/([^/]+)(\/\$value)?$/);
    if (one) {
      const m = this.messages.find((x) => x.id === decodeURIComponent(one[1]!));
      if (!m) return [404, { error: { code: 'ErrorItemNotFound' } }];
      if (one[2]) return [200, Buffer.from(m.raw), 'message/rfc822'];
      const sel = url.searchParams.get('$select') ?? '';
      const own = m.raw.split(/\r?\n\r?\n/)[0]!.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).filter((l) => l.includes(':')).map((l) => ({ name: l.slice(0, l.indexOf(':')), value: l.slice(l.indexOf(':') + 1).trim() }));
      return [200, {
        id: m.id, conversationId: m.conversationId, receivedDateTime: new Date(m.received).toISOString().replace('.000Z', 'Z'),
        ...(sel.includes('internetMessageHeaders') && m.headers !== null ? { internetMessageHeaders: m.headers ?? own } : {}),
        ...(url.searchParams.get('$expand')?.includes('0x007D') && m.transport ? { singleValueExtendedProperties: [{ id: 'String 0x007D', value: m.transport }] } : {}),
      }];
    }
    return [404, { error: { code: `not implemented in fake: ${req.method} ${url.pathname}` } }];
  }
}
