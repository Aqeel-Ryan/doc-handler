import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { allKeys } from '@spot/kernel';
import { requireComposeGrant, requireGrant, requireManageGrant, type ApprovalGrant, type ComposeGrant, type ManageGrant } from './grant.ts';
import { decryptJson, encryptJson, mailKey } from './secret.ts';

/**
 * Gmail over plain HTTPS (no SDK). Sign-in happens on Google's own page (OAuth); MARSA never sees the
 * Google password. Endpoints are configurable so tests run against a local fake server.
 *
 * WRITE WHITELIST: the shared request door below only lets a GET, or POST .../messages/send (a human pressed Send), through. The other writes (manage(), manageTrash(), manageLabel()) are a
 * person's explicit change in the inbox (read, flag, archive, move, delete to the Trash, the person's own labels), with a ManageGrant that only the inbox write routes can build. Everything else
 * (a delete for good, system labels, filters, settings) is refused before a request is made. OAuth token calls are not mailbox writes.
 */

export const READ_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly'];
export const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
/**
 * "Allow managing mail" (step 3c): gmail.modify. Google's scope table (developers.google.com/workspace/gmail/api/auth/scopes, checked 5 Dec 2026) says it reads, composes AND sends, and only
 * leaves out immediate permanent deletion; the reference pages of drafts.create, drafts.update, drafts.delete and drafts.send list gmail.modify among their scopes. So gmail.send is NOT also asked for.
 * It is a RESTRICTED scope: the product stays INTERNAL-ONLY (a Google Workspace app of the company's own, "Internal" user type) until the owner decides on Google's verification. Nothing here claims verification.
 */
export const MANAGE_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
/** Whether a stored grant lets MARSA send for the person: the narrow gmail.send, or gmail.modify (which includes sending). */
export const googleCanSend = (scopes: readonly string[]): boolean => scopes.includes(SEND_SCOPE) || scopes.includes(MANAGE_SCOPE);

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  apiBase: string;
}

/** null when GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / MAIL_TOKEN_KEY are missing: the UI shows "Not set up yet". */
export function googleConfig(env: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !tokenKey(env)) return null;
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: env.GOOGLE_REDIRECT_URI?.trim() || 'http://127.0.0.1:3110/api/proxy/mailboxes/google/callback',
    authUrl: env.GOOGLE_AUTH_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token',
    revokeUrl: env.GOOGLE_REVOKE_URL ?? 'https://oauth2.googleapis.com/revoke',
    apiBase: env.GOOGLE_API_BASE ?? 'https://gmail.googleapis.com',
  };
}

/** What is missing, in plain words, for the "Not set up yet" state. */
export function googleMissing(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (!env.GOOGLE_CLIENT_ID) out.push('GOOGLE_CLIENT_ID');
  if (!env.GOOGLE_CLIENT_SECRET) out.push('GOOGLE_CLIENT_SECRET');
  if (!tokenKey(env)) out.push('MAIL_TOKEN_KEY');
  return out;
}

// ── token encryption at rest (AES-256-GCM, key from MAIL_TOKEN_KEY: 32 bytes, base64; see secret.ts) ──

const tokenKey = mailKey;

export interface Tokens { access_token: string; refresh_token: string | null; expires_at: number; scope: string }

/** The tokens of one mailbox, bound to that mailbox's row (MARSA-SEC-039): swapped into another mailbox they do not open. */
export const tokenBind = (mailboxId: string) => `mailbox.token:${mailboxId}`;
export function encryptTokens(t: Tokens, mailboxId: string, env: NodeJS.ProcessEnv = process.env): string {
  return encryptJson(t, tokenBind(mailboxId), env);
}

export function decryptTokens(s: string, mailboxId: string, env: NodeJS.ProcessEnv = process.env): Tokens {
  return decryptJson<Tokens>(s, tokenBind(mailboxId), env);
}

// ── OAuth state: binds the round trip to the session that started it, for 10 minutes, once ──

export const STATE_MINUTES = 10;
/** A key of its own for signing states, derived from the mail key so the one key is never used for two jobs (MARSA-SEC-037). */
const stateKey = (key: Buffer): Buffer => createHmac('sha256', key).update('marsa:oauth-state:v2').digest();

/** `purpose.nonce.issuedAt.mac`: the mac covers the session, the purpose, the random part and the time. */
export function signState(sessionId: string, purpose: 'read' | 'send' | 'manage', env: NodeJS.ProcessEnv = process.env, now = Date.now()): string {
  const nonce = randomBytes(16).toString('base64url');
  const iat = Math.floor(now / 1000).toString(36);
  const mac = createHmac('sha256', stateKey(tokenKey(env)!)).update(`${sessionId}.${purpose}.${nonce}.${iat}`).digest('base64url');
  return `${purpose}.${nonce}.${iat}.${mac}`;
}

export function checkState(state: string, sessionId: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): 'read' | 'send' | 'manage' | null {
  const [purpose, nonce, iat, mac] = state.split('.');
  if ((purpose !== 'read' && purpose !== 'send' && purpose !== 'manage') || !nonce || !iat || !mac) return null;
  const issued = parseInt(iat, 36) * 1000;
  if (!Number.isFinite(issued) || now - issued > STATE_MINUTES * 60_000 || issued - now > 60_000) return null;   // too old, or from the future
  // Any loaded key: a state signed just before a rotation still checks out.
  const a = Buffer.from(mac);
  for (const key of allKeys('MAIL', env)) {
    const b = Buffer.from(createHmac('sha256', stateKey(key)).update(`${sessionId}.${purpose}.${nonce}.${iat}`).digest('base64url'));
    if (a.length === b.length && timingSafeEqual(a, b)) return purpose;
  }
  return null;
}

/** Spends the state: true the first time, false if it was used before. Call after checkState says it is genuine. */
export async function consumeState(db: { query: (q: string, p?: unknown[]) => Promise<{ rowCount: number | null }> }, state: string): Promise<boolean> {
  const nonce = state.split('.')[1] ?? '';
  const hash = createHash('sha256').update(nonce).digest('hex');
  const r = await db.query(`INSERT INTO oauth_state_use (nonce_hash) VALUES ($1) ON CONFLICT DO NOTHING`, [hash]);
  if (Math.random() < 0.02) await db.query(`DELETE FROM oauth_state_use WHERE used_at < now() - interval '1 day'`).catch(() => undefined);
  return r.rowCount === 1;
}

// ── errors ──

/** The grant was revoked or expired (in Testing mode Google expires grants after about 7 days). */
export class ReconnectNeeded extends Error {}
export class ForbiddenMailboxWrite extends Error {}
/** The provider refused a change a person asked for (mark read, flag, archive) because the mailbox was connected with read permission only (Graph 403, Gmail 403). */
export class ManageDenied extends Error {}
export class HistoryExpired extends Error {}
/** The mail is not (or no longer) in the mailbox. */
export class MailNotFound extends Error {}
const noControl = (s: string) => [...s].filter((c) => { const n = c.charCodeAt(0); return n >= 32 && n !== 127; }).join('');
/** Gmail refused a change because of a clash (a label of that name already exists). */
export class GmailConflict extends Error {}
/** The id of a label the person made (Gmail's system labels are words in capitals). */
export const GMAIL_USER_LABEL = /^Label_[A-Za-z0-9_-]{1,100}$/;
const gmailId = (id: string) => { if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw new ForbiddenMailboxWrite('Gmail change refused: not an id'); return id; };

export function authorizeUrl(cfg: GoogleConfig, state: string, scopes: string[], loginHint?: string): string {
  const u = new URL(cfg.authUrl);
  u.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: scopes.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state, ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  return u.toString();
}

async function tokenCall(cfg: GoogleConfig, params: Record<string, string>): Promise<Tokens> {
  const r = await fetch(cfg.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }).toString(),
  });
  const b = await r.json().catch(() => ({})) as Record<string, string | number>;
  if (!r.ok) {
    if (b.error === 'invalid_grant' || r.status === 400 || r.status === 401) throw new ReconnectNeeded(String(b.error ?? r.status));
    throw new Error(`token endpoint ${r.status}`);
  }
  return {
    access_token: String(b.access_token), refresh_token: b.refresh_token ? String(b.refresh_token) : params.refresh_token ?? null,
    expires_at: Date.now() + Number(b.expires_in ?? 3600) * 1000, scope: String(b.scope ?? ''),
  };
}

export const exchangeCode = (cfg: GoogleConfig, code: string) => tokenCall(cfg, { code, grant_type: 'authorization_code', redirect_uri: cfg.redirectUri });

export async function revokeToken(cfg: GoogleConfig, token: string): Promise<void> {
  await fetch(cfg.revokeUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString() }).catch(() => {});
}

/**
 * GMAIL QUOTA (owner's G2, 5 Dec 2026). From Google's quota page, read 6 Dec 2026 (https://developers.google.com/workspace/gmail/api/reference/quota): messages.get costs 20 units with format metadata or
 * minimal and 60 with full or raw; messages.list 5; history.list 2; threads.get 10; labels.get, labels.list and getProfile 1; the per-user limit is 6,000 units a minute; going over answers 403 "User rate
 * limit exceeded" (some answers use 429); Google recommends truncated exponential backoff (https://developers.google.com/workspace/gmail/api/guides/handle-errors#exponential-backoff).
 * MARSA keeps every mailbox to at most GMAIL_UNITS_PER_MINUTE (3,000: half the limit, look-back included), counted by this table before each call.
 */
export const GMAIL_UNITS_PER_MINUTE = 3000;
export function gmailUnits(method: string, path: string): number {
  const [route, query = ''] = path.split('?');
  if (/\/messages\/send$/.test(route!)) return 100;
  if (/\/messages\/[^/]+\/attachments\//.test(route!)) return 5;
  if (/\/messages\/[^/]+$/.test(route!)) return /(?:^|&)format=(?:metadata|minimal)\b/.test(query) ? 20 : /(?:^|&)format=(?:full|raw)\b/.test(query) || !/format=/.test(query) ? 60 : 20;
  if (/\/threads\/[^/]+$/.test(route!)) return 10;
  if (/\/messages$/.test(route!)) return 5;
  if (/\/history$/.test(route!)) return 2;
  if (/\/(?:labels|profile)(?:\/[^/]+)?$/.test(route!)) return 1;
  return 5;
}
/** A rolling one-minute budget per mailbox. `wait(units)` is how long to wait before the call fits; `spend` records it. The clock is replaceable so a test can run a week in a second. */
export class GmailPacer {
  private log: Array<{ at: number; units: number }> = [];
  constructor(readonly limit = GMAIL_UNITS_PER_MINUTE, private readonly now: () => number = () => Date.now()) {}
  private trim(t: number) { while (this.log.length && this.log[0]!.at <= t - 60_000) this.log.shift(); }
  used(): number { const t = this.now(); this.trim(t); return this.log.reduce((a, b) => a + b.units, 0); }
  wait(units: number): number {
    const t = this.now(); this.trim(t);
    let used = this.log.reduce((a, b) => a + b.units, 0);
    if (used + units <= this.limit) return 0;
    for (const e of this.log) { used -= e.units; if (used + units <= this.limit) return Math.max(0, e.at + 60_000 - t) + 1; }
    return 60_000;
  }
  spend(units: number) { this.log.push({ at: this.now(), units }); }
}
const pacers = new Map<string, GmailPacer>();
export const pacerFor = (key: string): GmailPacer => { let p = pacers.get(key); if (!p) pacers.set(key, p = new GmailPacer(undefined, gmailClock.now)); return p; };
export const gmailClock: { now: () => number; sleep: (ms: number) => Promise<void> } = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
/** For tests: a virtual clock, and forget the pacers. */
export function setGmailClock(c: { now: () => number; sleep: (ms: number) => Promise<void> } | null) { gmailClock.now = c?.now ?? (() => Date.now()); gmailClock.sleep = c?.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))); pacers.clear(); }
/** The budget for this pass is spent: the reader stops where it is (its progress is saved) and the next pass goes on. Never an error for the mailbox. */
export class GmailPaced extends Error {}
/** Google kept answering "User rate limit exceeded" (403) or 429 after the backoff: the same, stop and resume later. */
export class GmailRateLimited extends Error {}
const MAX_INLINE_WAIT_MS = 2000;
const BACKOFF_TRIES = 5;
const isRateLimit = (status: number, body: string) => status === 429 || (status === 403 && /rateLimitExceeded|userRateLimitExceeded|rate limit exceeded/i.test(body));

/** How long one Gmail request may take. */
const GMAIL_TIMEOUT_MS = Math.max(1000, Number(process.env.GMAIL_TIMEOUT_MS) || 20_000);

export interface GmailMessageRef { id: string; threadId: string; labelIds?: string[] }

/** A Gmail client for one mailbox. Refreshes its access token and reports new tokens through onTokens. */
export class Gmail {
  constructor(private readonly cfg: GoogleConfig, private tokens: Tokens, private readonly onTokens: (t: Tokens) => Promise<void>, private readonly pace?: GmailPacer) {}

  private async access(): Promise<string> {
    if (this.tokens.expires_at - 60_000 > Date.now()) return this.tokens.access_token;
    if (!this.tokens.refresh_token) throw new ReconnectNeeded('no refresh token');
    this.tokens = await tokenCall(this.cfg, { refresh_token: this.tokens.refresh_token, grant_type: 'refresh_token' });
    await this.onTokens(this.tokens);
    return this.tokens.access_token;
  }

  /** The single door to the Gmail API. Enforces the write whitelist before any request is made. */
  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
    if (method !== 'GET' && !(method === 'POST' && /^\/gmail\/v1\/users\/me\/messages\/send$/.test(path))) {
      throw new ForbiddenMailboxWrite(`${method} ${path} is not allowed: MARSA only reads, and sends when a person presses Send`);
    }
    const units = gmailUnits(method, path);
    let r!: Response;
    for (let attempt = 0; ; attempt++) {
      if (this.pace) {
        const w = this.pace.wait(units);
        if (w > MAX_INLINE_WAIT_MS) throw new GmailPaced('this mailbox has used its share of the minute');
        if (w > 0) await gmailClock.sleep(w);
        this.pace.spend(units);
      }
      r = await fetch(`${this.cfg.apiBase}${path}`, {
        method, headers: { authorization: `Bearer ${await this.access()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
      });
      if (r.status !== 429 && r.status !== 403) break;
      const text = await r.clone().text().catch(() => '');
      if (!isRateLimit(r.status, text)) break;   // another 403 (a permission): not a quota matter
      // truncated exponential backoff (1 s, 2 s, 4 s, 8 s ... with a little jitter, never more than 16 s), or the server's own Retry-After when it gives one
      if (attempt + 1 >= BACKOFF_TRIES) throw new GmailRateLimited('Gmail asked us to slow down');
      const ra = Number(r.headers.get('retry-after'));
      await gmailClock.sleep(Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2 ** attempt * 1000 + Math.floor(Math.random() * 250), 16_000));
    }
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    if (r.status === 404 && path.includes('/history')) throw new HistoryExpired('history cursor too old');
    if (r.status === 404) throw new MailNotFound(`Gmail ${method} ${path.split('?')[0]!.replace(/messages\/[^/]+/, 'messages/:id')} 404`);
    if (!r.ok) throw new Error(`Gmail ${method} ${path.split('?')[0]} ${r.status}`);
    return r.json();
  }

  profile(): Promise<{ emailAddress: string; historyId: string }> {
    return this.request('GET', '/gmail/v1/users/me/profile');
  }

  async listSince(after: Date, max = 500): Promise<GmailMessageRef[]> {
    const out: GmailMessageRef[] = [];
    let page: string | undefined;
    do {
      const q = new URLSearchParams({ q: `after:${Math.floor(after.getTime() / 1000)} -in:chats -in:drafts`, maxResults: '100', ...(page ? { pageToken: page } : {}) });
      const r = await this.request('GET', `/gmail/v1/users/me/messages?${q}`);
      out.push(...(r.messages ?? []));
      page = r.nextPageToken;
    } while (page && out.length < max);
    return out.slice(0, max);
  }

  /** New messages since a history id, oldest first, with the history id after each. */
  async historySince(startHistoryId: string): Promise<{ messages: Array<GmailMessageRef & { historyId: string }>; historyId: string }> {
    const messages: Array<GmailMessageRef & { historyId: string }> = [];
    let page: string | undefined;
    let last = startHistoryId;
    do {
      const q = new URLSearchParams({ startHistoryId, historyTypes: 'messageAdded', ...(page ? { pageToken: page } : {}) });
      const r = await this.request('GET', `/gmail/v1/users/me/history?${q}`);
      for (const h of r.history ?? []) for (const a of h.messagesAdded ?? []) messages.push({ ...a.message, historyId: h.id });
      last = r.historyId ?? last;
      page = r.nextPageToken;
    } while (page);
    return { messages, historyId: last };
  }

  /** The headers and labels of one message, format=metadata (20 units, not the 60 of raw): what the sorter's first look needs. */
  async head(id: string): Promise<{ headers: Record<string, string[]>; labelIds: string[]; threadId: string }> {
    const names = ['From', 'Subject', 'List-Unsubscribe', 'List-Id', 'Precedence', 'Auto-Submitted'].map((h) => `metadataHeaders=${h}`).join('&');
    const r = await this.request('GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&${names}`);
    const headers: Record<string, string[]> = {};
    for (const h of r.payload?.headers ?? []) (headers[String(h.name).toLowerCase()] ??= []).push(String(h.value));
    return { headers, labelIds: Array.isArray(r.labelIds) ? r.labelIds.map(String) : [], threadId: String(r.threadId ?? '') };
  }

  async raw(id: string): Promise<{ raw: Uint8Array; threadId: string; internalDate: Date; historyId: string; labelIds: string[] }> {
    const r = await this.request('GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=raw`);
    return { raw: new Uint8Array(Buffer.from(String(r.raw), 'base64url')), threadId: r.threadId, internalDate: new Date(Number(r.internalDate)), historyId: r.historyId, labelIds: Array.isArray(r.labelIds) ? r.labelIds.map(String) : [] };
  }

  /** One message by its Message-ID header (any age, any label). */
  async findByRfcId(messageId: string): Promise<string | null> {
    const q = new URLSearchParams({ q: `rfc822msgid:${messageId.trim().replace(/^<|>$/g, '')}`, maxResults: '1' });
    const r = await this.request('GET', `/gmail/v1/users/me/messages?${q}`);
    return r.messages?.[0]?.id ?? null;
  }

  /** The thread a message of THIS mailbox is in (Gmail thread ids exist only inside the mailbox that owns them). */
  async threadIdOf(id: string): Promise<string | null> {
    const r = await this.request('GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=minimal`);
    return r.threadId ?? null;
  }

  async messageIdHeader(id: string): Promise<string | null> {
    const r = await this.request('GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Message-ID`);
    return (r.payload?.headers ?? []).find((h: { name: string }) => h.name.toLowerCase() === 'message-id')?.value ?? null;
  }

  /** The only write. Called only from the send path after a person pressed Send (see send.ts). */
  async sendRaw(grant: ApprovalGrant, rfc822: Uint8Array, threadId?: string | null): Promise<{ id: string; threadId: string }> {
    requireGrant(grant, ['email', 'job_message']);
    return this.request('POST', '/gmail/v1/users/me/messages/send', { raw: Buffer.from(rfc822).toString('base64url'), ...(threadId ? { threadId } : {}) });
  }

  /** A read (GET) for the live inbox port. Same door as every other read. */
  readJson(path: string): Promise<any> { return this.request('GET', path); }

  /**
   * The writes besides send: a person's explicit change in the inbox (decisions 31 and 59). Each goes through `change()` below and nothing else is let through:
   *   labels of a mail   POST .../messages/{id}/modify touching ONLY UNREAD, STARRED, INBOX, SPAM and the person's own labels (Label_...): read, flag, archive and move (a move is a label change)
   *   Delete             POST .../messages/{id}/trash (to the Trash, never for good) and .../untrash (Undo, or a move out of the Trash)
   *   folders            POST .../labels, PATCH .../labels/{id} (name only), DELETE .../labels/{id}: only the person's own labels (Label_...); a label's removal leaves its mail in All Mail
   * Never messages.delete, batchDelete, a system label's name, drafts, filters or settings. Needs gmail.modify: without it Google answers 403, which comes back as `ManageDenied`.
   */
  async manage(grant: ManageGrant, id: string, change: { add?: string[]; remove?: string[] }): Promise<any> {
    requireManageGrant(grant);
    const body = { addLabelIds: change.add ?? [], removeLabelIds: change.remove ?? [] };
    const ok = (l: string) => ['UNREAD', 'STARRED', 'INBOX', 'SPAM'].includes(l) || GMAIL_USER_LABEL.test(l);
    if (![...body.addLabelIds, ...body.removeLabelIds].every(ok)) throw new ForbiddenMailboxWrite('Gmail modify may only touch UNREAD, STARRED, INBOX, SPAM and the person\'s own labels');
    return this.change(grant, 'POST', `/gmail/v1/users/me/messages/${gmailId(id)}/modify`, body);
  }

  /** Delete (to the Trash) or its Undo (out of the Trash). Never a delete for good. */
  async manageTrash(grant: ManageGrant, id: string, toTrash: boolean): Promise<any> {
    requireManageGrant(grant);
    return this.change(grant, 'POST', `/gmail/v1/users/me/messages/${gmailId(id)}/${toTrash ? 'trash' : 'untrash'}`, undefined);
  }

  /** The person's own labels (Gmail's folders): make one, rename one, remove one. System labels are refused. */
  async manageLabel(grant: ManageGrant, op: { kind: 'create'; name: string } | { kind: 'rename'; id: string; name: string } | { kind: 'delete'; id: string }): Promise<any> {
    requireManageGrant(grant);
    const name = (n: string) => { if (typeof n !== 'string' || !n.trim() || n.length > 225 || noControl(n) !== n) throw new ForbiddenMailboxWrite('Gmail label name refused'); return n; };
    const own = (x: string) => { if (!GMAIL_USER_LABEL.test(x)) throw new ForbiddenMailboxWrite('Gmail may only change the person\'s own labels'); return x; };
    if (op.kind === 'create') return this.change(grant, 'POST', '/gmail/v1/users/me/labels', { name: name(op.name), labelListVisibility: 'labelShow', messageListVisibility: 'show' });
    if (op.kind === 'rename') return this.change(grant, 'PATCH', `/gmail/v1/users/me/labels/${own(op.id)}`, { name: name(op.name) });
    return this.change(grant, 'DELETE', `/gmail/v1/users/me/labels/${own(op.id)}`, undefined);
  }

  private async change(grant: ManageGrant, method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown): Promise<any> {
    requireManageGrant(grant);
    const allowed = (method === 'POST' && /^\/gmail\/v1\/users\/me\/(messages\/[A-Za-z0-9_-]{1,200}\/(modify|trash|untrash)|labels)$/.test(path))
      || ((method === 'PATCH' || method === 'DELETE') && /^\/gmail\/v1\/users\/me\/labels\/Label_[A-Za-z0-9_-]{1,100}$/.test(path));
    if (!allowed) throw new ForbiddenMailboxWrite(`${method} ${path} is not allowed: MARSA changes only what a person asked for in the inbox`);
    const r = await fetch(`${this.cfg.apiBase}${path}`, {
      method, headers: { authorization: `Bearer ${await this.access()}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
    });
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    if (r.status === 403) throw new ManageDenied('Google refused the change: the mailbox was connected read-only');
    if (r.status === 404) throw new MailNotFound(`Gmail ${method} ${path.includes('/labels') ? 'labels' : 'modify'} 404`);
    if (r.status === 409) throw new GmailConflict('Gmail: a label of that name already exists');
    if (!r.ok) throw new Error(`Gmail ${method} ${path.includes('/labels') ? 'labels' : 'modify'} ${r.status}`);
    const text = await r.text().catch(() => '');
    try { return text ? JSON.parse(text) : null; } catch { return null; }
  }


  /**
   * THE compose door of Gmail (step 3c): drafts.create (POST .../drafts), drafts.update (PUT .../drafts/{id}), drafts.delete (DELETE .../drafts/{id}) and drafts.send (POST .../drafts/send), each behind a
   * ComposeGrant only '@spot/mail/compose' makes. gmail.modify covers all four (Google's reference pages list it). Anything else is refused before a request is made. Reads (drafts.list, drafts.get) are GETs through the
   * ordinary door. A 403 is `ManageDenied`; a 404 is `MailNotFound` (for a send: the draft is gone, which is how a second click on Send is told "already sent").
   */
  async compose(grant: ComposeGrant, method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<any> {
    requireComposeGrant(grant);
    const ok = (method === 'POST' && /^\/gmail\/v1\/users\/me\/drafts(?:\/send)?$/.test(path)) || (method === 'PUT' && /^\/gmail\/v1\/users\/me\/drafts\/[A-Za-z0-9_-]{1,200}$/.test(path)) || (method === 'DELETE' && /^\/gmail\/v1\/users\/me\/drafts\/[A-Za-z0-9_-]{1,200}$/.test(path));
    if (!ok) throw new ForbiddenMailboxWrite(`${method} ${path} is not allowed: MARSA composes only the person's own drafts`);
    const r = await fetch(`${this.cfg.apiBase}${path}`, {
      method, headers: { authorization: `Bearer ${await this.access()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
    });
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    if (r.status === 403) throw new ManageDenied('Google refused the change: the mailbox was not allowed to manage or send');
    if (r.status === 404) throw new MailNotFound(`Gmail ${method} drafts 404`);
    if (!r.ok) throw new Error(`Gmail ${method} drafts ${r.status}`);
    const text = await r.text().catch(() => '');
    return text ? JSON.parse(text) : null;
  }

  /** For tests of the whitelist: any other method is refused before the network. */
  async attempt(method: 'GET' | 'POST', path: string): Promise<unknown> {
    return this.request(method, path);
  }
}
