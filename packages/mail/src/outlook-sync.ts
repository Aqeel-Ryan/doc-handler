import { withoutViewer, withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { decryptTokens, encryptTokens, ReconnectNeeded, type Tokens } from './google.ts';
import { MailboxConflict } from './imap-sync.ts';
import { attachmentFilter, findLinks, ingestMail, messageKey } from './ingest.ts';
import { backoffMinutes, readGate } from './mailbox-core.ts';
import { clearLiveCache } from './live-cache.ts';
import { Outlook, type MicrosoftConfig, type OutlookMessageRef } from './microsoft.ts';
import { hashMessageId, normaliseAddress, parseEml } from './parse.ts';
import { loadMailbox, WORKER_ACTOR, type MailboxRow, type Preview, type SyncHooks, type SyncResult } from './sync.ts';

/**
 * Outlook / Microsoft 365 mailboxes through Microsoft Graph: connect, dry run, sync, Unmatched, disconnect.
 * Same rules as Google and IMAP (connector.ts): read only, nothing about mail stored before Start, never
 * before the window the person chose, the daily attachment cap, back-off, "Reconnect needed".
 *
 * Cursor: Graph has no mailbox-wide change feed (delta works per folder), so the cursor is the arrival
 * time of the newest mail read plus the ids read at exactly that time ({"at": ISO, "ids": [...]}). The
 * next read asks for mail at or after `at` and skips those ids, so a mail is never read twice and never
 * missed at a shared second. cursor_validity holds the mailbox address (a change means read again from
 * the window start; ingestion is idempotent either way).
 */

interface Cursor { at: string; ids: string[] }

const readCursor = (s: string | null): Cursor | null => {
  if (!s) return null;
  try {
    const c = JSON.parse(s) as Cursor;
    return typeof c.at === 'string' && Array.isArray(c.ids) ? c : null;
  } catch {
    return null;
  }
};

/** An Outlook client whose refreshed tokens are saved (encrypted) on the mailbox. */
export function outlookFor(db: Db, cfg: MicrosoftConfig, mb: MailboxRow): Outlook {
  if (!mb.token_ciphertext) throw new ReconnectNeeded('no stored token');
  return new Outlook(cfg, decryptTokens(mb.token_ciphertext), async (t) => {
    await withTenant(db, mb.tenant_id, (tx) => tx.query(`UPDATE mailbox SET token_ciphertext = $2, updated_at = now() WHERE id = $1`, [mb.id, encryptTokens(t)]));
  }, `${mb.tenant_id}:${mb.id}`);
}

export interface MicrosoftConnectInput { tenantId: string; userId: string; actor: string; tokens: Tokens; purpose?: 'read' | 'send' }

/**
 * After Microsoft's sign-in page. One mailbox per person; a reconnect of the same address replaces the
 * token. The person's own email becomes verified when the mailbox shows the same address.
 */
export async function connectOutlookMailbox(deps: Deps, cfg: MicrosoftConfig, a: MicrosoftConnectInput) {
  const address = normaliseAddress(await new Outlook(cfg, a.tokens, async () => {}).address());
  if (!address) throw new Error('Microsoft did not return a mailbox address');
  const scopes = a.tokens.scope.split(/\s+/).filter(Boolean);
  // Sending is allowed exactly when the token we hold carries Mail.Send (a later read-only reconnect takes it away again).
  const sendGranted = scopes.includes('https://graph.microsoft.com/Mail.Send');
  return withoutViewer(() => withTenant(deps.db, a.tenantId, async (tx) => {
    const existing = (await tx.query(
      `SELECT id, provider, address FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [a.userId])).rows[0];
    if (existing && existing.provider !== 'microsoft') throw new MailboxConflict('Disconnect your other mailbox first (Account → Your email).');
    let id: string;
    if (existing && existing.address === address) {
      id = existing.id;
      await tx.query(
        `UPDATE mailbox SET status = 'connected', token_ciphertext = $2, scopes = $3, send_allowed = $4, failures = 0, backoff_until = NULL, last_error = NULL, updated_at = now() WHERE id = $1`,
        [id, encryptTokens(a.tokens), scopes, sendGranted]);
    } else {
      if (existing) await tx.query(`UPDATE mailbox SET status = 'disconnected', token_ciphertext = NULL, updated_at = now() WHERE id = $1`, [existing.id]);
      id = (await tx.query(
        `INSERT INTO mailbox (tenant_id, user_id, provider, address, token_ciphertext, scopes, send_allowed) VALUES (app_current_tenant(), $1, 'microsoft', $2, $3, $4, $5) RETURNING id`,
        [a.userId, address, encryptTokens(a.tokens), scopes, sendGranted])).rows[0].id;
      await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
    }
    const verified = await tx.query(`UPDATE app_user SET email_verified_at = now() WHERE id = $1 AND email = $2 AND email_verified_at IS NULL RETURNING id`, [a.userId, address]);
    await audit(tx, { actor: a.actor, action: a.purpose === 'send' && sendGranted ? 'mailbox.send_allowed' : 'mailbox.connected', entity: 'mailbox', entityId: id, data: { address, provider: 'microsoft', email_verified: !!verified.rowCount } });
    return { id, address };
  }));
}

async function load(deps: Deps, tenantId: string, mailboxId: string) {
  const mb = await withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  if (!mb) throw new Error('mailbox not found');
  return mb;
}

/** Dry run: reads recent mail, works out what would link, STORES NOTHING about the mail. */
export async function previewOutlook(deps: Deps, cfg: MicrosoftConfig, tenantId: string, mailboxId: string, days = 14, max = 200): Promise<Preview> {
  const mb = await load(deps, tenantId, mailboxId);
  const o = outlookFor(deps.db, cfg, mb);
  const refs = await o.listSince(new Date(Date.now() - days * 86_400_000), max);
  const byShipment = new Map<string, number>();
  const examples: Preview['examples'] = [];
  let matched = 0;
  for (const ref of refs) {
    const m = await parseEml((await o.message(ref.id)).raw);
    const links = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => findLinks(tx, m)));
    if (!links.length) continue;
    matched++;
    for (const l of links) byShipment.set(l.shipmentId, (byShipment.get(l.shipmentId) ?? 0) + 1);
    if (examples.length < 5) examples.push({ subject: m.subject, from: m.from, date: m.date?.toISOString() ?? null, reference: links[0]!.ref, rule: links[0]!.rule });
  }
  const names = await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) =>
    new Map((await tx.query(`SELECT id, reference FROM shipment WHERE id = ANY($1)`, [[...byShipment.keys()]])).rows.map((r) => [r.id, r.reference]))));
  return {
    examined: refs.length, matched, days, examples,
    shipments: [...byShipment].map(([id, mails]) => ({ id, reference: names.get(id) ?? '', mails })).sort((a, b) => b.mails - a.mails),
  };
}

/**
 * Reads new mail for one mailbox, oldest first, from the cursor (or the window start). Stops before a mail
 * whose attachments would pass the daily cap, so nothing is dropped: it continues tomorrow. Errors back off
 * (1, 2, 4 … 60 minutes). A revoked or expired grant, or withdrawn mail access, sets "Reconnect needed".
 */
export async function syncOutlook(deps: Deps, cfg: MicrosoftConfig, tenantId: string, mailboxId: string, now = new Date(), hooks: SyncHooks = {}): Promise<SyncResult> {
  const res: SyncResult = { processed: 0, linked: 0, attachmentsAdded: 0, stoppedBy: null };
  const db = deps.db;
  const update = (sql: string, args: unknown[]) => withTenant(db, tenantId, (tx) => tx.query(sql, [mailboxId, ...args]));
  const mb = await withTenant(db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  const gate = readGate(mb, now);
  if (gate || !mb) return { ...res, stoppedBy: gate ?? 'not_active' };
  const today = now.toISOString().slice(0, 10);
  let used = mb.daily_day === today ? mb.daily_count : 0;
  const windowStart = new Date(mb.window_start ?? now);

  try {
    const o = outlookFor(db, cfg, mb);
    const address = (await o.address()).toLowerCase();
    let cursor = mb.cursor_validity && mb.cursor_validity !== address ? null : readCursor(mb.cursor);
    const since = cursor && new Date(cursor.at) > windowStart ? new Date(cursor.at) : windowStart;
    const seen = new Set(cursor?.ids ?? []);
    const batch: OutlookMessageRef[] = (await o.listSince(since)).filter((r) => !(cursor && r.receivedAt.toISOString() === cursor.at && seen.has(r.id)));

    for (const ref of batch) {
      if (ref.receivedAt < windowStart) continue; // never before the window the person chose
      const msg = await o.message(ref.id);
      const mail = await parseEml(msg.raw);
      const wanted = mail.attachments.filter((a) => !attachmentFilter(a)).length;
      if (wanted && used + wanted > mb.daily_cap) { res.stoppedBy = 'cap'; break; }
      if ((await hooks.beforeIngest?.(tenantId, mb, mail, msg.conversationId, ref.id)) === 'hold') { res.stoppedBy = 'cap'; break; }
      const r = await withoutViewer(() => ingestMail(deps, mail, {
        tenantId, actor: WORKER_ACTOR, source: 'microsoft', mailboxId: mb.id, mailboxOwnerId: mb.user_id, providerId: ref.id, threadKey: msg.conversationId,
      }));
      const added = r.attachments.filter((a) => a.outcome === 'added').length;
      used += added;
      res.processed++;
      res.attachmentsAdded += added;
      res.linked += r.linked.length ? 1 : 0;
      // advance the cursor after each mail, so a failure later in the batch resumes here
      const at = ref.receivedAt.toISOString();
      cursor = { at, ids: cursor?.at === at ? [...cursor.ids, ref.id] : [ref.id] };
      await update(`UPDATE mailbox SET cursor = $2, cursor_validity = $3, daily_count = $4, daily_date = $5 WHERE id = $1`, [JSON.stringify(cursor), address, used, today]);
    }
    await update(
      `UPDATE mailbox SET cursor_validity = $2, daily_count = $3, daily_date = $4, failures = 0, backoff_until = NULL, last_error = $5, last_sync_at = $6, updated_at = now() WHERE id = $1`,
      [address, used, today, res.stoppedBy === 'cap' ? 'Daily attachment limit reached; continues tomorrow.' : null, now]);
  } catch (e) {
    if (e instanceof ReconnectNeeded) {
      await update(`UPDATE mailbox SET status = 'reconnect_needed', last_error = 'Microsoft asked to sign in again.', updated_at = now() WHERE id = $1`, []);
      await withTenant(db, tenantId, (tx) => audit(tx, { actor: WORKER_ACTOR, action: 'mailbox.reconnect_needed', entity: 'mailbox', entityId: mailboxId }));
      return { ...res, stoppedBy: 'reconnect' };
    }
    if (process.env.MAIL_DEBUG === '1') console.error(`[mail] ${mailboxId}: ${(e as Error).stack}`);
    const failures = mb.failures + 1;
    const minutes = backoffMinutes(failures);
    // The message is generic on purpose: provider errors can echo request details.
    await update(`UPDATE mailbox SET failures = $2, backoff_until = $3::timestamptz + make_interval(mins => $4), last_error = $5, updated_at = now() WHERE id = $1`,
      [failures, now, minutes, `Could not read mail (attempt ${failures}); trying again in ${minutes} min.`]);
    return { ...res, stoppedBy: 'error' };
  }
  return res;
}

/** Recent mail in the person's own mailbox that matched nothing: shown live, never stored (only hashes are kept). */
export async function unmatchedOutlook(deps: Deps, cfg: MicrosoftConfig, tenantId: string, mailboxId: string, days = 14, max = 50) {
  const mb = await withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  if (!mb) return [];
  const o = outlookFor(deps.db, cfg, mb);
  const hashes = new Set(await withTenant(deps.db, tenantId, async (tx) =>
    (await tx.query(`SELECT message_id_hash FROM mail_unmatched WHERE mailbox_id = $1`, [mailboxId])).rows.map((r) => r.message_id_hash)));
  const out = [];
  // newest first, as the list is shown
  for (const ref of (await o.listSince(new Date(Date.now() - days * 86_400_000))).reverse().slice(0, max)) {
    const m = await parseEml((await o.message(ref.id)).raw);
    if (hashes.has(hashMessageId(messageKey(m)))) out.push({ provider_id: ref.id, subject: m.subject, from: m.from, date: m.date?.toISOString() ?? null, attachments: m.attachments.length });
  }
  return out;
}

/** A person links one unmatched mail to a shipment (rule 3). */
export async function linkUnmatchedOutlook(deps: Deps, cfg: MicrosoftConfig, tenantId: string, mailboxId: string, providerId: string, shipmentId: string, actor: string) {
  const mb = await load(deps, tenantId, mailboxId);
  const msg = await outlookFor(deps.db, cfg, mb).message(providerId);
  const mail = await parseEml(msg.raw);
  return withoutViewer(() => ingestMail(deps, mail, {
    tenantId, actor, source: 'microsoft', mailboxId, mailboxOwnerId: mb.user_id, providerId, threadKey: msg.conversationId, manualShipmentId: shipmentId,
  }));
}

/**
 * Deletes the stored tokens. Microsoft has no endpoint that revokes one app's refresh token for a person,
 * so the person removes MARSA's access themselves in their Microsoft account (the UI says where).
 */
export async function disconnectOutlook(deps: Deps, tenantId: string, mailboxId: string, actor: string) {
  const done = await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => {
    const mb = await loadMailbox(tx, mailboxId);
    if (!mb) return false;
    await tx.query(`UPDATE mailbox SET status = 'disconnected', token_ciphertext = NULL, send_allowed = false, updated_at = now() WHERE id = $1`, [mailboxId]);
    await audit(tx, { actor, action: 'mailbox.disconnected', entity: 'mailbox', entityId: mailboxId, data: { address: mb.address, provider: 'microsoft' } });
    return true;
  }));
  clearLiveCache(tenantId, mailboxId);   // nothing of this mailbox stays in the Inbox's short-lived memory (D-68)
  return done;
}
