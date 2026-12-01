import { withoutViewer, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import type { ServerSettings } from './autoconfig.ts';
import { findSentFolder, MailProblem, openImap, PROBLEM_TEXT, type FetchedMessage, type ImapClient, type ImapEndpoint, type ImapLogin, type ImapOptions } from './imap.ts';
import { attachmentFilter, findLinks, ingestMail, messageKey } from './ingest.ts';
import { backoffMinutes, readGate } from './mailbox-core.ts';
import { hashMessageId, normaliseAddress, parseEml, type ParsedMail } from './parse.ts';
import { decryptJson, encryptJson } from './secret.ts';
import { smtpVerify } from './smtp.ts';
import { loadMailbox, WORKER_ACTOR, type MailboxRow, type Preview, type SyncHooks, type SyncResult } from './sync.ts';

/**
 * Mailboxes on any IMAP/SMTP host with a password or app password (Zoho first). Same rules as Google:
 * nothing about mail is stored before Start; the dry run stores nothing; bodies are read in memory and
 * never stored; attachments go through the normal upload path (source=email); the daily attachment cap,
 * pause switch and back-off are shared (mailbox-core.ts). Only INBOX is read.
 *
 * Read-only: EXAMINE + BODY.PEEK through the command whitelist in imap.ts. The cursor is the last INBOX
 * UID read; if UIDVALIDITY changes, reading starts again from the window start and the Message-ID hash
 * (mail) and content hash (attachments, upload path) stop anything being added twice.
 */

export interface ImapMailboxRow extends MailboxRow {
  provider: string; imap_host: string; imap_port: number; imap_security: 'tls' | 'starttls'; smtp_host: string; smtp_port: number; smtp_security: 'tls' | 'starttls';
  username: string; password_ciphertext: string | null; preset: string | null; save_sent_copy: boolean; sent_folder: string | null; status_reason: string | null;
}

/** After this many failed reads in a row (server down, network) the mailbox shows "Reconnect needed". */
export const FAILURES_BEFORE_RECONNECT = 5;
/** Mails larger than this are not read (attachments over 25 MB are refused by the upload path anyway). */
export const MAX_MESSAGE_BYTES = 40 * 1024 * 1024;
const INBOX = 'INBOX';
const FETCH_CHUNK = 100;

/** A person must act: wrong password, IMAP off, certificate, blocked host, no TLS. Not retried by itself. */
const NEEDS_PERSON = new Set(['auth', 'imap_disabled', 'certificate', 'blocked', 'tls_required']);

export class MailboxConflict extends Error {}

export const imapEndpoint = (mb: Pick<ImapMailboxRow, 'imap_host' | 'imap_port' | 'imap_security'>): ImapEndpoint => ({ host: mb.imap_host, port: mb.imap_port, security: mb.imap_security });
export const smtpEndpoint = (mb: Pick<ImapMailboxRow, 'smtp_host' | 'smtp_port' | 'smtp_security'>): ImapEndpoint => ({ host: mb.smtp_host, port: mb.smtp_port, security: mb.smtp_security });

export function imapLogin(mb: Pick<ImapMailboxRow, 'username' | 'password_ciphertext'>): ImapLogin {
  if (!mb.password_ciphertext) throw new MailProblem('auth', PROBLEM_TEXT.auth);
  return { username: mb.username, password: decryptJson<{ password: string }>(mb.password_ciphertext).password };
}

async function loadImap(deps: Deps, tenantId: string, mailboxId: string): Promise<ImapMailboxRow> {
  const mb = await withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)) as ImapMailboxRow | null;
  if (!mb || mb.provider !== 'imap') throw new Error('mailbox not found');
  return mb;
}

async function withImap<T>(ep: ImapEndpoint, login: ImapLogin, opts: ImapOptions, f: (c: ImapClient) => Promise<T>): Promise<T> {
  const c = await openImap(ep, login, opts);
  try { return await f(c); } finally { await c.logout(); }
}

/** Test connection: sign in, list folders, open INBOX read-only, sign out. Stores nothing. */
export async function testImapConnection(s: ServerSettings, password: string, opts: ImapOptions = {}): Promise<{ sentFolder: string | null; folders: number }> {
  return withImap({ host: s.imap_host, port: s.imap_port, security: s.imap_security }, { username: s.username, password }, opts, async (c) => {
    const folders = await c.list();
    await c.examine(INBOX);
    return { sentFolder: findSentFolder(folders), folders: folders.length };
  });
}

export interface ImapConnectInput {
  tenantId: string; userId: string; actor: string;
  address: string; settings: ServerSettings; preset: string | null;
  /** null = keep the stored password (Try again / settings change without retyping). */
  password: string | null;
  saveSentCopy?: boolean;
}

/**
 * Connect (or reconnect) an IMAP mailbox: the sign-in is tested first; only then is anything saved.
 * The password is stored encrypted. The person's own email becomes verified when they signed in to it.
 */
export async function connectImapMailbox(deps: Deps, a: ImapConnectInput, opts: ImapOptions = {}): Promise<{ id: string; address: string; sentFolder: string | null }> {
  const address = normaliseAddress(a.address);
  if (!address) throw new MailProblem('protocol', 'That is not an email address.');
  const existing = await withTenant(deps.db, a.tenantId, async (tx) => (await tx.query(
    `SELECT id, provider, address, password_ciphertext, imap_host FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [a.userId])).rows[0]);
  if (existing && existing.provider !== 'imap') throw new MailboxConflict('Disconnect your Google mailbox first (Account → Your email).');
  const same = existing && existing.address === address;
  const password = a.password ?? (same && existing.password_ciphertext ? decryptJson<{ password: string }>(existing.password_ciphertext).password : null);
  if (!password) throw new MailProblem('auth', 'Enter the app password.');
  const tested = await testImapConnection(a.settings, password, opts);
  const s = a.settings;
  return withoutViewer(() => withTenant(deps.db, a.tenantId, async (tx) => {
    const fields = [s.imap_host.toLowerCase(), s.imap_port, s.imap_security, s.smtp_host.toLowerCase(), s.smtp_port, s.smtp_security, s.username, encryptJson({ password }), a.preset, tested.sentFolder];
    let id: string;
    if (same) {
      id = existing.id;
      await tx.query(
        `UPDATE mailbox SET status = 'connected', imap_host = $2, imap_port = $3, imap_security = $4, smtp_host = $5, smtp_port = $6, smtp_security = $7, username = $8,
           password_ciphertext = $9, preset = $10, sent_folder = COALESCE($11, sent_folder), failures = 0, backoff_until = NULL, last_error = NULL, status_reason = NULL,
           cursor = CASE WHEN imap_host = $2 THEN cursor END, cursor_validity = CASE WHEN imap_host = $2 THEN cursor_validity END,
           save_sent_copy = COALESCE($12, save_sent_copy), updated_at = now() WHERE id = $1`, [id, ...fields, a.saveSentCopy ?? null]);
    } else {
      if (existing) await tx.query(`UPDATE mailbox SET status = 'disconnected', password_ciphertext = NULL, send_allowed = false, updated_at = now() WHERE id = $1`, [existing.id]);
      id = (await tx.query(
        `INSERT INTO mailbox (tenant_id, user_id, provider, address, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, password_ciphertext, preset, sent_folder, save_sent_copy)
         VALUES (app_current_tenant(), $1, 'imap', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [a.userId, address, ...fields, a.saveSentCopy ?? true])).rows[0].id;
      await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
    }
    const verified = await tx.query(`UPDATE app_user SET email_verified_at = now() WHERE id = $1 AND email = $2 AND email_verified_at IS NULL RETURNING id`, [a.userId, address]);
    await audit(tx, { actor: a.actor, action: 'mailbox.connected', entity: 'mailbox', entityId: id,
      data: { address, provider: 'imap', imap_host: s.imap_host, smtp_host: s.smtp_host, preset: a.preset, email_verified: !!verified.rowCount, reconnect: !!same } });
    return { id, address, sentFolder: tested.sentFolder };
  }));
}

/**
 * "Allow MARSA to send from this mailbox" (a MARSA-level consent for IMAP mailboxes): the SMTP sign-in
 * is tested (nothing is sent) and the Sent folder found, then sending is allowed. Audited.
 */
export async function allowImapSending(deps: Deps, tenantId: string, mailboxId: string, actor: string, opts: ImapOptions = {}) {
  const mb = await loadImap(deps, tenantId, mailboxId);
  const login = imapLogin(mb);
  await smtpVerify(smtpEndpoint(mb), login, opts);
  const sent = await withImap(imapEndpoint(mb), login, opts, async (c) => findSentFolder(await c.list()));
  await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(`UPDATE mailbox SET send_allowed = true, sent_folder = COALESCE($2, sent_folder), updated_at = now() WHERE id = $1`, [mailboxId, sent]);
    await audit(tx, { actor, action: 'mailbox.send_allowed', entity: 'mailbox', entityId: mailboxId, data: { address: mb.address, provider: 'imap', sent_folder: sent } });
  }));
  return { sentFolder: sent };
}

export async function setSaveSentCopy(deps: Deps, tenantId: string, mailboxId: string, on: boolean, actor: string) {
  await withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(`UPDATE mailbox SET save_sent_copy = $2, updated_at = now() WHERE id = $1 AND provider = 'imap'`, [mailboxId, on]);
    await audit(tx, { actor, action: 'mailbox.sent_copy_changed', entity: 'mailbox', entityId: mailboxId, data: { save_sent_copy: on } });
  });
}

/** Message metadata in UID order, in chunks (no bodies). */
async function metas(c: ImapClient, uids: number[]): Promise<FetchedMessage[]> {
  const out: FetchedMessage[] = [];
  for (let i = 0; i < uids.length; i += FETCH_CHUNK) out.push(...await c.fetch(uids.slice(i, i + FETCH_CHUNK), false));
  return out.sort((a, b) => a.uid - b.uid);
}

async function body(c: ImapClient, uid: number): Promise<Buffer | null> {
  return (await c.fetch([uid], true))[0]?.body ?? null;
}

/** Dry run: reads recent INBOX mail, works out what would link, STORES NOTHING. */
export async function previewImap(deps: Deps, tenantId: string, mailboxId: string, days = 14, max = 200, opts: ImapOptions = {}): Promise<Preview> {
  const mb = await loadImap(deps, tenantId, mailboxId);
  const since = new Date(Date.now() - days * 86_400_000);
  return withImap(imapEndpoint(mb), imapLogin(mb), opts, async (c) => {
    await c.examine(INBOX);
    const recent = (await metas(c, await c.searchUids({ since: new Date(since.getTime() - 86_400_000) })))
      .filter((m) => m.internalDate && m.internalDate >= since && (m.size ?? 0) <= MAX_MESSAGE_BYTES).slice(-max);
    const byShipment = new Map<string, number>();
    const examples: Preview['examples'] = [];
    let matched = 0;
    for (const m of recent) {
      const raw = await body(c, m.uid);
      if (!raw) continue;
      const mail = await parseEml(raw);
      const links = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => findLinks(tx, mail)));
      if (!links.length) continue;
      matched++;
      for (const l of links) byShipment.set(l.shipmentId, (byShipment.get(l.shipmentId) ?? 0) + 1);
      if (examples.length < 5) examples.push({ subject: mail.subject, from: mail.from, date: mail.date?.toISOString() ?? null, reference: links[0]!.ref, rule: links[0]!.rule });
    }
    const refs = await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) =>
      new Map((await tx.query(`SELECT id, reference FROM shipment WHERE id = ANY($1)`, [[...byShipment.keys()]])).rows.map((r) => [r.id, r.reference]))));
    return {
      examined: recent.length, matched, days, examples,
      shipments: [...byShipment].map(([id, mails]) => ({ id, reference: refs.get(id) ?? '', mails })).sort((a, b) => b.mails - a.mails),
    };
  });
}

/**
 * Reads new INBOX mail for one IMAP mailbox. Resumes after the last UID read. A changed UIDVALIDITY
 * starts again from the window start without duplicates. Stops before a mail whose attachments would pass
 * the daily cap (continues tomorrow). Errors back off; a problem only a person can fix (password, IMAP
 * off, certificate) or repeated failures set "Reconnect needed".
 */
export async function syncImap(deps: Deps, tenantId: string, mailboxId: string, now = new Date(), hooks: SyncHooks = {}, opts: ImapOptions = {}): Promise<SyncResult> {
  const res: SyncResult = { processed: 0, linked: 0, attachmentsAdded: 0, stoppedBy: null };
  const db = deps.db;
  const update = (sql: string, args: unknown[]) => withTenant(db, tenantId, (tx) => tx.query(sql, [mailboxId, ...args]));
  const mb = await withTenant(db, tenantId, (tx) => loadMailbox(tx, mailboxId)) as ImapMailboxRow | null;
  const gate = readGate(mb, now);
  if (gate || !mb) return { ...res, stoppedBy: gate ?? 'not_active' };
  const today = now.toISOString().slice(0, 10);
  let used = mb.daily_day === today ? mb.daily_count : 0;
  // INTERNALDATE has whole seconds: compare against the window start rounded down to the second.
  const windowStart = new Date(Math.floor(new Date(mb.window_start ?? now).getTime() / 1000) * 1000);

  let c: ImapClient | null = null;
  try {
    c = await openImap(imapEndpoint(mb), imapLogin(mb), opts);
    const box = await c.examine(INBOX);
    const validity = box.uidValidity;
    const sameBox = mb.cursor_validity === validity && mb.cursor != null;
    if (mb.cursor_validity && mb.cursor_validity !== validity) {
      await withTenant(db, tenantId, (tx) => audit(tx, { actor: WORKER_ACTOR, action: 'mailbox.uidvalidity_changed', entity: 'mailbox', entityId: mailboxId, data: { from: mb.cursor_validity, to: validity } }));
    }
    let cursor = sameBox ? Number(mb.cursor) : 0;
    const uids = sameBox ? await c.searchUids({ afterUid: cursor }) : await c.searchUids({ since: new Date(windowStart.getTime() - 86_400_000) });
    for (const m of await metas(c, uids)) {
      const save = () => update(`UPDATE mailbox SET cursor = $2, cursor_validity = $3, daily_count = $4, daily_date = $5 WHERE id = $1`, [String(cursor), validity, used, today]);
      // Never before the window the person chose; nothing larger than the upload path could take.
      if (!m.internalDate || m.internalDate < windowStart || (m.size ?? 0) > MAX_MESSAGE_BYTES) { cursor = Math.max(cursor, m.uid); continue; }
      const raw = await body(c, m.uid);
      if (!raw) { cursor = Math.max(cursor, m.uid); continue; }
      const mail = await parseEml(raw);
      const known = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT 1 FROM mail_message WHERE message_id_hash = $1`, [hashMessageId(messageKey(mail))])).rowCount);
      if (known) { cursor = Math.max(cursor, m.uid); await save(); continue; } // read before (e.g. after a UIDVALIDITY change)
      const wanted = mail.attachments.filter((a) => !attachmentFilter(a)).length;
      if (wanted && used + wanted > mb.daily_cap) { res.stoppedBy = 'cap'; break; }
      if ((await hooks.beforeIngest?.(tenantId, mb, mail, null, `${validity}:${m.uid}`)) === 'hold') { res.stoppedBy = 'cap'; break; }
      const r = await withoutViewer(() => ingestMail(deps, mail, {
        tenantId, actor: WORKER_ACTOR, source: 'imap', mailboxId: mb.id, mailboxOwnerId: mb.user_id, providerId: `${validity}:${m.uid}`, threadKey: null,
      }));
      const added = r.attachments.filter((a) => a.outcome === 'added').length;
      used += added;
      res.processed++;
      res.attachmentsAdded += added;
      res.linked += r.linked.length ? 1 : 0;
      cursor = Math.max(cursor, m.uid);
      await save();
    }
    await update(
      `UPDATE mailbox SET cursor = $2, cursor_validity = $3, daily_count = $4, daily_date = $5, failures = 0, backoff_until = NULL, status_reason = NULL,
         last_error = $6, last_sync_at = $7, updated_at = now() WHERE id = $1`,
      [String(cursor), validity, used, today, res.stoppedBy === 'cap' ? 'Daily attachment limit reached; continues tomorrow.' : null, now]);
  } catch (e) {
    if (e instanceof MailProblem && NEEDS_PERSON.has(e.kind)) {
      await update(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = $2, last_error = $3, updated_at = now() WHERE id = $1`, [e.kind, e.message]);
      await withTenant(db, tenantId, (tx) => audit(tx, { actor: WORKER_ACTOR, action: 'mailbox.reconnect_needed', entity: 'mailbox', entityId: mailboxId, data: { reason: e.kind } }));
      return { ...res, stoppedBy: 'reconnect' };
    }
    if (process.env.MAIL_DEBUG === '1') console.error(`[mail] ${mailboxId}: ${e instanceof MailProblem ? e.kind : (e as Error).name}`);
    const failures = mb.failures + 1;
    if (failures >= FAILURES_BEFORE_RECONNECT) {
      await update(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = 'unreachable', failures = $2, last_error = $3, updated_at = now() WHERE id = $1`,
        [failures, `MARSA could not reach the mail server ${failures} times in a row. Check the server details, then press Try again.`]);
      await withTenant(db, tenantId, (tx) => audit(tx, { actor: WORKER_ACTOR, action: 'mailbox.reconnect_needed', entity: 'mailbox', entityId: mailboxId, data: { reason: 'unreachable', failures } }));
      return { ...res, stoppedBy: 'reconnect' };
    }
    const minutes = backoffMinutes(failures);
    await update(`UPDATE mailbox SET failures = $2, backoff_until = $3::timestamptz + make_interval(mins => $4), last_error = $5, updated_at = now() WHERE id = $1`,
      [failures, now, minutes, `Could not read mail (attempt ${failures}); trying again in ${minutes} min.`]);
    return { ...res, stoppedBy: 'error' };
  } finally {
    await c?.logout();
  }
  return res;
}

/** Recent INBOX mail that matched nothing: read live, never stored (only hashes are kept). */
export async function unmatchedImap(deps: Deps, tenantId: string, mailboxId: string, days = 14, max = 50, opts: ImapOptions = {}) {
  const mb = await loadImap(deps, tenantId, mailboxId);
  const hashes = new Set(await withTenant(deps.db, tenantId, async (tx) =>
    (await tx.query(`SELECT message_id_hash FROM mail_unmatched WHERE mailbox_id = $1`, [mailboxId])).rows.map((r) => r.message_id_hash)));
  const since = new Date(Date.now() - days * 86_400_000);
  return withImap(imapEndpoint(mb), imapLogin(mb), opts, async (c) => {
    const box = await c.examine(INBOX);
    const out = [];
    const recent = (await metas(c, await c.searchUids({ since: new Date(since.getTime() - 86_400_000) }))).filter((m) => m.internalDate && m.internalDate >= since && (m.size ?? 0) <= MAX_MESSAGE_BYTES).slice(-max);
    for (const m of recent.reverse()) {
      const raw = await body(c, m.uid);
      if (!raw) continue;
      const mail = await parseEml(raw);
      if (hashes.has(hashMessageId(messageKey(mail)))) out.push({ provider_id: `${box.uidValidity}:${m.uid}`, subject: mail.subject, from: mail.from, date: mail.date?.toISOString() ?? null, attachments: mail.attachments.length });
    }
    return out;
  });
}

/** Every recent mail in the inbox, parsed, oldest first: for a one-off re-read (a backfill). Read-only: no cursor moves, nothing is stored. */
export async function recentImap(deps: Deps, tenantId: string, mailboxId: string, days: number, max: number, each: (mail: ParsedMail) => Promise<void>, opts: ImapOptions = {}): Promise<number> {
  const mb = await loadImap(deps, tenantId, mailboxId);
  const since = new Date(Date.now() - days * 86_400_000);
  return withImap(imapEndpoint(mb), imapLogin(mb), opts, async (c) => {
    await c.examine(INBOX);
    const recent = (await metas(c, await c.searchUids({ since: new Date(since.getTime() - 86_400_000) }))).filter((m) => m.internalDate && m.internalDate >= since && (m.size ?? 0) <= MAX_MESSAGE_BYTES).slice(-max);
    let n = 0;
    for (const m of recent) { const raw = await body(c, m.uid); if (!raw) continue; await each(await parseEml(raw)); n++; }
    return n;
  });
}

/** One mail by its provider id "<UIDVALIDITY>:<UID>", read-only. Null when the id no longer points at a mail (the folder was rebuilt, or the mail was removed). */
export async function fetchImapByProviderId(deps: Deps, tenantId: string, mailboxId: string, providerId: string, opts: ImapOptions = {}) {
  const mb = await loadImap(deps, tenantId, mailboxId);
  const [validity, uidText] = providerId.split(':');
  const uid = Number(uidText);
  if (!validity || !Number.isInteger(uid) || uid < 1) return null;
  const raw = await withImap(imapEndpoint(mb), imapLogin(mb), opts, async (c) => {
    const box = await c.examine(INBOX);
    return box.uidValidity === validity ? body(c, uid) : null;
  });
  return raw ? parseEml(raw) : null;
}

/** A person links one unmatched mail to a shipment (rule 3). provider_id is "<UIDVALIDITY>:<UID>". */
export async function linkUnmatchedImap(deps: Deps, tenantId: string, mailboxId: string, providerId: string, shipmentId: string, actor: string, opts: ImapOptions = {}) {
  const mb = await loadImap(deps, tenantId, mailboxId);
  const [validity, uidText] = providerId.split(':');
  const uid = Number(uidText);
  if (!validity || !Number.isInteger(uid) || uid < 1) throw new Error('mail not found');
  const raw = await withImap(imapEndpoint(mb), imapLogin(mb), opts, async (c) => {
    const box = await c.examine(INBOX);
    if (box.uidValidity !== validity) throw new Error('mail not found');
    return body(c, uid);
  });
  if (!raw) throw new Error('mail not found');
  const mail = await parseEml(raw);
  return withoutViewer(() => ingestMail(deps, mail, {
    tenantId, actor, source: 'imap', mailboxId, mailboxOwnerId: mb.user_id, providerId, threadKey: null, manualShipmentId: shipmentId,
  }));
}

/** Disconnect: the stored password is deleted. The app password itself is revoked in the mail provider's settings. */
export async function disconnectImap(deps: Deps, tenantId: string, mailboxId: string, actor: string) {
  return withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => {
    const mb = await loadMailbox(tx, mailboxId);
    if (!mb) return false;
    await tx.query(`UPDATE mailbox SET status = 'disconnected', password_ciphertext = NULL, send_allowed = false, updated_at = now() WHERE id = $1`, [mailboxId]);
    await audit(tx, { actor, action: 'mailbox.disconnected', entity: 'mailbox', entityId: mailboxId, data: { address: mb.address, provider: 'imap' } });
    return true;
  }));
}
