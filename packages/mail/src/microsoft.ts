import { ForbiddenMailboxWrite, ManageDenied, ReconnectNeeded, type Tokens } from './google.ts';
import { requireComposeGrant, requireManageGrant, type ComposeGrant, type ManageGrant } from './grant.ts';
import { mailKey } from './secret.ts';

/**
 * Outlook / Microsoft 365 over Microsoft Graph, plain HTTPS (no SDK). Sign-in happens on Microsoft's own
 * page (OAuth 2.0, Microsoft identity platform v2); MARSA never sees the Microsoft password. Endpoints are
 * configurable so tests run against a local fake server (packages/mail/test/fake-graph.ts).
 *
 * READING IS READ ONLY: every request this file makes to Graph is a GET, and anything that is not a GET is refused
 * here before a request is made. OAuth token calls are not mailbox writes. Mail.Send is asked for only when a person
 * chooses "Allow MARSA to send" (a separate consent), and the two POSTs that send a message live in send-door.ts,
 * which only the Send route imports; nothing the worker reaches can send.
 *
 * Tokens are stored in the same shape (Tokens) and encryption as Google's (secret.ts, MAIL_TOKEN_KEY).
 */

/** Read-only. offline_access gives the refresh token; User.Read the address; Mail.Read the mail. */
export const MICROSOFT_READ_SCOPES = ['openid', 'email', 'offline_access', 'https://graph.microsoft.com/User.Read', 'https://graph.microsoft.com/Mail.Read'];

/** Asked for only by "Allow MARSA to send from this mailbox". */
export const MICROSOFT_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send';
export const MICROSOFT_SEND_SCOPES = [...MICROSOFT_READ_SCOPES, MICROSOFT_SEND_SCOPE];

/**
 * "Allow managing mail" (step 3c), for the signed-in person's OWN mailbox only: Mail.ReadWrite (mark read, flag, archive, drafts) and Mail.Send, on top of Mail.Read. Incremental consent: the
 * person's own sign-in page shows what is added. Mail.ReadWrite, Mail.Send and Mail.Read are delegated permissions a user can consent to unless the tenant requires admin consent
 * (docs/END-CHECKLIST.md 3.7). The common mailbox is never asked for them.
 */
export const MICROSOFT_MANAGE_SCOPE = 'https://graph.microsoft.com/Mail.ReadWrite';

const noControl = (s: string) => [...s].filter((c) => { const n = c.charCodeAt(0); return n >= 32 && n !== 127; }).join('');
/** The person's own changes to their Outlook mailbox (see Outlook.manage). */
export type GraphManageOp =
  | { kind: 'read'; id: string; read: boolean } | { kind: 'flag'; id: string; flagged: boolean } | { kind: 'archive'; id: string }
  | { kind: 'move'; id: string; destinationId: string }
  | { kind: 'folder_create'; parentId: string | null; name: string } | { kind: 'folder_rename'; id: string; name: string } | { kind: 'folder_delete'; id: string };
export const MICROSOFT_MANAGE_SCOPES = [...MICROSOFT_READ_SCOPES, MICROSOFT_MANAGE_SCOPE, MICROSOFT_SEND_SCOPE];
export type ConsentPurpose = 'read' | 'send' | 'manage';
export const microsoftScopesFor = (purpose: ConsentPurpose): string[] => (purpose === 'manage' ? MICROSOFT_MANAGE_SCOPES : purpose === 'send' ? MICROSOFT_SEND_SCOPES : MICROSOFT_READ_SCOPES);

export interface MicrosoftConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authUrl: string;
  tokenUrl: string;
  apiBase: string;
}

/**
 * null when MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET / MAIL_TOKEN_KEY are missing: the UI shows
 * "Not set up yet". MICROSOFT_TENANT: "common" (work, school and personal accounts; the default),
 * "organizations" (work or school only), "consumers" (personal only), or one directory's id.
 */
export function microsoftConfig(env: NodeJS.ProcessEnv = process.env): MicrosoftConfig | null {
  if (!env.MICROSOFT_CLIENT_ID || !env.MICROSOFT_CLIENT_SECRET || !mailKey(env)) return null;
  const login = `https://login.microsoftonline.com/${encodeURIComponent(env.MICROSOFT_TENANT || 'common')}/oauth2/v2.0`;
  return {
    clientId: env.MICROSOFT_CLIENT_ID,
    clientSecret: env.MICROSOFT_CLIENT_SECRET,
    redirectUri: env.MICROSOFT_REDIRECT_URI?.trim() || 'http://127.0.0.1:3110/api/proxy/mailboxes/microsoft/callback',
    authUrl: env.MICROSOFT_AUTH_URL ?? `${login}/authorize`,
    tokenUrl: env.MICROSOFT_TOKEN_URL ?? `${login}/token`,
    apiBase: env.MICROSOFT_API_BASE ?? 'https://graph.microsoft.com',
  };
}

/** What is missing, in plain words, for the "Not set up yet" state. */
export function microsoftMissing(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (!env.MICROSOFT_CLIENT_ID) out.push('MICROSOFT_CLIENT_ID');
  if (!env.MICROSOFT_CLIENT_SECRET) out.push('MICROSOFT_CLIENT_SECRET');
  if (!mailKey(env)) out.push('MAIL_TOKEN_KEY');
  return out;
}

export function microsoftAuthorizeUrl(cfg: MicrosoftConfig, state: string, loginHint?: string, purpose: ConsentPurpose = 'read'): string {
  const u = new URL(cfg.authUrl);
  u.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', response_mode: 'query',
    scope: microsoftScopesFor(purpose).join(' '), prompt: 'select_account', state, ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  return u.toString();
}

async function tokenCall(cfg: MicrosoftConfig, params: Record<string, string>, scope: string = MICROSOFT_READ_SCOPES.join(' ')): Promise<Tokens> {
  const r = await fetch(cfg.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, scope, ...params }).toString(),
  });
  const b = await r.json().catch(() => ({})) as Record<string, string | number>;
  if (!r.ok) {
    // invalid_grant: revoked, expired, password changed, or consent withdrawn. interaction_required: e.g. MFA or admin consent.
    if (b.error === 'invalid_grant' || b.error === 'interaction_required' || r.status === 400 || r.status === 401) throw new ReconnectNeeded(String(b.error ?? r.status));
    throw new Error(`token endpoint ${r.status}`);
  }
  return {
    // Microsoft rotates refresh tokens: keep the new one when it comes, else the one we had.
    access_token: String(b.access_token), refresh_token: b.refresh_token ? String(b.refresh_token) : params.refresh_token ?? null,
    expires_at: Date.now() + Number(b.expires_in ?? 3600) * 1000, scope: String(b.scope ?? ''),
  };
}

export const exchangeMicrosoftCode = (cfg: MicrosoftConfig, code: string, purpose: ConsentPurpose = 'read') =>
  tokenCall(cfg, { code, grant_type: 'authorization_code', redirect_uri: cfg.redirectUri }, microsoftScopesFor(purpose).join(' '));

/** A usable access token, refreshing (and reporting the new tokens) when it is about to expire. Keeps the scopes the person granted. */
export async function freshMicrosoftTokens(cfg: MicrosoftConfig, tokens: Tokens, onTokens: (t: Tokens) => Promise<void>): Promise<Tokens> {
  if (tokens.expires_at - 60_000 > Date.now()) return tokens;
  if (!tokens.refresh_token) throw new ReconnectNeeded('no refresh token');
  const next = await tokenCall(cfg, { refresh_token: tokens.refresh_token, grant_type: 'refresh_token' }, tokens.scope || MICROSOFT_READ_SCOPES.join(' '));
  await onTokens(next);
  return next;
}

export interface OutlookMessageRef { id: string; conversationId: string | null; receivedAt: Date; parentFolderId?: string | null }

/** Folders whose mail is never read, like Gmail's DRAFT / SPAM / TRASH. */
const SKIP_FOLDERS = ['junkemail', 'deleteditems', 'drafts'] as const;
const PAGE = 100;

/** A Graph answer that was not 2xx. `status` tells "that folder does not exist" (404) from "try again later". */
export class GraphHttpError extends Error {
  constructor(readonly status: number, path: string) { super(`Graph GET ${path} ${status}`); }
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
/** How long one Graph request may take (a message download gets more room). GRAPH_TIMEOUT_MS. */
const graphTimeoutMs = (bytes: boolean) => Math.max(1, num(process.env.GRAPH_TIMEOUT_MS, 15_000)) * (bytes ? 2 : 1);
/** How many times a GET that timed out, hit a network error, or got 429/502/503/504 is tried again. GRAPH_RETRIES; 0 turns retries off. */
const graphRetries = () => Math.max(0, Math.floor(num(process.env.GRAPH_RETRIES, 2)));
/** A call slower than this is logged (path only, ids masked), so a multi-second spike can be traced to one call. GRAPH_SLOW_MS. */
const graphSlowMs = () => num(process.env.GRAPH_SLOW_MS, 2_000);
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Retry-After in seconds (or a date), capped so a person is never left waiting on a long throttle; null when absent. */
function retryAfterMs(h: string | null): number | null {
  if (!h) return null;
  const s = Number(h);
  const ms = Number.isFinite(s) ? s * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(0, ms), 10_000) : null;
}
const maskPath = (p: string) => p.replace(/\/messages\/[^/]+/, '/messages/:id').replace(/\/attachments\/[^/]+/, '/attachments/:id');

/**
 * The ids of the folders whose mail is never read (junk, deleted, drafts) hardly ever change, but finding them costs three Graph calls, and a new
 * client is built for every request. So they are remembered per mailbox (OUTLOOK_FOLDER_CACHE_SECONDS, default one hour; 0 turns it off). The
 * promise is stored, so two requests arriving together share one lookup. Only a complete answer is kept: if a lookup failed for any reason other
 * than "no such folder", the answer is used once and forgotten, so a hiccup can never leave junk mail un-skipped for an hour.
 */
const folderCache = new Map<string, { until: number; ids: Promise<Set<string>> }>();
const folderCacheMs = () => Math.max(0, num(process.env.OUTLOOK_FOLDER_CACHE_SECONDS, 3600)) * 1000;
/** For tests and for a mailbox that is disconnected. */
export function clearOutlookCaches(cacheKey?: string): void {
  if (cacheKey) folderCache.delete(cacheKey); else folderCache.clear();
}

/** A Graph mail client for one mailbox. Refreshes its access token and reports new tokens through onTokens. */
export class Outlook {
  private skip: Set<string> | null = null;

  /** `cacheKey` (the mailbox's tenant and id) lets what is learned about the mailbox, the folder ids, outlive this client. */
  constructor(private readonly cfg: MicrosoftConfig, private tokens: Tokens, private readonly onTokens: (t: Tokens) => Promise<void>, private readonly cacheKey: string | null = null) {}

  private async access(): Promise<string> {
    this.tokens = await freshMicrosoftTokens(this.cfg, this.tokens, this.onTokens);
    return this.tokens.access_token;
  }

  /**
   * The single door to Graph: GET only, and only to the configured Graph host (a paging link that points
   * anywhere else is refused, so the access token never leaves for another host).
   * A request that times out, fails at the network, or is answered 429/502/503/504 is tried again (GET is safe to repeat), waiting for Retry-After when
   * Graph gives it. A request that is refused (401/403) stops at once and forgets what was cached for the mailbox.
   */
  private async get(pathOrUrl: string, as: 'json' | 'bytes' = 'json'): Promise<any> {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${this.cfg.apiBase}${pathOrUrl}`;
    if (new URL(url).origin !== new URL(this.cfg.apiBase).origin) throw new Error('Graph returned a link to another host');
    const pathname = new URL(url).pathname;
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      let wait: number | null = null;
      try {
        const r = await fetch(url, { method: 'GET', headers: { authorization: `Bearer ${await this.access()}` }, signal: AbortSignal.timeout(graphTimeoutMs(as === 'bytes')) });
        if (r.status === 401 || r.status === 403) {
          // 401: the access token was refused. 403 on the mailbox: the person or their administrator withdrew access to mail.
          if (this.cacheKey) folderCache.delete(this.cacheKey);
          throw new ReconnectNeeded(r.status === 401 ? 'access token refused' : 'mail access refused');
        }
        if (RETRY_STATUS.has(r.status) && attempt < graphRetries()) { wait = retryAfterMs(r.headers.get('retry-after')); await r.arrayBuffer().catch(() => undefined); }
        else if (!r.ok) throw new GraphHttpError(r.status, pathname);
        else {
          const out = as === 'bytes' ? new Uint8Array(await r.arrayBuffer()) : await r.json();
          const ms = Date.now() - started;
          if (ms >= graphSlowMs()) console.warn(`[graph] slow GET ${maskPath(pathname)}: ${ms}ms${attempt ? `, after ${attempt} retr${attempt === 1 ? 'y' : 'ies'}` : ''}`);
          return out;
        }
      } catch (e) {
        if (e instanceof ReconnectNeeded || e instanceof GraphHttpError) throw e;
        const name = (e as { name?: string })?.name;
        const transient = name === 'TimeoutError' || name === 'AbortError' || (e instanceof TypeError && e.message === 'fetch failed');   // fetch reports a network failure as this TypeError
        if (!transient) throw e;
        if (attempt >= graphRetries()) throw new Error(`Graph GET ${maskPath(pathname)} ${name === 'TimeoutError' || name === 'AbortError' ? `timed out after ${graphTimeoutMs(as === 'bytes')}ms` : 'could not be reached'}`);
      }
      await sleep(wait ?? 250 * 2 ** attempt + Math.floor(Math.random() * 100));
    }
  }

  /** For tests of the read-only rule: anything but GET is refused before the network. */
  async attempt(method: string, path: string): Promise<unknown> {
    if (method !== 'GET') throw new ForbiddenMailboxWrite(`${method} ${path} is not allowed: MARSA only reads Outlook mail`);
    return this.get(path);
  }

  /** A read (GET) for the live inbox port: same door as every other read (same host, retries, token refresh, 401/403 handling). */
  readJson(path: string): Promise<any> { return this.get(path); }
  readBytes(path: string): Promise<Uint8Array> { return this.get(path, 'bytes'); }

  /**
   * The only writes this client can make besides the send door: a person's explicit change in the inbox (decisions 31 and 59). Each is one call, and nothing else is let through:
   *   read / flag      PATCH /me/messages/{id} with ONLY isRead or flag
   *   archive / move   POST /me/messages/{id}/move to a folder (the well-known "archive", "deleteditems" for Delete, or a folder id): Delete MOVES to Deleted Items, never deletes for good
   *   folders          POST /me/mailFolders (or .../{parent}/childFolders) with ONLY displayName; PATCH /me/mailFolders/{id} with ONLY displayName; DELETE /me/mailFolders/{id} (Graph moves the
   *                    folder to Deleted Items). The manage door refuses the provider's own folders before it gets here.
   * Needs Mail.ReadWrite: without it Graph answers 403, which comes back as `ManageDenied` (the mailbox is connected read-only), not as a lost sign-in. Never retried (a move is not safe to repeat).
   * Returns Graph's JSON answer (the moved message, the new folder), or null when there is none.
   */
  async manage(grant: ManageGrant, op: GraphManageOp): Promise<any> {
    requireManageGrant(grant);
    const ID = /^[A-Za-z0-9_=+\-.]{1,400}$/;
    const NAME = (n: string) => typeof n === 'string' && n.trim().length >= 1 && n.length <= 255 && noControl(n) === n;
    const idOf = (x: string) => { if (!ID.test(x)) throw new ForbiddenMailboxWrite('Graph change refused: not an id'); return encodeURIComponent(x); };
    let method: 'PATCH' | 'POST' | 'DELETE', path: string, body: Record<string, unknown> | undefined;
    switch (op.kind) {
      case 'read': [method, path, body] = ['PATCH', `/v1.0/me/messages/${idOf(op.id)}`, { isRead: op.read }]; break;
      case 'flag': [method, path, body] = ['PATCH', `/v1.0/me/messages/${idOf(op.id)}`, { flag: { flagStatus: op.flagged ? 'flagged' : 'notFlagged' } }]; break;
      case 'archive': [method, path, body] = ['POST', `/v1.0/me/messages/${idOf(op.id)}/move`, { destinationId: 'archive' }]; break;
      case 'move': [method, path, body] = ['POST', `/v1.0/me/messages/${idOf(op.id)}/move`, { destinationId: op.destinationId === 'deleteditems' || op.destinationId === 'archive' || op.destinationId === 'inbox' ? op.destinationId : decodeURIComponent(idOf(op.destinationId)) }]; break;
      case 'folder_create':
        if (!NAME(op.name)) throw new ForbiddenMailboxWrite('Graph folder name refused');
        [method, path, body] = ['POST', op.parentId ? `/v1.0/me/mailFolders/${idOf(op.parentId)}/childFolders` : '/v1.0/me/mailFolders', { displayName: op.name }]; break;
      case 'folder_rename':
        if (!NAME(op.name)) throw new ForbiddenMailboxWrite('Graph folder name refused');
        [method, path, body] = ['PATCH', `/v1.0/me/mailFolders/${idOf(op.id)}`, { displayName: op.name }]; break;
      case 'folder_delete': [method, path, body] = ['DELETE', `/v1.0/me/mailFolders/${idOf(op.id)}`, undefined]; break;
      default: throw new ForbiddenMailboxWrite('Graph change refused: not one of the inbox changes');
    }
    const keys = Object.keys(body ?? {});
    if (method === 'PATCH' && path.startsWith('/v1.0/me/messages/') && !(keys.length === 1 && (keys[0] === 'isRead' || keys[0] === 'flag'))) throw new ForbiddenMailboxWrite('Graph PATCH may only set isRead or flag');
    if (path.startsWith('/v1.0/me/mailFolders') && method !== 'DELETE' && !(keys.length === 1 && keys[0] === 'displayName')) throw new ForbiddenMailboxWrite('Graph may only name a folder');
    const r = await fetch(`${this.cfg.apiBase}${path}`, {
      method, headers: { authorization: `Bearer ${await this.access()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(graphTimeoutMs(false)),
    });
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    if (r.status === 403) throw new ManageDenied('Graph refused the change: the mailbox was connected read-only');
    if (!r.ok) { await r.arrayBuffer().catch(() => undefined); throw new GraphHttpError(r.status, new URL(`${this.cfg.apiBase}${path}`).pathname); }
    const text = await r.text().catch(() => '');
    try { return text ? JSON.parse(text) : null; } catch { return null; }
  }


  /**
   * THE compose door of Graph (step 3c): the only calls MARSA makes to build and send a person's own mail from MARSA's inbox, each behind a ComposeGrant that only '@spot/mail/compose' makes.
   * Allowed, and nothing else (anything outside is refused before a request is made): create a draft or a reply, reply-all or forward draft (POST /me/messages, .../createReply, .../createReplyAll,
   * .../createForward), change or delete one draft (PATCH, DELETE /me/messages/{id}), add or remove a file on it (.../attachments, .../attachments/createUploadSession), and send it (.../send).
   * Needs Mail.ReadWrite (and Mail.Send to send): a 403 comes back as `ManageDenied`. Never retried (none of these is safe to repeat). Returns the JSON answer, or null when there is none (202/204).
   */
  async compose(grant: ComposeGrant, req: { method: 'POST' | 'PATCH' | 'DELETE'; path: string; json?: unknown; mimeBase64?: string }): Promise<any> {
    requireComposeGrant(grant);
    const ID = '[^/?#]+';
    const ok = new RegExp(`^/v1\\.0/me/messages(?:/${ID}(?:/(?:createReply|createReplyAll|createForward|send|attachments|attachments/createUploadSession|attachments/${ID}))?)?$`);
    const bare = req.path.split('?')[0]!;
    const allowed = ok.test(bare) && (
      req.method === 'DELETE' ? new RegExp(`^/v1\\.0/me/messages/${ID}(?:/attachments/(?!createUploadSession)${ID})?$`).test(bare)
      : req.method === 'PATCH' ? new RegExp(`^/v1\\.0/me/messages/${ID}$`).test(bare)
      : !new RegExp(`^/v1\\.0/me/messages/${ID}$`).test(bare));
    if (!allowed) throw new ForbiddenMailboxWrite(`${req.method} ${bare} is not allowed: MARSA composes only the person's own drafts`);
    if (req.method === 'PATCH') {
      // a draft's subject, body and recipients; or the one put-back of "unread" after createReply (the read-state rule). Never a flag, a folder or anything else of a mail.
      const keys = Object.keys((req.json ?? {}) as object);
      const restore = keys.length === 1 && keys[0] === 'isRead' && (req.json as { isRead?: unknown }).isRead === false;
      if (!restore && !(keys.length > 0 && keys.every((k) => ['subject', 'body', 'toRecipients', 'ccRecipients', 'bccRecipients'].includes(k)))) throw new ForbiddenMailboxWrite('Graph PATCH may only change a draft\'s subject, body and recipients');
    }
    const url = `${this.cfg.apiBase}${req.path}`;
    const r = await fetch(url, {
      method: req.method, headers: { authorization: `Bearer ${await this.access()}`, 'content-type': req.mimeBase64 !== undefined ? 'text/plain' : 'application/json' },
      body: req.mimeBase64 !== undefined ? req.mimeBase64 : req.json === undefined ? undefined : JSON.stringify(req.json), signal: AbortSignal.timeout(graphTimeoutMs(true)),
    });
    const where = new URL(url).pathname;
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    if (r.status === 403) throw new ManageDenied('Graph refused the change: the mailbox was not allowed to manage or send');
    if (!r.ok) { await r.arrayBuffer().catch(() => undefined); throw new GraphHttpError(r.status, where); }
    const text = await r.text().catch(() => '');
    return text ? JSON.parse(text) : null;
  }

  /** One chunk of a large file to the upload URL Graph handed out (pre-authenticated; only an https URL on a Microsoft host, or on the configured Graph host, is used). */
  async composeUploadChunk(grant: ComposeGrant, uploadUrl: string, chunk: Uint8Array, range: { from: number; to: number; total: number }): Promise<void> {
    requireComposeGrant(grant);
    const u = new URL(uploadUrl);
    const sameHost = u.origin === new URL(this.cfg.apiBase).origin;
    if (!sameHost && !(u.protocol === 'https:' && /(^|\.)(office\.com|office365\.com|outlook\.com|microsoft\.com|microsoftonline\.com)$/i.test(u.hostname))) throw new ForbiddenMailboxWrite('the upload URL is not a Microsoft host');
    const r = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-range': `bytes ${range.from}-${range.to}/${range.total}`, 'content-type': 'application/octet-stream' }, body: Buffer.from(chunk), signal: AbortSignal.timeout(graphTimeoutMs(true)) });
    if (!r.ok) { await r.arrayBuffer().catch(() => undefined); throw new GraphHttpError(r.status, '/upload'); }
    await r.arrayBuffer().catch(() => undefined);
  }

  /** The mailbox address: the primary SMTP address, else the sign-in name (personal accounts can lack mail). */
  async address(): Promise<string> {
    const me = await this.get('/v1.0/me?$select=mail,userPrincipalName');
    return String(me.mail || me.userPrincipalName || '');
  }

  /** The id of the Sent Items folder (one GET, remembered for this client), or null when the mailbox has none. Used only to mark mail read from Sent, which may only be linked to an RFQ. */
  private sentId: Promise<string | null> | null = null;
  sentFolderId(): Promise<string | null> {
    return (this.sentId ??= this.get('/v1.0/me/mailFolders/sentitems?$select=id').then((r) => (r?.id ? String(r.id) : null), (e) => { if (e instanceof ReconnectNeeded) throw e; return null; }));
  }

  private junkId: Promise<string | null> | null = null;
  /** The id of the Junk folder (one GET, remembered for this client), or null. */
  junkFolderId(): Promise<string | null> {
    return (this.junkId ??= this.get('/v1.0/me/mailFolders/junkemail?$select=id').then((r) => (r?.id ? String(r.id) : null), (e) => { if (e instanceof ReconnectNeeded) throw e; return null; }));
  }

  /** The folder ids to leave out. Remembered per mailbox for a while (see folderCache); a client without a cache key keeps them only for itself. */
  private async skipFolders(): Promise<Set<string>> {
    if (this.skip) return this.skip;
    const ttl = this.cacheKey ? folderCacheMs() : 0;
    const hit = this.cacheKey && ttl ? folderCache.get(this.cacheKey) : undefined;
    if (hit && hit.until > Date.now()) {
      const ids = await hit.ids.catch(() => this.lookupSkipFolders().then((r) => r.ids));
      this.skip = ids;
      return ids;
    }
    const lookup = this.lookupSkipFolders();
    if (this.cacheKey && ttl) {
      const key = this.cacheKey;
      const ids = lookup.then((r) => r.ids);
      ids.catch(() => undefined);   // whoever awaits `lookup` sees a failure; this copy must not surface as an unhandled rejection
      const entry = { until: Date.now() + ttl, ids };
      folderCache.set(key, entry);
      // Forget it again if the answer was incomplete or the lookup failed: only a complete answer is kept.
      void lookup.then((r) => { if (!r.complete && folderCache.get(key) === entry) folderCache.delete(key); }, () => { if (folderCache.get(key) === entry) folderCache.delete(key); });
    }
    const ids = (await lookup).ids;
    this.skip = ids;
    return ids;
  }

  /** The three lookups together. `complete` is false when one failed for a reason other than "no such folder" (that folder is then not skipped this once). */
  private async lookupSkipFolders(): Promise<{ ids: Set<string>; complete: boolean }> {
    let complete = true;
    const found = await Promise.all(SKIP_FOLDERS.map((name) => this.get(`/v1.0/me/mailFolders/${name}?$select=id`).catch((e) => {
      if (e instanceof ReconnectNeeded) throw e;
      // A mailbox without one of these folders (rare) just has nothing to skip there. Any other failure also skips nothing, but is not remembered.
      if (!(e instanceof GraphHttpError && e.status === 404)) complete = false;
      return null;
    })));
    return { ids: new Set(found.flatMap((f) => (f?.id ? [String(f.id)] : []))), complete };
  }

  /** Messages received at or after `since`, oldest first, across every folder except junk, deleted and drafts. */
  async listSince(since: Date, max = 500, trusted?: Set<string>): Promise<OutlookMessageRef[]> {
    const skip = await this.skipFolders();
    // a trusted sender's mail is read even when Outlook put it in Junk (owner, 13 Dec 2026); Deleted Items and Drafts stay out
    const junk = trusted && trusted.size ? await this.junkFolderId() : null;
    const q = new URLSearchParams({
      $filter: `receivedDateTime ge ${since.toISOString()}`, $orderby: 'receivedDateTime asc',
      $select: 'id,conversationId,receivedDateTime,parentFolderId,isDraft,from', $top: String(PAGE),
    });
    const out: OutlookMessageRef[] = [];
    let next: string | undefined = `/v1.0/me/messages?${q}`;
    while (next && out.length < max) {
      const page: { value?: Array<Record<string, unknown>>; '@odata.nextLink'?: string } = await this.get(next);
      for (const m of page.value ?? []) {
        const inTrustedJunk = !!junk && String(m.parentFolderId) === junk && trusted!.has(String((m.from as any)?.emailAddress?.address ?? '').toLowerCase());
        if (m.isDraft || (skip.has(String(m.parentFolderId)) && !inTrustedJunk)) continue;
        out.push({ id: String(m.id), conversationId: m.conversationId ? String(m.conversationId) : null, receivedAt: new Date(String(m.receivedDateTime)), parentFolderId: m.parentFolderId ? String(m.parentFolderId) : null });
      }
      next = page['@odata.nextLink'];
    }
    return out.slice(0, max);
  }

  /** One page of the newest messages (every folder except junk, deleted and drafts), newest first, with what a list needs. Read-only; skip/top for paging. */
  async listRecent(top: number, skip: number, search?: string): Promise<Array<{ id: string; subject: string; from: string | null; fromName: string | null; receivedAt: Date; preview: string; hasAttachments: boolean; isRead: boolean }>> {
    const skipFolders = await this.skipFolders();
    const q = new URLSearchParams({ $select: 'id,subject,from,receivedDateTime,bodyPreview,hasAttachments,isRead,parentFolderId,isDraft', $top: String(Math.min(top + 20, 100)) });
    // Graph cannot combine $search with $orderby/$skip; a search returns its own relevance order, so it is sorted here.
    if (search) q.set('$search', `"${search.replace(/["\\]/g, ' ').slice(0, 100)}"`); else { q.set('$orderby', 'receivedDateTime desc'); if (skip) q.set('$skip', String(skip)); }
    const page: { value?: Array<Record<string, any>> } = await this.get(`/v1.0/me/messages?${q}`);
    return (page.value ?? []).filter((m) => !m.isDraft && !skipFolders.has(String(m.parentFolderId))).slice(0, top).map((m) => ({
      id: String(m.id), subject: String(m.subject ?? ''), from: m.from?.emailAddress?.address ? String(m.from.emailAddress.address) : null,
      fromName: m.from?.emailAddress?.name ? String(m.from.emailAddress.name) : null, receivedAt: new Date(String(m.receivedDateTime)),
      preview: String(m.bodyPreview ?? ''), hasAttachments: !!m.hasAttachments, isRead: !!m.isRead,
    })).sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  }

  /** The message as sent (RFC 822 / MIME), plus its conversation and arrival time. */
  /** One message by its Message-ID header, wherever it now is (any folder, any age; Outlook's own ids change when a mail is moved, this does not). */
  async findByInternetId(messageId: string): Promise<OutlookMessageRef | null> {
    const q = new URLSearchParams({ $filter: `internetMessageId eq '${messageId.trim().replace(/'/g, "''")}'`, $select: 'id,conversationId,receivedDateTime,isDraft', $top: '1' });
    const page: { value?: Array<Record<string, unknown>> } = await this.get(`/v1.0/me/messages?${q}`);
    const m = page.value?.[0];
    return m ? { id: String(m.id), conversationId: m.conversationId ? String(m.conversationId) : null, receivedAt: new Date(String(m.receivedDateTime)) } : null;
  }

  /** Just the message's MIME: one call, for the Inbox, which needs neither the conversation nor the arrival time that `message` also asks for. */
  async raw(id: string): Promise<Uint8Array> {
    return this.get(`/v1.0/me/messages/${encodeURIComponent(id)}/$value`, 'bytes');
  }

  async message(id: string): Promise<{ raw: Uint8Array; conversationId: string | null; receivedAt: Date }> {
    const path = `/v1.0/me/messages/${encodeURIComponent(id)}`;
    const meta = await this.get(`${path}?$select=conversationId,receivedDateTime`);
    const raw: Uint8Array = await this.get(`${path}/$value`, 'bytes');
    return { raw, conversationId: meta.conversationId ?? null, receivedAt: new Date(String(meta.receivedDateTime)) };
  }

  /**
   * `message`, plus the internet headers Graph holds for the mail (internetMessageHeaders, in message order, the top one stamped last by Microsoft) and the
   * transport headers property PidTagTransportMessageHeaders (0x007D), asked for in the SAME call as the metadata. If Graph refuses that form of the
   * request the plain metadata is read instead and `headers` is empty (the MIME itself still carries its headers).
   */
  async messageWithHeaders(id: string): Promise<{ raw: Uint8Array; conversationId: string | null; receivedAt: Date; headers: Array<{ name: string; value: string }>; transportHeaders: string | null }> {
    const path = `/v1.0/me/messages/${encodeURIComponent(id)}`;
    const q = new URLSearchParams({ $select: 'conversationId,receivedDateTime,internetMessageHeaders', $expand: "singleValueExtendedProperties($filter=id eq 'String 0x007D')" });
    let meta: any;
    try { meta = await this.get(`${path}?${q}`); } catch (e) {
      if (!(e instanceof GraphHttpError) || e.status === 404) throw e;
      meta = await this.get(`${path}?$select=conversationId,receivedDateTime`);
    }
    const raw: Uint8Array = await this.get(`${path}/$value`, 'bytes');
    const headers = (Array.isArray(meta.internetMessageHeaders) ? meta.internetMessageHeaders : [])
      .filter((h: any) => h && typeof h.name === 'string' && typeof h.value === 'string').map((h: any) => ({ name: h.name as string, value: h.value as string }));
    const prop = (Array.isArray(meta.singleValueExtendedProperties) ? meta.singleValueExtendedProperties : []).find((p: any) => /0x007d$/i.test(String(p?.id)));
    return { raw, conversationId: meta.conversationId ?? null, receivedAt: new Date(String(meta.receivedDateTime)), headers, transportHeaders: typeof prop?.value === 'string' ? prop.value : null };
  }
}
