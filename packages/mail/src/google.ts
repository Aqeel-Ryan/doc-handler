import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { allKeys, requireGrant, type ApprovalGrant } from '@marsa/kernel';
import { decryptJson, encryptJson, mailKey } from './secret.ts';

/**
 * Gmail over plain HTTPS (no SDK). Sign-in happens on Google's own page (OAuth); MARSA never sees the
 * Google password. Endpoints are configurable so tests run against a local fake server.
 *
 * WRITE WHITELIST: the only request to the Gmail API that is not a GET is POST .../messages/send, and only
 * the send code calls it (a human pressed Send). Anything else (modify, trash, delete, labels, drafts,
 * filters, settings) is refused here before a request is made. OAuth token calls are not mailbox writes.
 */

export const READ_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly'];
export const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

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
    redirectUri: env.GOOGLE_REDIRECT_URI ?? 'http://localhost:3000/mail/google/callback',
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

export function encryptTokens(t: Tokens, env: NodeJS.ProcessEnv = process.env): string {
  return encryptJson(t, env);
}

export function decryptTokens(s: string, env: NodeJS.ProcessEnv = process.env): Tokens {
  return decryptJson<Tokens>(s, env);
}

// ── OAuth state: binds the Google round trip to the session that started it ──

export function signState(sessionId: string, purpose: 'read' | 'send', env: NodeJS.ProcessEnv = process.env): string {
  const nonce = randomBytes(16).toString('base64url');
  const mac = createHmac('sha256', tokenKey(env)!).update(`${sessionId}.${purpose}.${nonce}`).digest('base64url');
  return `${purpose}.${nonce}.${mac}`;
}

export function checkState(state: string, sessionId: string, env: NodeJS.ProcessEnv = process.env): 'read' | 'send' | null {
  const [purpose, nonce, mac] = state.split('.');
  if ((purpose !== 'read' && purpose !== 'send') || !nonce || !mac) return null;
  // Any loaded key: a state signed just before a rotation still checks out.
  const a = Buffer.from(mac);
  for (const key of allKeys('MAIL', env)) {
    const b = Buffer.from(createHmac('sha256', key).update(`${sessionId}.${purpose}.${nonce}`).digest('base64url'));
    if (a.length === b.length && timingSafeEqual(a, b)) return purpose;
  }
  return null;
}

// ── errors ──

/** The grant was revoked or expired (in Testing mode Google expires grants after about 7 days). */
export class ReconnectNeeded extends Error {}
export class ForbiddenMailboxWrite extends Error {}
export class HistoryExpired extends Error {}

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

export interface GmailMessageRef { id: string; threadId: string; labelIds?: string[] }

/** A Gmail client for one mailbox. Refreshes its access token and reports new tokens through onTokens. */
export class Gmail {
  constructor(private readonly cfg: GoogleConfig, private tokens: Tokens, private readonly onTokens: (t: Tokens) => Promise<void>) {}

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
    const r = await fetch(`${this.cfg.apiBase}${path}`, {
      method, headers: { authorization: `Bearer ${await this.access()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    if (r.status === 404 && path.includes('/history')) throw new HistoryExpired('history cursor too old');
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

  async raw(id: string): Promise<{ raw: Uint8Array; threadId: string; internalDate: Date; historyId: string }> {
    const r = await this.request('GET', `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=raw`);
    return { raw: new Uint8Array(Buffer.from(String(r.raw), 'base64url')), threadId: r.threadId, internalDate: new Date(Number(r.internalDate)), historyId: r.historyId };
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

  /** For tests of the whitelist: any other method is refused before the network. */
  async attempt(method: 'GET' | 'POST', path: string): Promise<unknown> {
    return this.request(method, path);
  }
}
