import { ForbiddenMailboxWrite, ReconnectNeeded, type Tokens } from './google.ts';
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
    redirectUri: env.MICROSOFT_REDIRECT_URI ?? 'http://localhost:3000/mail/microsoft/callback',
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

export function microsoftAuthorizeUrl(cfg: MicrosoftConfig, state: string, loginHint?: string, purpose: 'read' | 'send' = 'read'): string {
  const u = new URL(cfg.authUrl);
  u.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', response_mode: 'query',
    scope: (purpose === 'send' ? MICROSOFT_SEND_SCOPES : MICROSOFT_READ_SCOPES).join(' '), prompt: 'select_account', state, ...(loginHint ? { login_hint: loginHint } : {}),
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

export const exchangeMicrosoftCode = (cfg: MicrosoftConfig, code: string, purpose: 'read' | 'send' = 'read') =>
  tokenCall(cfg, { code, grant_type: 'authorization_code', redirect_uri: cfg.redirectUri }, (purpose === 'send' ? MICROSOFT_SEND_SCOPES : MICROSOFT_READ_SCOPES).join(' '));

/** A usable access token, refreshing (and reporting the new tokens) when it is about to expire. Keeps the scopes the person granted. */
export async function freshMicrosoftTokens(cfg: MicrosoftConfig, tokens: Tokens, onTokens: (t: Tokens) => Promise<void>): Promise<Tokens> {
  if (tokens.expires_at - 60_000 > Date.now()) return tokens;
  if (!tokens.refresh_token) throw new ReconnectNeeded('no refresh token');
  const next = await tokenCall(cfg, { refresh_token: tokens.refresh_token, grant_type: 'refresh_token' }, tokens.scope || MICROSOFT_READ_SCOPES.join(' '));
  await onTokens(next);
  return next;
}

export interface OutlookMessageRef { id: string; conversationId: string | null; receivedAt: Date }

/** Folders whose mail is never read, like Gmail's DRAFT / SPAM / TRASH. */
const SKIP_FOLDERS = ['junkemail', 'deleteditems', 'drafts'] as const;
const PAGE = 100;

/** A Graph mail client for one mailbox. Refreshes its access token and reports new tokens through onTokens. */
export class Outlook {
  private skip: Set<string> | null = null;

  constructor(private readonly cfg: MicrosoftConfig, private tokens: Tokens, private readonly onTokens: (t: Tokens) => Promise<void>) {}

  private async access(): Promise<string> {
    this.tokens = await freshMicrosoftTokens(this.cfg, this.tokens, this.onTokens);
    return this.tokens.access_token;
  }

  /**
   * The single door to Graph: GET only, and only to the configured Graph host (a paging link that points
   * anywhere else is refused, so the access token never leaves for another host).
   */
  private async get(pathOrUrl: string, as: 'json' | 'bytes' = 'json'): Promise<any> {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${this.cfg.apiBase}${pathOrUrl}`;
    if (new URL(url).origin !== new URL(this.cfg.apiBase).origin) throw new Error('Graph returned a link to another host');
    const r = await fetch(url, { method: 'GET', headers: { authorization: `Bearer ${await this.access()}` } });
    if (r.status === 401) throw new ReconnectNeeded('access token refused');
    // 403 on the mailbox: the person or their administrator withdrew access to mail.
    if (r.status === 403) throw new ReconnectNeeded('mail access refused');
    if (!r.ok) throw new Error(`Graph GET ${new URL(url).pathname} ${r.status}`);
    return as === 'bytes' ? new Uint8Array(await r.arrayBuffer()) : r.json();
  }

  /** For tests of the read-only rule: anything but GET is refused before the network. */
  async attempt(method: string, path: string): Promise<unknown> {
    if (method !== 'GET') throw new ForbiddenMailboxWrite(`${method} ${path} is not allowed: MARSA only reads Outlook mail`);
    return this.get(path);
  }

  /** The mailbox address: the primary SMTP address, else the sign-in name (personal accounts can lack mail). */
  async address(): Promise<string> {
    const me = await this.get('/v1.0/me?$select=mail,userPrincipalName');
    return String(me.mail || me.userPrincipalName || '');
  }

  private async skipFolders(): Promise<Set<string>> {
    if (this.skip) return this.skip;
    const ids = new Set<string>();
    for (const name of SKIP_FOLDERS) {
      // A mailbox without one of these folders (rare) just has nothing to skip there.
      const f = await this.get(`/v1.0/me/mailFolders/${name}?$select=id`).catch((e) => { if (e instanceof ReconnectNeeded) throw e; return null; });
      if (f?.id) ids.add(String(f.id));
    }
    return (this.skip = ids);
  }

  /** Messages received at or after `since`, oldest first, across every folder except junk, deleted and drafts. */
  async listSince(since: Date, max = 500): Promise<OutlookMessageRef[]> {
    const skip = await this.skipFolders();
    const q = new URLSearchParams({
      $filter: `receivedDateTime ge ${since.toISOString()}`, $orderby: 'receivedDateTime asc',
      $select: 'id,conversationId,receivedDateTime,parentFolderId,isDraft', $top: String(PAGE),
    });
    const out: OutlookMessageRef[] = [];
    let next: string | undefined = `/v1.0/me/messages?${q}`;
    while (next && out.length < max) {
      const page: { value?: Array<Record<string, unknown>>; '@odata.nextLink'?: string } = await this.get(next);
      for (const m of page.value ?? []) {
        if (m.isDraft || skip.has(String(m.parentFolderId))) continue;
        out.push({ id: String(m.id), conversationId: m.conversationId ? String(m.conversationId) : null, receivedAt: new Date(String(m.receivedDateTime)) });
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

  async message(id: string): Promise<{ raw: Uint8Array; conversationId: string | null; receivedAt: Date }> {
    const path = `/v1.0/me/messages/${encodeURIComponent(id)}`;
    const meta = await this.get(`${path}?$select=conversationId,receivedDateTime`);
    const raw: Uint8Array = await this.get(`${path}/$value`, 'bytes');
    return { raw, conversationId: meta.conversationId ?? null, receivedAt: new Date(String(meta.receivedDateTime)) };
  }
}
