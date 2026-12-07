import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';

/**
 * A local stand-in for Google's OAuth and Gmail endpoints, for tests. It records every request so a test
 * can prove which calls were made (and that no mailbox write other than send ever was).
 */
export interface FakeMessage { id: string; threadId: string; raw: string; internalDate: number; historyId: number; labelIds: string[] }

export class FakeGoogle {
  server!: Server;
  base = '';
  requests: Array<{ method: string; path: string; search?: string }> = [];
  /** The next `count` authorized requests are answered with this quota error (a 403 "User rate limit exceeded", or a 429). */
  throttle: { count: number; status: 403 | 429 } | null = null;
  messages: FakeMessage[] = [];
  sent: Array<{ raw: string; threadId?: string; id: string; messageId: string }> = [];
  history = 1000;
  minHistory = 0;
  address = 'person@example.test';
  accessToken = 'at-1';
  revoked = false;
  grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly';
  failNext = 0;
  /** User labels of the mailbox (the inbox tests). */
  userLabels: Array<{ id: string; name: string }> = [];
  labelSeq = 0;
  /** Drafts: Google's draft id to the id of the draft's message (the message carries the DRAFT label). */
  drafts = new Map<string, string>();
  /** The next draft send fails with 503 (Gmail down). */
  failDraftSend = false;
  /** True: the mailbox holds none of what it sent (a mailbox that never saw the conversation). */
  hideSent = false;

  async start() {
    this.server = createServer((req, res) => this.handle(req).then(([status, body]) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    }));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop() { return new Promise<void>((r) => this.server.close(() => r())); }

  env(): Record<string, string> {
    return {
      GOOGLE_CLIENT_ID: 'fake-client', GOOGLE_CLIENT_SECRET: 'fake-secret', GOOGLE_AUTH_URL: `${this.base}/auth`, GOOGLE_TOKEN_URL: `${this.base}/token`,
      GOOGLE_REVOKE_URL: `${this.base}/revoke`, GOOGLE_API_BASE: this.base, GOOGLE_REDIRECT_URI: 'http://localhost:3000/mail/google/callback',
    };
  }

  /** Adds a mail to the mailbox (newest last). */
  add(raw: string, o: { threadId?: string; labelIds?: string[]; at?: number } = {}): FakeMessage {
    const m = { id: randomUUID().slice(0, 12), threadId: o.threadId ?? randomUUID().slice(0, 12), raw: Buffer.from(raw).toString('base64url'),
      internalDate: o.at ?? Date.now(), historyId: ++this.history, labelIds: o.labelIds ?? ['INBOX'] };
    this.messages.push(m);
    return m;
  }

  /** Gmail write attempts other than messages/send (should always be empty). */
  forbiddenWrites() {
    return this.requests.filter((r) => r.method !== 'GET' && !['/token', '/revoke'].includes(r.path) && r.path !== '/gmail/v1/users/me/messages/send');
  }

  /** Draft writes (drafts.create, update, delete, send). */
  draftWrites() { return this.requests.filter((r) => r.method !== 'GET' && /\/drafts/.test(r.path)); }

  private draftJson(did: string) { const m = this.messages.find((x) => x.id === this.drafts.get(did))!; return { id: did, message: { id: m.id, threadId: m.threadId, labelIds: m.labelIds } }; }

  private async body(req: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  }

  private async handle(req: IncomingMessage): Promise<[number, unknown]> {
    const url = new URL(req.url ?? '/', this.base);
    this.requests.push({ method: req.method ?? '', path: url.pathname, search: url.search });
    const raw = await this.body(req);
    if (url.pathname === '/token') {
      const p = new URLSearchParams(raw);
      if (p.get('grant_type') === 'authorization_code') {
        if (p.get('code') !== 'good-code') return [400, { error: 'invalid_grant' }];
        return [200, { access_token: this.accessToken, refresh_token: 'rt-1', expires_in: 3600, scope: this.grantedScope }];
      }
      if (this.revoked) return [400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }];
      this.accessToken = `at-${randomUUID().slice(0, 6)}`;
      return [200, { access_token: this.accessToken, expires_in: 3600, scope: this.grantedScope }];
    }
    if (url.pathname === '/revoke') return [200, {}];
    if (req.headers.authorization !== `Bearer ${this.accessToken}`) return [401, { error: 'unauthorized' }];
    if (this.throttle && this.throttle.count > 0) {
      this.throttle.count--;
      return this.throttle.status === 429 ? [429, { error: { code: 429, message: 'Too many requests', status: 'RESOURCE_EXHAUSTED' } }] : [403, { error: { code: 403, message: 'User rate limit exceeded.', errors: [{ reason: 'userRateLimitExceeded', domain: 'usageLimits' }] } }];
    }
    if (this.failNext > 0) { this.failNext--; return [503, { error: 'backend' }]; }
    const me = '/gmail/v1/users/me';

    // ── the live inbox (docs/plans/INBOX.md): labels, a label's messages (with a search), one message's metadata, a thread, and the person's own changes ──
    const bodyText = (m: FakeMessage) => { const t = Buffer.from(m.raw, 'base64url').toString('utf8'); const at = t.search(/\r?\n\r?\n/); return at < 0 ? '' : t.slice(at).trim(); };
    const headerOf = (m: FakeMessage, name: string) => { const t = Buffer.from(m.raw, 'base64url').toString('utf8').split(/\r?\n\r?\n/)[0]!.replace(/\r?\n[ \t]+/g, ' '); return t.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim(); };
    if (req.method === 'GET' && url.pathname === `${me}/labels`) {
      return [200, { labels: [...['INBOX', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'STARRED', 'UNREAD'].map((id) => ({ id, name: id, type: 'system' })), ...this.userLabels.map((l) => ({ ...l, type: 'user' }))] }];
    }
    const lab = url.pathname.match(/^\/gmail\/v1\/users\/me\/labels\/([^/]+)$/);
    if (req.method === 'GET' && lab) {
      const inL = this.messages.filter((m) => m.labelIds.includes(lab[1]!));
      return [200, { id: lab[1], name: this.userLabels.find((l) => l.id === lab[1])?.name ?? lab[1], messagesTotal: inL.length, messagesUnread: inL.filter((m) => m.labelIds.includes('UNREAD')).length }];
    }
    // ── the person's own labels (round 3.1): create, rename, remove (the mail keeps its other labels) ──
    if ((req.method === 'POST' && url.pathname === `${me}/labels`) || ((req.method === 'PATCH' || req.method === 'DELETE') && lab)) {
      if (!this.grantedScope.includes('gmail.modify')) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      const b = raw ? JSON.parse(raw) as { name?: string } : {};
      if (req.method === 'POST') {
        if (this.userLabels.some((l) => l.name.toLowerCase() === String(b.name).toLowerCase())) return [409, { error: { code: 409, message: 'Label name exists or conflicts' } }];
        const l = { id: `Label_${++this.labelSeq}`, name: String(b.name) };
        this.userLabels.push(l);
        return [200, { ...l, type: 'user' }];
      }
      const l = this.userLabels.find((x) => x.id === lab![1]);
      if (!l) return [404, {}];
      if (req.method === 'PATCH') {
        if (this.userLabels.some((x) => x !== l && x.name.toLowerCase() === String(b.name).toLowerCase())) return [409, { error: { code: 409 } }];
        l.name = String(b.name);
        return [200, { ...l, type: 'user' }];
      }
      this.userLabels = this.userLabels.filter((x) => x !== l);
      for (const m of this.messages) m.labelIds = m.labelIds.filter((x) => x !== l.id);
      return [204, {}];
    }
    const trash = url.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/(trash|untrash)$/);
    if (req.method === 'POST' && trash) {
      if (!this.grantedScope.includes('gmail.modify')) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      const m = this.messages.find((x) => x.id === trash[1]);
      if (!m) return [404, {}];
      m.labelIds = trash[2] === 'trash' ? [...new Set([...m.labelIds.filter((l) => l !== 'INBOX'), 'TRASH'])] : m.labelIds.filter((l) => l !== 'TRASH');
      return [200, { id: m.id, threadId: m.threadId, labelIds: m.labelIds }];
    }
    const inboxQ = req.method === 'GET' && url.pathname === `${me}/messages` && !url.searchParams.get('labelIds') && !!url.searchParams.get('q') && !/rfc822msgid:|-in:chats/.test(url.searchParams.get('q')!);
    if (req.method === 'GET' && url.pathname === `${me}/messages` && (url.searchParams.get('labelIds') || inboxQ)) {
      const label = url.searchParams.get('labelIds');
      const spamTrash = url.searchParams.get('includeSpamTrash') === 'true';
      let list = this.messages.filter((m) => (label ? m.labelIds.includes(label) : !m.labelIds.includes('DRAFT')) && (spamTrash || !m.labelIds.some((l) => l === 'SPAM' || l === 'TRASH'))).sort((a, b) => b.internalDate - a.internalDate);
      const terms = [...(url.searchParams.get('q') ?? '').matchAll(/(\w+:)?\(([^)]*)\)|\S+/g)].map((x) => (x[2] !== undefined ? `${x[1] ?? ''}${x[2]}` : x[0]));
      const day = (v: string) => Date.parse(`${v.replace(/\//g, '-')}T00:00:00Z`);
      for (const term of terms) {
        const t = term.toLowerCase();
        list = list.filter((m) => t === 'is:unread' ? m.labelIds.includes('UNREAD') : t === 'is:starred' ? m.labelIds.includes('STARRED') : t === 'has:attachment' ? /multipart\/mixed/i.test(headerOf(m, 'Content-Type') ?? '')
          : t === 'to:me' ? (headerOf(m, 'To') ?? '').toLowerCase().includes(this.address.toLowerCase())
          : t.startsWith('from:') ? (headerOf(m, 'From') ?? '').toLowerCase().includes(t.slice(5)) : t.startsWith('to:') ? (headerOf(m, 'To') ?? '').toLowerCase().includes(t.slice(3))
          : t.startsWith('subject:') ? (headerOf(m, 'Subject') ?? '').toLowerCase().includes(t.slice(8))
          : t.startsWith('after:') ? m.internalDate >= day(t.slice(6)) : t.startsWith('before:') ? m.internalDate < day(t.slice(7))
          : `${headerOf(m, 'Subject')} ${headerOf(m, 'From')} ${bodyText(m)}`.toLowerCase().includes(t));
      }
      const max = Math.min(Number(url.searchParams.get('maxResults') ?? 10), 100);
      const at = Number(url.searchParams.get('pageToken') ?? 0);
      const page = list.slice(at, at + max);
      return [200, { messages: page.map((m) => ({ id: m.id, threadId: m.threadId })), resultSizeEstimate: list.length, ...(at + max < list.length ? { nextPageToken: String(at + max) } : {}) }];
    }
    const thr = url.pathname.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)$/);
    if (req.method === 'GET' && thr) {
      const inT = this.messages.filter((m) => m.threadId === thr[1]);
      if (!inT.length) return [404, {}];
      return [200, { id: thr[1], messages: inT.map((m) => ({ id: m.id, threadId: m.threadId, labelIds: m.labelIds, internalDate: String(m.internalDate), snippet: bodyText(m).slice(0, 100) })) }];
    }
    const mod = url.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/modify$/);
    if (req.method === 'POST' && mod) {
      if (!this.grantedScope.includes('gmail.modify')) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      const m = this.messages.find((x) => x.id === mod[1]);
      if (!m) return [404, {}];
      const b = JSON.parse(raw || '{}') as { addLabelIds?: string[]; removeLabelIds?: string[] };
      m.labelIds = [...new Set([...m.labelIds, ...(b.addLabelIds ?? [])])].filter((l) => !(b.removeLabelIds ?? []).includes(l));
      return [200, { id: m.id, threadId: m.threadId, labelIds: m.labelIds }];
    }
    // ── drafts (drafts.list, create, update, delete, send): gmail.modify (or gmail.compose) is needed to write ──
    const canDraft = this.grantedScope.includes('gmail.modify') || this.grantedScope.includes('gmail.compose');
    if (req.method === 'GET' && url.pathname === `${me}/drafts`) return [200, { drafts: [...this.drafts.keys()].map((d) => this.draftJson(d)) }];
    const dr = url.pathname.match(/^\/gmail\/v1\/users\/me\/drafts\/([^/]+)$/);
    if (req.method === 'POST' && url.pathname === `${me}/drafts`) {
      if (!canDraft) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      const b = JSON.parse(raw) as { message: { raw: string; threadId?: string } };
      const m = this.add(Buffer.from(b.message.raw, 'base64url').toString('utf8'), { labelIds: ['DRAFT'], threadId: b.message.threadId });
      const did = `r${randomUUID().slice(0, 10)}`;
      this.drafts.set(did, m.id);
      return [200, this.draftJson(did)];
    }
    if (req.method === 'PUT' && dr) {
      if (!canDraft) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      const old = this.drafts.get(dr[1]!);
      if (!old) return [404, {}];
      const b = JSON.parse(raw) as { message: { raw: string; threadId?: string } };
      this.messages = this.messages.filter((x) => x.id !== old);
      const m = this.add(Buffer.from(b.message.raw, 'base64url').toString('utf8'), { labelIds: ['DRAFT'], threadId: b.message.threadId });
      this.drafts.set(dr[1]!, m.id);
      return [200, this.draftJson(dr[1]!)];
    }
    if (req.method === 'DELETE' && dr) {
      if (!canDraft) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      const old = this.drafts.get(dr[1]!);
      if (!old) return [404, {}];
      this.messages = this.messages.filter((x) => x.id !== old);
      this.drafts.delete(dr[1]!);
      return [200, {}];
    }
    if (req.method === 'POST' && url.pathname === `${me}/drafts/send`) {
      if (!canDraft) return [403, { error: { code: 403, status: 'PERMISSION_DENIED' } }];
      if (this.failDraftSend) return [503, { error: 'backend' }];
      const did = String((JSON.parse(raw) as { id: string }).id);
      const old = this.drafts.get(did);
      const m = this.messages.find((x) => x.id === old);
      if (!old || !m) return [404, {}];
      const text = Buffer.from(m.raw, 'base64url').toString('utf8');
      const id = `sent-${randomUUID().slice(0, 8)}`;
      this.messages = this.messages.filter((x) => x.id !== old);
      this.drafts.delete(did);
      this.sent.push({ raw: text, threadId: m.threadId, id, messageId: text.match(/^Message-ID:\s*(.+)$/im)?.[1]?.trim() ?? `<${id}@mail.example.test>` });
      return [200, { id, threadId: m.threadId, labelIds: ['SENT'] }];
    }
    if (req.method === 'GET' && url.pathname === `${me}/profile`) return [200, { emailAddress: this.address, historyId: String(this.history) }];
    if (req.method === 'GET' && url.pathname === `${me}/messages` && /rfc822msgid:/.test(url.searchParams.get('q') ?? '')) {
      const want = url.searchParams.get('q')!.match(/rfc822msgid:(\S+)/)![1]!;
      const idOf = (rawText: string) => rawText.match(/^Message-ID:\s*<?([^>\r\n]+)>?\s*$/im)?.[1]?.trim();
      const hit = this.messages.find((m) => idOf(Buffer.from(m.raw, 'base64url').toString('utf8')) === want)
        ?? (this.hideSent ? undefined : this.sent.map((x) => this.sentAsMessage(x.id)!).find((m) => idOf(Buffer.from(m.raw, 'base64url').toString('utf8')) === want));
      return [200, hit ? { messages: [{ id: hit.id, threadId: hit.threadId }] } : { resultSizeEstimate: 0 }];
    }
    if (req.method === 'GET' && url.pathname === `${me}/messages`) {
      const after = Number(url.searchParams.get('q')?.match(/after:(\d+)/)?.[1] ?? 0) * 1000;
      const list = this.messages.filter((m) => m.internalDate > after && !m.labelIds.some((l) => ['DRAFT', 'SPAM', 'TRASH'].includes(l))).reverse();   // like Gmail, spam and trash are left out unless asked for
      return [200, { messages: list.map((m) => ({ id: m.id, threadId: m.threadId })), resultSizeEstimate: list.length }];
    }
    if (req.method === 'GET' && url.pathname === `${me}/history`) {
      const start = Number(url.searchParams.get('startHistoryId'));
      if (start < this.minHistory) return [404, { error: 'notFound' }];
      const added = this.messages.filter((m) => m.historyId > start);
      return [200, { history: added.map((m) => ({ id: String(m.historyId), messagesAdded: [{ message: { id: m.id, threadId: m.threadId, labelIds: m.labelIds } }] })), historyId: String(this.history) }];
    }
    const one = url.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/);
    if (req.method === 'GET' && one) {
      const m = this.messages.find((x) => x.id === one[1]) ?? this.sentAsMessage(one[1]!);
      if (!m) return [404, {}];
      if (url.searchParams.get('format') === 'metadata') {
        const wanted = url.searchParams.getAll('metadataHeaders');
        const names = wanted.length ? wanted : ['Message-ID'];
        const headers = names.map((n) => ({ name: n, value: headerOf(m, n) })).filter((h) => h.value !== undefined);
        return [200, { id: m.id, threadId: m.threadId, labelIds: m.labelIds, internalDate: String(m.internalDate), sizeEstimate: m.raw.length, snippet: bodyText(m).replace(/\s+/g, ' ').slice(0, 100), payload: { mimeType: (headerOf(m, 'Content-Type') ?? 'text/plain').split(';')[0], headers } }];
      }
      return [200, { id: m.id, threadId: m.threadId, raw: m.raw, internalDate: String(m.internalDate), historyId: String(m.historyId), labelIds: m.labelIds, snippet: bodyText(m).replace(/\s+/g, ' ').slice(0, 100), sizeEstimate: m.raw.length }];
    }
    if (req.method === 'POST' && url.pathname === `${me}/messages/send`) {
      const b = JSON.parse(raw) as { raw: string; threadId?: string };
      const id = `sent-${randomUUID().slice(0, 8)}`;
      const text = Buffer.from(b.raw, 'base64url').toString('utf8');
      const messageId = text.match(/^Message-ID:\s*(.+)$/im)?.[1]?.trim() ?? `<${id}@mail.example.test>`;
      this.sent.push({ raw: text, threadId: b.threadId, id, messageId });
      return [200, { id, threadId: b.threadId ?? `thread-${id}`, labelIds: ['SENT'] }];
    }
    return [405, { error: `not implemented in fake: ${req.method} ${url.pathname}` }];
  }

  private sentAsMessage(id: string): FakeMessage | undefined {
    const s = this.sent.find((x) => x.id === id);
    return s ? { id, threadId: s.threadId ?? `thread-${id}`, raw: Buffer.from(s.raw).toString('base64url'), internalDate: Date.now(), historyId: this.history, labelIds: ['SENT'] } : undefined;
  }
}
