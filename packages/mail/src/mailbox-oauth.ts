import { randomUUID } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import {
  authorizeUrl, checkState, consumeState, encryptTokens, exchangeCode, Gmail, googleCanSend, googleConfig, MANAGE_SCOPE, READ_SCOPES, ReconnectNeeded, SEND_SCOPE, signState, type GoogleConfig, type Tokens,
} from './google.ts';
import {
  actorOf, assertMayConnect, findExisting, loadOwnForManage, mapDbError, MailboxError, verifyOwnEmail, type MailActor,
} from './mailboxes.ts';
import { exchangeMicrosoftCode, MICROSOFT_MANAGE_SCOPE, MICROSOFT_SEND_SCOPE, microsoftAuthorizeUrl, microsoftConfig, Outlook, type MicrosoftConfig } from './microsoft.ts';
import { normaliseAddress } from './parse.ts';

/**
 * Connecting Google and Microsoft 365 mailboxes through the provider's own sign-in page (OAuth). MARSA never sees the password.
 *
 *   startOAuth  -> { url, state }: send the person's browser to url. The state is signed (HMAC with a key derived from the mail key), tied to the session, the
 *                  person, the provider and the kind of mailbox, valid 10 minutes, and can be used once.
 *   finishOAuth -> the provider's callback: checks the state, spends it (oauth_state_use), swaps the code for tokens, reads the mailbox address, saves the tokens sealed.
 *
 * Connecting asks for READING only. Sending is a separate consent: startOAuth with purpose 'send' (never for a common mailbox). "Allow managing mail" (step 3c) is purpose 'manage':
 * Microsoft Mail.ReadWrite + Mail.Send, Google gmail.modify (which includes sending); personal mailboxes only, started by the mailbox's own person, recorded from the granted scopes.
 */

export type OAuthProvider = 'google' | 'microsoft';
export type OAuthPurpose = 'read' | 'send' | 'manage';

/** The provider settings, from the environment unless the caller hands them in (tests point them at a local fake). */
export interface OAuthConfigs { google: GoogleConfig | null; microsoft: MicrosoftConfig | null }
export const oauthConfigsFromEnv = (env: NodeJS.ProcessEnv = process.env): OAuthConfigs => ({ google: googleConfig(env), microsoft: microsoftConfig(env) });

export interface OAuthOptions { env?: NodeJS.ProcessEnv; configs?: OAuthConfigs; now?: number }

const cfgOf = (provider: OAuthProvider, o: OAuthOptions): GoogleConfig | MicrosoftConfig => {
  const c = (o.configs ?? oauthConfigsFromEnv(o.env))[provider];
  if (!c) throw new MailboxError('not_set_up', `${provider === 'google' ? 'Google' : 'Microsoft'} is not set up yet.`);
  return c;
};

/** What the signed state is tied to: the session, the person, the provider and the kind (so a state for one cannot finish another). */
const context = (sessionId: string, userId: string, provider: OAuthProvider, kind: string) => `${sessionId}|${userId}|${provider}|${kind}`;
const KINDS = ['personal', 'common'] as const;

export function startOAuth(
  provider: OAuthProvider,
  a: { viewer: MailActor; sessionId: string; kind: 'personal' | 'common'; purpose?: OAuthPurpose; loginHint?: string },
  o: OAuthOptions = {},
): { url: string; state: string } {
  const purpose = a.purpose ?? 'read';
  assertMayConnect(a.viewer, a.kind);
  if (purpose === 'send' && a.kind === 'common') throw new MailboxError('common_never_sends', 'The common mailbox never sends.');
  if (purpose === 'manage' && a.kind === 'common') throw new MailboxError('common_never_manages', 'The common mailbox is read-only for everyone.');
  const cfg = cfgOf(provider, o);
  const state = signState(context(a.sessionId, a.viewer.userId, provider, a.kind), purpose, o.env, o.now);
  if (provider === 'google') {
    // Sending asks for the one extra scope; Google adds it to what was granted before.
    return { url: authorizeUrl(cfg as GoogleConfig, state, purpose === 'manage' ? [MANAGE_SCOPE] : purpose === 'send' ? [SEND_SCOPE] : READ_SCOPES, a.loginHint), state };
  }
  return { url: microsoftAuthorizeUrl(cfg as MicrosoftConfig, state, a.loginHint, purpose), state };
}

/**
 * "Allow managing mail" for a mailbox that is already connected through Google or Microsoft: starts the incremental consent for THAT mailbox's own person. Anyone else's mailbox is 'not_found', the
 * common mailbox 'common_never_manages', an IMAP mailbox 'invalid_input' (it has its own confirm step). The callback is the one every connection uses: it records the tier from the scopes granted.
 */
export async function startManage(tx: Tx, a: { viewer: MailActor; sessionId: string; mailboxId: string }, o: OAuthOptions = {}): Promise<{ url: string; state: string; provider: OAuthProvider }> {
  const mb = await loadOwnForManage(tx, a.viewer, a.mailboxId);
  if (mb.provider === 'imap') throw new MailboxError('invalid_input', 'This mailbox is connected with a password: use the confirm step.');
  const provider = mb.provider as OAuthProvider;
  const r = startOAuth(provider, { viewer: a.viewer, sessionId: a.sessionId, kind: 'personal', purpose: 'manage', loginHint: mb.address }, o);
  return { ...r, provider };
}

export interface OAuthResult { id: string; address: string; kind: 'personal' | 'common'; provider: OAuthProvider; sendAllowed: boolean; tier: 'read' | 'manage' }

/**
 * The provider's callback. Takes the pool, not a transaction: the state is spent on its own connection BEFORE the code is used, so it stays spent even when the rest fails
 * and rolls back (a replayed callback is refused), and no transaction is held open while the provider is called. The mailbox is then saved in one tenant transaction.
 * Throws MailboxError: bad_state (expired, forged, for another session or person, or used before), oauth_failed (the provider refused the code), plus the connect rules.
 */
export async function finishOAuth(
  db: Db, tenantId: string, provider: OAuthProvider, a: { viewer: MailActor; sessionId: string; state: string; code: string }, o: OAuthOptions = {},
): Promise<OAuthResult> {
  const cfg = cfgOf(provider, o);
  let kind: 'personal' | 'common' | null = null;
  let purpose: OAuthPurpose | null = null;
  for (const k of KINDS) {
    const p = checkState(a.state, context(a.sessionId, a.viewer.userId, provider, k), o.env, o.now);
    if (p) { kind = k; purpose = p; break; }
  }
  const expired = new MailboxError('bad_state', 'That sign-in link expired. Start again from your Account page.');
  if (!kind || !purpose) throw expired;
  assertMayConnect(a.viewer, kind);
  if (!(await consumeState(db, a.state))) throw expired;

  let tokens: Tokens, address: string | null;
  try {
    if (provider === 'google') {
      tokens = await exchangeCode(cfg as GoogleConfig, a.code);
      address = normaliseAddress((await new Gmail(cfg as GoogleConfig, tokens, async () => {}).profile()).emailAddress);
    } else {
      tokens = await exchangeMicrosoftCode(cfg as MicrosoftConfig, a.code, purpose);
      address = normaliseAddress(await new Outlook(cfg as MicrosoftConfig, tokens, async () => {}).address());
    }
  } catch (e) {
    throw new MailboxError('oauth_failed', e instanceof ReconnectNeeded ? 'The sign-in was refused. Start again.' : 'The sign-in could not be completed. Start again.');
  }
  if (!address) throw new MailboxError('oauth_failed', `${provider === 'google' ? 'Google' : 'Microsoft'} did not return a mailbox address.`);

  const scopes = tokens.scope.split(/\s+/).filter(Boolean);
  const k = kind, pu = purpose;
  return withTenant(db, tenantId, (tx) => save(tx, provider, a.viewer, k, pu, address!, tokens, scopes, o));
}

async function save(tx: Tx, provider: OAuthProvider, viewer: MailActor, kind: 'personal' | 'common', purpose: OAuthPurpose, address: string, tokens: Tokens, scopes: string[], o: OAuthOptions): Promise<OAuthResult> {
  const existing = await findExisting(tx, viewer, kind, address);
  if (existing && existing.provider !== provider) throw new MailboxError('already_connected', 'This address is connected another way. Disconnect it first.');
  // Sending is on only for a personal mailbox, and only when the token carries the send scope and the person chose it (now, or when they did before).
  // Google: gmail.modify includes sending, so a manage grant carries it too. Microsoft: Mail.Send is asked for together with Mail.ReadWrite.
  const canSend = provider === 'google' ? googleCanSend(scopes) : scopes.includes(MICROSOFT_SEND_SCOPE);
  const sendAllowed = kind === 'personal' && canSend && (purpose === 'send' || purpose === 'manage' || !!existing?.send_allowed);
  // The tier of permission granted (docs/plans/INBOX.md section 7): 'manage' only when the token carries the write scope AND the mailbox is a personal one (the common mailbox stays on 'read').
  const manageScope = provider === 'google' ? MANAGE_SCOPE : MICROSOFT_MANAGE_SCOPE;
  const tier = kind === 'personal' && scopes.includes(manageScope) ? 'manage' : 'read';
  const id = existing?.id ?? randomUUID();   // the row address is known before the tokens are sealed: they are bound to it
  const sealed = encryptTokens(tokens, id, o.env);
  try {
    if (existing) {
      await tx.query(`UPDATE mailbox SET status = 'connected', status_reason = NULL, token_ciphertext = $2, scopes = $3, send_allowed = $4, mail_tier = $5, failures = 0, backoff_until = NULL, last_error = NULL, updated_at = now() WHERE id = $1`,
        [id, sealed, scopes, sendAllowed, tier]);
    } else {
      await tx.query(`INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, token_ciphertext, scopes, send_allowed, mail_tier, sync_state, window_start) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8, $9, 'active', now() - interval '7 days')`,
        [id, viewer.userId, kind, provider, address, sealed, scopes, sendAllowed, tier]);
      await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
    }
  } catch (e) { mapDbError(e); }
  const verified = kind === 'personal' ? await verifyOwnEmail(tx, viewer.userId, address) : false;
  await audit(tx, { actor: actorOf(viewer), action: 'mailbox.connected', entity: 'mailbox', entityId: id, data: { address, kind, provider, scopes, email_verified: verified, reconnect: !!existing } });
  if (tier === 'manage' && purpose === 'manage') {
    // the person's own consent to manage mail: what was granted, never an address or a subject
    await audit(tx, { actor: actorOf(viewer), action: 'mailbox.manage_granted', entity: 'mailbox', entityId: id, data: { address, provider, tier, can_send: sendAllowed, scopes } });
  }
  if (sendAllowed && !existing?.send_allowed) {
    await audit(tx, { actor: actorOf(viewer), action: 'mailbox.send_allowed', entity: 'mailbox', entityId: id, data: { address, provider } });
  }
  return { id, address, kind, provider, sendAllowed, tier };
}
