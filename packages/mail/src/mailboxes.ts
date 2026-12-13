import { randomUUID } from 'node:crypto';
import type { Tx } from '@spot/db';
import { audit, type Viewer } from '@spot/kernel';
import { IMAP_PRESETS } from './autoconfig.ts';
import { decryptTokens, googleCanSend, revokeToken, type GoogleConfig } from './google.ts';
import { findSentFolder, MailProblem, openImap, type ImapClient, type ImapOptions, type Security } from './imap.ts';
import { imapEndpoint, imapLogin, passwordBind, smtpEndpoint, type ImapMailboxRow } from './imap-mailbox.ts';
import { PUBLIC_MAILBOX_FIELDS, setPaused, type MailboxRow } from './mailbox-core.ts';
import { MICROSOFT_SEND_SCOPE } from './microsoft.ts';
import { normaliseAddress } from './parse.ts';
import { encryptJson, decryptJson } from './secret.ts';
import { smtpVerify, type SmtpOptions } from './smtp.ts';

/**
 * The mailbox service: connect, list, allow sending, pause, disconnect. Plain functions over a tenant transaction (withTenant), no framework.
 * Rules (product spec, API-ROUND1 Mailboxes):
 *   - a 'personal' mailbox is a coordinator's own (or an Owner's who is also a coordinator): read, and send from it once its owner has consented to sending (a separate step);
 *   - a 'common' mailbox is the company's RFQ mailbox: only the Admin connects it, at most one per company, read only, it NEVER sends
 *     (refused here, and the table's mailbox_common_never_sends check refuses it again);
 *   - connecting asks to READ only. Sending is its own consent (setAllowSend, or startOAuth with purpose 'send');
 *   - tokens and passwords are sealed with the mail key, bound to the row address, and never returned.
 * The functions that talk to a mail server do so while the transaction is open: the caller should hand in a transaction used for nothing else.
 */

export type MailboxErrorCode =
  | 'admin_only' | 'forbidden' | 'not_found' | 'common_never_sends' | 'common_exists' | 'already_connected' | 'address_in_use'
  | 'invalid_input' | 'not_set_up' | 'bad_state' | 'consent_needed' | 'oauth_failed' | 'common_never_manages';

/** A refusal with a stable code the HTTP layer maps (admin_only/forbidden 403, not_found 404, the conflicts 409, the rest 400/422). */
export class MailboxError extends Error {
  constructor(readonly code: MailboxErrorCode, message: string) { super(message); }
}

export const INSIDE_MAIL_NOTE = 'This mailbox does not tell us who really sent a mail, so mail from inside your company will go to a person.';

export type MailActor = Pick<Viewer, 'userId' | 'role' | 'alsoCoordinator'>;
export const actorOf = (v: MailActor) => `user:${v.userId}`;

export interface MailboxView {
  id: string; kind: 'personal' | 'common'; provider: 'google' | 'microsoft' | 'imap' | 'sample'; address: string; status: string; statusReason: string | null;
  userId: string; ownerName: string; sendAllowed: boolean; paused: boolean; lastSyncAt: Date | null; connectedAt: Date;
  /** 'preview' reads nothing; 'active' reads from windowStart on. */
  syncState: 'preview' | 'active'; windowStart: Date | null; lastError: string | null;
  /** What the mailbox was connected with: 'read', or 'manage' (mark read or unread, flag, archive, drafts, send). The common mailbox is always 'read'. */
  tier: 'read' | 'manage';
  /**
   * True on a connected personal mailbox that is still on 'read': the person has not yet allowed MARSA to manage their mail (the inbox cannot mark read, flag, archive, save drafts or send).
   * Only the mailbox's OWN person is told this (the Admin sees the list and the status, never this prompt): see `needsConsentFor`.
   */
  needsConsent: boolean;
}

const VIEW_SQL = `SELECT m.id, m.kind, m.provider, m.address, m.status, m.status_reason, m.user_id, u.display_name, m.send_allowed, m.paused, m.last_sync_at, m.connected_at, m.sync_state, m.window_start, m.last_error, m.mail_tier
  FROM mailbox m JOIN app_user u ON u.id = m.user_id`;
const toView = (r: Record<string, any>, viewerId?: string): MailboxView => ({
  tier: r.mail_tier, needsConsent: r.kind === 'personal' && r.status === 'connected' && r.mail_tier === 'read' && !!viewerId && r.user_id === viewerId,
  id: r.id, kind: r.kind, provider: r.provider, address: r.address, status: r.status, statusReason: r.status_reason ?? null, userId: r.user_id, ownerName: r.display_name,
  sendAllowed: r.send_allowed, paused: r.paused, lastSyncAt: r.last_sync_at ?? null, connectedAt: r.connected_at, syncState: r.sync_state, windowStart: r.window_start ?? null, lastError: r.last_error ?? null,
});

/**
 * The Admin sees the list of every mailbox of the company (address and status: never mail, cards or rows). A coordinator sees their own personal mailbox, and only whether a common one exists
 * (`commonExists`): not its address, not who connected it. Anyone else sees none.
 */
export async function listMailboxes(tx: Tx, viewer: MailActor): Promise<{ items: MailboxView[]; commonExists: boolean }> {
  const owner = viewer.role === 'admin';
  const rows = (await tx.query(
    `${VIEW_SQL} WHERE m.status <> 'disconnected' AND ($1 OR (m.kind = 'personal' AND m.user_id = $2)) ORDER BY m.kind DESC, u.display_name, m.address`, [owner, viewer.userId])).rows;
  const commonExists = (await tx.query(`SELECT 1 FROM mailbox WHERE kind = 'common' AND status <> 'disconnected' LIMIT 1`)).rowCount === 1;
  return { items: rows.map((r) => toView(r, viewer.userId)), commonExists };
}

/** One mailbox the viewer may see (same rule as the list), or null. */
export async function getMailbox(tx: Tx, viewer: MailActor, id: string): Promise<MailboxView | null> {
  const r = (await tx.query(`${VIEW_SQL} WHERE m.id = $1 AND ($2 OR (m.kind = 'personal' AND m.user_id = $3))`, [id, viewer.role === 'admin', viewer.userId])).rows[0];
  return r ? toView(r, viewer.userId) : null;
}

/** The mailbox fields that may leave the server (no token, no password), for a mailbox the viewer may see. */
export async function publicMailboxFor(tx: Tx, viewer: MailActor, id: string) {
  return (await tx.query(`SELECT ${PUBLIC_MAILBOX_FIELDS} FROM mailbox WHERE id = $1 AND ($2 OR (kind = 'personal' AND user_id = $3))`, [id, viewer.role === 'admin', viewer.userId])).rows[0] ?? null;
}

export function assertMayConnect(viewer: MailActor, kind: 'personal' | 'common'): void {
  if (kind !== 'personal' && kind !== 'common') throw new MailboxError('invalid_input', 'The kind of mailbox must be personal or common.');
  if (kind === 'common' && viewer.role !== 'admin') throw new MailboxError('admin_only', 'Only the Admin can connect the company\'s common mailbox.');
  if (kind === 'personal' && !(viewer.role === 'coordinator' || (viewer.role === 'owner' && viewer.alsoCoordinator === true))) throw new MailboxError('forbidden', 'Only a coordinator connects a personal mailbox.');
}

/** The mailbox this connection would replace: the person's own personal one, or the company's common one. Anything else with the same address is refused. */
export async function findExisting(tx: Tx, viewer: MailActor, kind: 'personal' | 'common', address: string): Promise<{ id: string; provider: string; address: string; user_id: string; send_allowed: boolean; password_ciphertext: string | null } | null> {
  const row = (await tx.query(
    `SELECT id, provider, address, user_id, send_allowed, password_ciphertext FROM mailbox WHERE status <> 'disconnected' AND kind = $1 AND ($1 = 'common' OR user_id = $2)
     ORDER BY connected_at DESC LIMIT 1`, [kind, viewer.userId])).rows[0];
  if (row && row.address !== address) {
    throw kind === 'common'
      ? new MailboxError('common_exists', 'The company already has a common mailbox. Disconnect it first.')
      : new MailboxError('already_connected', 'You already have a mailbox connected. Disconnect it first.');
  }
  if (!row) {
    const taken = await tx.query(`SELECT 1 FROM mailbox WHERE address = $1 AND status <> 'disconnected'`, [address]);
    if (taken.rowCount) throw new MailboxError('address_in_use', 'That mailbox is already connected in your company.');
  }
  return row ?? null;
}

/** Maps the database's own refusals (a race that got past the checks above) to the same codes. */
export function mapDbError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err.code === '23505' && err.constraint === 'mailbox_one_common_uq') throw new MailboxError('common_exists', 'The company already has a common mailbox. Disconnect it first.');
  if (err.code === '23505' && err.constraint === 'mailbox_address_uq') throw new MailboxError('address_in_use', 'That mailbox is already connected in your company.');
  if (err.code === '23514' && err.constraint === 'mailbox_common_never_sends') throw new MailboxError('common_never_sends', 'The common mailbox never sends.');
  throw e;
}

/** After a person signs in to their own address, that address is verified for them. */
export async function verifyOwnEmail(tx: Tx, userId: string, address: string): Promise<boolean> {
  return !!(await tx.query(`UPDATE app_user SET email_verified_at = now() WHERE id = $1 AND email = $2 AND email_verified_at IS NULL RETURNING id`, [userId, address])).rowCount;
}

// ───────────────────────── IMAP / SMTP ─────────────────────────

export interface ImapConnectInput {
  viewer: MailActor;
  kind: 'personal' | 'common';
  address: string;
  /** Default: the address. */
  username?: string;
  /** null or missing = keep the stored password (Try again, or a settings change without typing it again). */
  password?: string | null;
  imapHost?: string; imapPort?: number; imapSecurity?: Security;
  smtpHost?: string; smtpPort?: number; smtpSecurity?: Security;
  /** A preset id of IMAP_PRESETS (fills the server names). */
  preset?: string | null;
  saveSentCopy?: boolean;
}

export interface ImapConnectResult {
  id: string; address: string; kind: 'personal' | 'common'; provider: 'imap'; sentFolder: string | null; reconnect: boolean;
  /** Always set for an IMAP mailbox: it stamps no sender check of its own. */
  insideMailNote: string;
}

const port = (p: number | undefined, security: Security, tlsPort: number, startPort: number) => p ?? (security === 'tls' ? tlsPort : startPort);

function settingsOf(i: ImapConnectInput, address: string) {
  const p = i.preset ? IMAP_PRESETS.find((x) => x.id === i.preset) : undefined;
  if (i.preset && !p) throw new MailboxError('invalid_input', 'That server preset is not known.');
  const imapHost = (i.imapHost ?? p?.settings?.imap_host ?? '').trim().toLowerCase();
  if (!imapHost) throw new MailboxError('invalid_input', 'Enter the IMAP server name.');
  const imapSecurity = i.imapSecurity ?? p?.settings?.imap_security ?? 'tls';
  const smtpHost = (i.smtpHost ?? p?.settings?.smtp_host ?? '').trim().toLowerCase();
  // A common mailbox never sends, so it may be connected without SMTP details; a personal one is tested for both.
  if (!smtpHost && i.kind === 'personal') throw new MailboxError('invalid_input', 'Enter the SMTP server name.');
  const smtpSecurity = i.smtpSecurity ?? p?.settings?.smtp_security ?? 'tls';
  for (const s of [imapSecurity, smtpSecurity]) if (s !== 'tls' && s !== 'starttls') throw new MailboxError('invalid_input', 'The connection must use TLS or STARTTLS.');
  return {
    imap_host: imapHost, imap_port: i.imapPort ?? p?.settings?.imap_port ?? port(undefined, imapSecurity, 993, 143), imap_security: imapSecurity as Security,
    smtp_host: smtpHost || null, smtp_port: smtpHost ? (i.smtpPort ?? p?.settings?.smtp_port ?? port(undefined, smtpSecurity, 465, 587)) : null, smtp_security: smtpHost ? smtpSecurity as Security : null,
    username: (i.username ?? address).trim(),
  };
}

export type MailNetOptions = ImapOptions & SmtpOptions;

/** Sign in, list folders, open INBOX read-only, sign out. Stores nothing. */
export async function testImapConnection(s: { imap_host: string; imap_port: number; imap_security: Security; username: string }, password: string, opts: ImapOptions = {}): Promise<{ sentFolder: string | null; folders: number }> {
  const c = await openImap({ host: s.imap_host, port: s.imap_port, security: s.imap_security }, { username: s.username, password }, opts);
  try {
    const folders = await c.list();
    await c.examine('INBOX');
    return { sentFolder: findSentFolder(folders), folders: folders.length };
  } finally { await c.logout(); }
}

/**
 * Connect (or reconnect) an IMAP/SMTP mailbox. The IMAP sign-in and the SMTP sign-in are both tested through the network guard first (SMTP: sign-in only, nothing is
 * sent); only when both work is anything saved. The password is sealed (bound to the row address) and never stored in the clear. Connecting does not allow sending.
 * Throws MailProblem (plain words for a person) when a server refuses, MailboxError for a rule.
 */
export async function connectImap(tx: Tx, i: ImapConnectInput, opts: MailNetOptions = {}): Promise<ImapConnectResult> {
  assertMayConnect(i.viewer, i.kind);
  const address = normaliseAddress(i.address);
  if (!address) throw new MailboxError('invalid_input', 'That is not an email address.');
  const s = settingsOf(i, address);
  const existing = await findExisting(tx, i.viewer, i.kind, address);
  if (existing && existing.provider !== 'imap') throw new MailboxError('already_connected', 'This address is connected another way. Disconnect it first.');
  const password = i.password ?? (existing?.password_ciphertext ? decryptJson<{ password: string }>(existing.password_ciphertext, passwordBind(existing.id)).password : null);
  if (!password) throw new MailProblem('auth', 'Enter the app password.');

  const tested = await testImapConnection(s, password, opts);
  if (s.smtp_host) await smtpVerify({ host: s.smtp_host, port: s.smtp_port!, security: s.smtp_security! }, { username: s.username, password }, opts);

  const id = existing?.id ?? randomUUID();   // the row address is known before the password is sealed: the value is bound to it
  const sealed = encryptJson({ password }, passwordBind(id));
  const actor = actorOf(i.viewer);
  try {
    if (existing) {
      await tx.query(
        `UPDATE mailbox SET status = 'connected', status_reason = NULL, imap_host = $2, imap_port = $3, imap_security = $4, smtp_host = $5, smtp_port = $6, smtp_security = $7, username = $8,
           password_ciphertext = $9, preset = $10, sent_folder = COALESCE($11, sent_folder), failures = 0, backoff_until = NULL, last_error = NULL,
           cursor = CASE WHEN imap_host = $2 THEN cursor END, cursor_validity = CASE WHEN imap_host = $2 THEN cursor_validity END,
           save_sent_copy = COALESCE($12, save_sent_copy), updated_at = now() WHERE id = $1`,
        [id, s.imap_host, s.imap_port, s.imap_security, s.smtp_host, s.smtp_port, s.smtp_security, s.username, sealed, i.preset ?? null, tested.sentFolder, i.saveSentCopy ?? null]);
    } else {
      await tx.query(
        `INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, password_ciphertext, preset, sent_folder, save_sent_copy, sync_state, window_start, mail_tier, send_allowed)
         VALUES ($1, app_current_tenant(), $2, $3, 'imap', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'active', now() - interval '7 days', $16, $17)`,
        [id, i.viewer.userId, i.kind, address, s.imap_host, s.imap_port, s.imap_security, s.smtp_host, s.smtp_port, s.smtp_security, s.username, sealed, i.preset ?? null, tested.sentFolder, i.saveSentCopy ?? true, i.kind === 'personal' ? 'manage' : 'read', i.kind === 'personal' && !!s.smtp_host]);
      await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
    }
  } catch (e) { mapDbError(e); }
  const verified = i.kind === 'personal' ? await verifyOwnEmail(tx, i.viewer.userId, address) : false;
  // a new personal mailbox is connected with managing (and sending, when it has an outgoing server) already agreed to in the connect notice (owner, 13 Dec); it reads from 7 days back at once
  if (!existing && i.kind === 'personal') await audit(tx, { actor, action: 'mailbox.manage_granted', entity: 'mailbox', entityId: id, data: { address, provider: 'imap', tier: 'manage', can_send: !!s.smtp_host } });
  await audit(tx, { actor, action: 'mailbox.connected', entity: 'mailbox', entityId: id,
    data: { address, kind: i.kind, provider: 'imap', imap_host: s.imap_host, smtp_host: s.smtp_host, preset: i.preset ?? null, email_verified: verified, reconnect: !!existing } });
  return { id, address, kind: i.kind, provider: 'imap', sentFolder: tested.sentFolder, reconnect: !!existing, insideMailNote: INSIDE_MAIL_NOTE };
}

// ───────────────────────── who may change a mailbox ─────────────────────────

/** Loads a connected mailbox for a change, locking the row. Its person or the Admin may change it; anyone else gets "not found". */
async function loadForChange(tx: Tx, viewer: MailActor, id: string): Promise<MailboxRow> {
  const mb = (await tx.query(`SELECT * FROM mailbox WHERE id = $1 AND status <> 'disconnected' FOR UPDATE`, [id])).rows[0] as MailboxRow | undefined;
  if (!mb || (viewer.role !== 'admin' && !(mb.kind === 'personal' && mb.user_id === viewer.userId))) throw new MailboxError('not_found', 'That mailbox was not found.');
  return mb;
}

// ───────────────────────── sending: its own consent ─────────────────────────

/**
 * "Allow MARSA to send from this mailbox", or take it back. A common mailbox refuses, always (it never sends). Only the mailbox's own person gives the consent; the Admin may
 * switch it off. IMAP: the SMTP sign-in is tested again (nothing is sent) and the Sent folder found. Google and Microsoft: the stored consent must already carry the send scope,
 * else MailboxError 'consent_needed' and the caller starts startOAuth(..., purpose 'send').
 */
export async function setAllowSend(tx: Tx, viewer: MailActor, id: string, allowed: boolean, opts: MailNetOptions = {}): Promise<{ sendAllowed: boolean; sentFolder?: string | null }> {
  const mb = await loadForChange(tx, viewer, id);
  if (mb.kind === 'common') throw new MailboxError('common_never_sends', 'The common mailbox never sends.');
  if (allowed && mb.user_id !== viewer.userId) throw new MailboxError('forbidden', 'Only the person whose mailbox it is can allow sending from it.');
  let sentFolder: string | null | undefined;
  if (allowed) {
    if (mb.status !== 'connected') throw new MailboxError('consent_needed', 'Reconnect the mailbox first.');
    if (mb.provider === 'google' && !googleCanSend(mb.scopes)) throw new MailboxError('consent_needed', 'Google needs your consent to send. Start again from the Allow sending button.');
    if (mb.provider === 'microsoft' && !mb.scopes.includes(MICROSOFT_SEND_SCOPE)) throw new MailboxError('consent_needed', 'Microsoft needs your consent to send. Start again from the Allow sending button.');
    if (mb.provider === 'imap') {
      const m = mb as unknown as ImapMailboxRow;
      if (!m.smtp_host) throw new MailboxError('consent_needed', 'This mailbox has no SMTP server. Reconnect it with the SMTP details.');
      const login = imapLogin(m);
      await smtpVerify(smtpEndpoint(m), login, opts);
      const c: ImapClient = await openImap(imapEndpoint(m), login, opts);
      try { sentFolder = findSentFolder(await c.list()); } finally { await c.logout(); }
    }
  }
  try {
    await tx.query(`UPDATE mailbox SET send_allowed = $2, sent_folder = COALESCE($3, sent_folder), updated_at = now() WHERE id = $1`, [id, allowed, sentFolder ?? null]);
  } catch (e) { mapDbError(e); }
  await audit(tx, { actor: actorOf(viewer), action: allowed ? 'mailbox.send_allowed' : 'mailbox.send_disallowed', entity: 'mailbox', entityId: id, data: { address: mb.address, provider: mb.provider, ...(sentFolder ? { sent_folder: sentFolder } : {}) } });
  return { sendAllowed: allowed, ...(sentFolder !== undefined ? { sentFolder } : {}) };
}

// ───────────────────────── pause, disconnect ─────────────────────────

/** Starting to read a mailbox (and resuming it after a pause): a personal one by its own person only, the common one by the Admin (product owner, 5 Dec 2026). */
export const ONLY_OWN_PERSON_STARTS = 'Only the person whose mailbox it is can start reading it. You can pause it or disconnect it.';
function assertMayStart(viewer: MailActor, mb: MailboxRow): void {
  if (mb.kind === 'personal' && mb.user_id !== viewer.userId) throw new MailboxError('forbidden', ONLY_OWN_PERSON_STARTS);
  if (mb.kind === 'common' && viewer.role !== 'admin') throw new MailboxError('admin_only', 'Only the Admin can start reading the common mailbox.');
}

/** The pause switch for reading. Its person or the Admin pauses; resuming starts reading again, so it follows the rule of starting (assertMayStart). Audited. */
export async function pauseMailbox(tx: Tx, viewer: MailActor, id: string, paused: boolean): Promise<void> {
  const mb = await loadForChange(tx, viewer, id);
  if (!paused) assertMayStart(viewer, mb);
  await setPaused(tx, id, paused, actorOf(viewer));
  // Pause is the one stop (owner, 13 Dec): it holds sending from a personal mailbox too
  if (mb.kind === 'personal') await tx.query(`UPDATE mailbox SET send_paused = $2, send_paused_by = CASE WHEN $2 THEN $3 END WHERE id = $1`, [id, paused, actorOf(viewer)]);
}

/**
 * Starts reading a connected mailbox: mail that arrives from `since` (default: now; the API offers a look-back of 1, 3 or 7 days) on becomes RFQs or cards for a person, by every normal rule, and nothing is sent. Older mail is never read.
 * Until it is started a mailbox reads nothing ("preview"). A personal mailbox is started (and its look-back chosen) by its own person only; the Admin may pause or disconnect it,
 * never start it. The common mailbox is started by the Admin. Audited.
 */
export async function startReading(tx: Tx, viewer: MailActor, id: string, since?: Date | null): Promise<void> {
  const mb = await loadForChange(tx, viewer, id);
  assertMayStart(viewer, mb);
  const r = await tx.query(`UPDATE mailbox SET sync_state = 'active', window_start = COALESCE($2, now()), cursor = NULL, cursor_validity = NULL, updated_at = now() WHERE id = $1 AND status = 'connected' RETURNING address`, [id, since ?? null]);
  if (!r.rowCount) throw new MailboxError('invalid_input', 'Connect the mailbox first.');
  await audit(tx, { actor: actorOf(viewer), action: 'mailbox.reading_started', entity: 'mailbox', entityId: id, data: { address: r.rows[0].address, since: since ?? null } });
}

/**
 * Disconnect: the stored sign-in is erased (token and password), sending is off, and where the provider has a revoke call (Google, when `google` is given) the grant is
 * revoked there too. Microsoft 365 and IMAP have no revoke call MARSA may use: the person removes the app's consent or the app password in the provider's own settings.
 * Returns false when there is nothing to disconnect.
 */
export async function disconnectMailbox(tx: Tx, viewer: MailActor, id: string, o: { google?: GoogleConfig | null } = {}): Promise<boolean> {
  let mb: MailboxRow;
  try { mb = await loadForChange(tx, viewer, id); } catch (e) { if (e instanceof MailboxError && e.code === 'not_found') return false; throw e; }
  if (mb.provider === 'google' && o.google && mb.token_ciphertext) {
    try { const t = decryptTokens(mb.token_ciphertext, mb.id); await revokeToken(o.google, t.refresh_token ?? t.access_token); } catch { /* the grant is erased here either way */ }
  }
  await tx.query(`UPDATE mailbox SET status = 'disconnected', token_ciphertext = NULL, password_ciphertext = NULL, send_allowed = false, updated_at = now() WHERE id = $1`, [id]);
  await audit(tx, { actor: actorOf(viewer), action: 'mailbox.disconnected', entity: 'mailbox', entityId: id, data: { address: mb.address, kind: mb.kind, provider: mb.provider } });
  return true;
}


// ───────────────────────── "Allow managing mail" (step 3c) ─────────────────────────

/**
 * The mailbox a person asks to manage: their OWN personal mailbox, connected. Anyone else's (the Admin included) is "not found" (404): only the mailbox's own person gives this consent.
 * The common mailbox answers 'common_never_manages' (409) to a person who may see it: it is read-only for everyone, whatever any one person allows.
 */
export async function loadOwnForManage(tx: Tx, viewer: MailActor, id: string): Promise<MailboxRow> {
  const mb = (await tx.query(`SELECT * FROM mailbox WHERE id = $1 AND status <> 'disconnected' FOR UPDATE`, [id])).rows[0] as MailboxRow | undefined;
  if (!mb) throw new MailboxError('not_found', 'That mailbox was not found.');
  if (mb.kind === 'common') {
    if (viewer.role === 'admin' || viewer.role === 'coordinator' || (viewer.role === 'owner' && viewer.alsoCoordinator === true)) throw new MailboxError('common_never_manages', 'The common mailbox is read-only for everyone. Use your own mailbox to change mail.');
    throw new MailboxError('not_found', 'That mailbox was not found.');
  }
  if (mb.user_id !== viewer.userId) throw new MailboxError('not_found', 'That mailbox was not found.');
  assertMayConnect(viewer, 'personal');
  return mb;
}

/**
 * IMAP: the explicit opt-in. The mailbox's own person confirms (`confirm: true`, the click on a plain sentence that the login already allows changes and what MARSA will then do: mark read or unread,
 * flag, archive, save drafts, send). There is no provider-side consent to ask for: an IMAP login already can do all of it. The SMTP sign-in is tested again (nothing is sent) and the Sent folder found,
 * as for "Allow sending". Records tier 'manage' (and send on when the mailbox has an SMTP server). Audited as mailbox.manage_granted.
 */
export async function allowManageImap(tx: Tx, viewer: MailActor, id: string, confirm: boolean, opts: MailNetOptions = {}): Promise<{ tier: 'manage'; sendAllowed: boolean }> {
  const mb = await loadOwnForManage(tx, viewer, id);
  if (mb.provider !== 'imap') throw new MailboxError('invalid_input', 'This mailbox is connected through the provider\'s own sign-in: use the sign-in button.');
  if (!confirm) throw new MailboxError('consent_needed', 'Confirm that you allow MARSA to change this mailbox when you ask it to.');
  if (mb.status !== 'connected') throw new MailboxError('consent_needed', 'Reconnect the mailbox first.');
  const m = mb as unknown as ImapMailboxRow;
  let sendAllowed = false, sentFolder: string | null = null;
  if (m.smtp_host) {
    const login = imapLogin(m);
    await smtpVerify(smtpEndpoint(m), login, opts);
    const c: ImapClient = await openImap(imapEndpoint(m), login, opts);
    try { sentFolder = findSentFolder(await c.list()); } finally { await c.logout(); }
    sendAllowed = true;
  }
  await tx.query(`UPDATE mailbox SET mail_tier = 'manage', send_allowed = $2, sent_folder = COALESCE($3, sent_folder), updated_at = now() WHERE id = $1`, [id, sendAllowed, sentFolder]);
  await audit(tx, { actor: actorOf(viewer), action: 'mailbox.manage_granted', entity: 'mailbox', entityId: id, data: { address: mb.address, provider: 'imap', tier: 'manage', can_send: sendAllowed } });
  return { tier: 'manage', sendAllowed };
}

/**
 * Takes managing back: the mailbox goes to 'read' and sending is switched off. MARSA's own use stops at once. The provider's consent is not withdrawn from here (Microsoft 365 and IMAP have no revoke call
 * MARSA may use; the person removes the app's permission in their provider settings). Own person only. Audited as mailbox.manage_revoked.
 */
export async function revokeManage(tx: Tx, viewer: MailActor, id: string): Promise<{ tier: 'read' }> {
  const mb = await loadOwnForManage(tx, viewer, id);
  await tx.query(`UPDATE mailbox SET mail_tier = 'read', send_allowed = false, updated_at = now() WHERE id = $1`, [id]);
  await audit(tx, { actor: actorOf(viewer), action: 'mailbox.manage_revoked', entity: 'mailbox', entityId: id, data: { address: mb.address, provider: mb.provider } });
  return { tier: 'read' };
}
