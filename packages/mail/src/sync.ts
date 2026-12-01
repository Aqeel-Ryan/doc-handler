import { withoutViewer, withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import {
  decryptTokens, encryptTokens, Gmail, HistoryExpired, ReconnectNeeded, revokeToken, type GoogleConfig, type Tokens,
} from './google.ts';
import { attachmentFilter, findLinks, ingestMail, messageKey } from './ingest.ts';
import { backoffMinutes, readGate } from './mailbox-core.ts';
import { clearLiveCache } from './live-cache.ts';
import { hashMessageId, normaliseAddress, parseEml } from './parse.ts';

/**
 * Connected mailboxes: connect, dry run, start, sync. Read-only: nothing is written to the mailbox.
 * Nothing about mail is stored until the person presses Start. The worker runs syncAll() on a timer.
 */

export const WORKER_ACTOR = 'service:mail-worker';
export { MAX_BACKOFF_MINUTES } from './mailbox-core.ts';
const SKIP_LABELS = new Set(['DRAFT', 'SPAM', 'TRASH', 'CHAT']);

export interface MailboxRow {
  id: string; tenant_id: string; user_id: string; provider?: string; address: string; status: string; token_ciphertext: string | null; scopes: string[];
  sync_state: 'preview' | 'active'; paused: boolean; window_start: Date | null; cursor: string | null; cursor_validity: string | null;
  daily_cap: number; daily_count: number; daily_day: string | null; backoff_until: Date | null; failures: number;
  send_allowed: boolean; send_paused: boolean; hourly_send_cap: number;
}

export async function loadMailbox(tx: Tx, id: string): Promise<MailboxRow | null> {
  return (await tx.query(`SELECT *, to_char(daily_date, 'YYYY-MM-DD') AS daily_day FROM mailbox WHERE id = $1`, [id])).rows[0] ?? null;
}

/** A Gmail client whose refreshed tokens are saved (encrypted) on the mailbox. */
export function gmailFor(db: Db, cfg: GoogleConfig, mb: MailboxRow): Gmail {
  if (!mb.token_ciphertext) throw new ReconnectNeeded('no stored token');
  return new Gmail(cfg, decryptTokens(mb.token_ciphertext), async (t) => {
    await withTenant(db, mb.tenant_id, (tx) => tx.query(`UPDATE mailbox SET token_ciphertext = $2, updated_at = now() WHERE id = $1`, [mb.id, encryptTokens(t)]));
  });
}

/**
 * After Google's consent page. One mailbox per person and provider; a reconnect replaces the token.
 * The person's own email becomes verified when the mailbox shows the same address.
 */
export async function connectMailbox(deps: Deps, cfg: GoogleConfig, a: { tenantId: string; userId: string; actor: string; tokens: Tokens; purpose: 'read' | 'send' }) {
  const probe = new Gmail(cfg, a.tokens, async () => {});
  const address = normaliseAddress((await probe.profile()).emailAddress);
  if (!address) throw new Error('Google did not return a mailbox address');
  const scopes = a.tokens.scope.split(/\s+/).filter(Boolean);
  return withoutViewer(() => withTenant(deps.db, a.tenantId, async (tx) => {
    const existing = (await tx.query(`SELECT id, address FROM mailbox WHERE user_id = $1 AND provider = 'google' AND status <> 'disconnected'`, [a.userId])).rows[0];
    let id: string;
    if (existing && existing.address === address) {
      id = existing.id;
      await tx.query(
        `UPDATE mailbox SET status = 'connected', token_ciphertext = $2, scopes = $3, send_allowed = send_allowed OR $4, failures = 0, backoff_until = NULL, last_error = NULL, updated_at = now() WHERE id = $1`,
        [id, encryptTokens(a.tokens), scopes, a.purpose === 'send' && scopes.includes('https://www.googleapis.com/auth/gmail.send')]);
    } else {
      if (existing) await tx.query(`UPDATE mailbox SET status = 'disconnected', token_ciphertext = NULL, updated_at = now() WHERE id = $1`, [existing.id]);
      id = (await tx.query(
        `INSERT INTO mailbox (tenant_id, user_id, provider, address, token_ciphertext, scopes) VALUES (app_current_tenant(), $1, 'google', $2, $3, $4) RETURNING id`,
        [a.userId, address, encryptTokens(a.tokens), scopes])).rows[0].id;
      await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
    }
    const verified = await tx.query(`UPDATE app_user SET email_verified_at = now() WHERE id = $1 AND email = $2 AND email_verified_at IS NULL RETURNING id`, [a.userId, address]);
    await audit(tx, { actor: a.actor, action: a.purpose === 'send' ? 'mailbox.send_allowed' : 'mailbox.connected', entity: 'mailbox', entityId: id, data: { address, email_verified: !!verified.rowCount } });
    return { id, address };
  }));
}

export interface Preview {
  examined: number; matched: number; days: number;
  shipments: Array<{ id: string; reference: string; mails: number }>;
  examples: Array<{ subject: string; from: string | null; date: string | null; reference: string | null; rule: string }>;
}

/** Dry run: reads recent mail, works out what would link, STORES NOTHING about the mail. */
export async function previewMailbox(deps: Deps, cfg: GoogleConfig, tenantId: string, mailboxId: string, days = 14, max = 200): Promise<Preview> {
  const mb = await withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  if (!mb) throw new Error('mailbox not found');
  const g = gmailFor(deps.db, cfg, mb);
  const ids = await g.listSince(new Date(Date.now() - days * 86_400_000), max);
  const byShipment = new Map<string, number>();
  const examples: Preview['examples'] = [];
  let matched = 0;
  for (const ref of ids) {
    const m = await parseEml((await g.raw(ref.id)).raw);
    const links = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => findLinks(tx, m)));
    if (!links.length) continue;
    matched++;
    for (const l of links) byShipment.set(l.shipmentId, (byShipment.get(l.shipmentId) ?? 0) + 1);
    if (examples.length < 5) examples.push({ subject: m.subject, from: m.from, date: m.date?.toISOString() ?? null, reference: links[0]!.ref, rule: links[0]!.rule });
  }
  const refs = await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) =>
    new Map((await tx.query(`SELECT id, reference FROM shipment WHERE id = ANY($1)`, [[...byShipment.keys()]])).rows.map((r) => [r.id, r.reference]))));
  return {
    examined: ids.length, matched, days, examples,
    shipments: [...byShipment].map(([id, mails]) => ({ id, reference: refs.get(id) ?? '', mails })).sort((a, b) => b.mails - a.mails),
  };
}

/** Start reading: from now on, or from N days back if the person chose that at the preview. */
export async function startMailbox(deps: Deps, tenantId: string, mailboxId: string, includeDays: 0 | 14, actor: string) {
  return withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => {
    const r = await tx.query(
      `UPDATE mailbox SET sync_state = 'active', window_start = now() - make_interval(days => $2), cursor = NULL, updated_at = now()
       WHERE id = $1 AND sync_state = 'preview' RETURNING id`, [mailboxId, includeDays]);
    if (r.rowCount) await audit(tx, { actor, action: 'mailbox.started', entity: 'mailbox', entityId: mailboxId, data: { include_days: includeDays } });
    return !!r.rowCount;
  }));
}

export async function disconnectMailbox(deps: Deps, cfg: GoogleConfig | null, tenantId: string, mailboxId: string, actor: string) {
  const done = await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => {
    const mb = await loadMailbox(tx, mailboxId);
    if (!mb) return false;
    if (cfg && mb.token_ciphertext) {
      const t = decryptTokens(mb.token_ciphertext);
      await revokeToken(cfg, t.refresh_token ?? t.access_token);
    }
    await tx.query(`UPDATE mailbox SET status = 'disconnected', token_ciphertext = NULL, send_allowed = false, updated_at = now() WHERE id = $1`, [mailboxId]);
    await audit(tx, { actor, action: 'mailbox.disconnected', entity: 'mailbox', entityId: mailboxId, data: { address: mb.address } });
    return true;
  }));
  clearLiveCache(tenantId, mailboxId);   // nothing of this mailbox stays in the Inbox's short-lived memory (D-68)
  return done;
}

export interface SyncResult { processed: number; linked: number; attachmentsAdded: number; stoppedBy: null | 'paused' | 'backoff' | 'cap' | 'reconnect' | 'error' | 'not_active' }

/**
 * Reads new mail for one mailbox. Resumes from the stored cursor (Gmail history id); if that cursor is
 * too old, or the mailbox behind the token changed, it starts again from the window start (idempotent).
 * Stops before a mail whose attachments would pass the daily cap, so nothing is dropped: it continues
 * tomorrow. Errors back off (1, 2, 4 … 60 minutes). A revoked or expired grant sets "Reconnect needed".
 */
export async function syncMailbox(deps: Deps, cfg: GoogleConfig, tenantId: string, mailboxId: string, now = new Date(), hooks: SyncHooks = {}): Promise<SyncResult> {
  const res: SyncResult = { processed: 0, linked: 0, attachmentsAdded: 0, stoppedBy: null };
  const db = deps.db;
  const update = (sql: string, args: unknown[]) => withTenant(db, tenantId, (tx) => tx.query(sql, [mailboxId, ...args]));
  const mb = await withTenant(db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  const gate = readGate(mb, now);
  if (gate || !mb) return { ...res, stoppedBy: gate ?? 'not_active' };
  const today = now.toISOString().slice(0, 10);
  let used = mb.daily_day === today ? mb.daily_count : 0;

  try {
    const g = gmailFor(db, cfg, mb);
    const profile = await g.profile();
    let cursor = mb.cursor;
    if (mb.cursor_validity && mb.cursor_validity !== profile.emailAddress.toLowerCase()) cursor = null;

    let batch: Array<{ id: string; threadId: string; historyId?: string; labelIds?: string[] }>;
    let endCursor: string;
    if (cursor) {
      try {
        const h = await g.historySince(cursor);
        batch = h.messages;
        endCursor = h.historyId;
      } catch (e) {
        if (!(e instanceof HistoryExpired)) throw e;
        cursor = null;
        batch = []; endCursor = profile.historyId;
      }
    } else {
      batch = []; endCursor = profile.historyId;
    }
    if (!cursor) batch = (await g.listSince(new Date(mb.window_start ?? now))).reverse(); // oldest first

    for (const ref of batch) {
      if (ref.labelIds?.some((l) => SKIP_LABELS.has(l))) continue;
      const msg = await g.raw(ref.id);
      if (new Date(mb.window_start ?? 0) > msg.internalDate) continue; // never before the window the person chose
      const mail = await parseEml(msg.raw);
      const wanted = mail.attachments.filter((a) => !attachmentFilter(a)).length;
      if (wanted && used + wanted > mb.daily_cap) { res.stoppedBy = 'cap'; break; }
      // A request the plan holds is not read: stop here (the cursor stays), and it is read on a later pass once the cap allows.
      if ((await hooks.beforeIngest?.(tenantId, mb, mail, msg.threadId, ref.id)) === 'hold') { res.stoppedBy = 'cap'; break; }
      const r = await withoutViewer(() => ingestMail(deps, mail, {
        tenantId, actor: WORKER_ACTOR, source: 'google', mailboxId: mb.id, mailboxOwnerId: mb.user_id, providerId: ref.id, threadKey: msg.threadId,
      }));
      const added = r.attachments.filter((a) => a.outcome === 'added').length;
      used += added;
      res.processed++;
      res.attachmentsAdded += added;
      res.linked += r.linked.length ? 1 : 0;
      if (cursor && ref.historyId) await update(`UPDATE mailbox SET cursor = $2, daily_count = $3, daily_date = $4 WHERE id = $1`, [ref.historyId, used, today]);
    }
    const done = res.stoppedBy !== 'cap';
    await update(
      `UPDATE mailbox SET cursor = CASE WHEN $2 THEN $3 ELSE cursor END, cursor_validity = $4, daily_count = $5, daily_date = $6,
         failures = 0, backoff_until = NULL, last_error = $7, last_sync_at = $8, updated_at = now() WHERE id = $1`,
      [done, endCursor, profile.emailAddress.toLowerCase(), used, today, res.stoppedBy === 'cap' ? 'Daily attachment limit reached; continues tomorrow.' : null, now]);
  } catch (e) {
    if (e instanceof ReconnectNeeded) {
      await update(`UPDATE mailbox SET status = 'reconnect_needed', last_error = 'Google asked to sign in again.', updated_at = now() WHERE id = $1`, []);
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

/** Called by the mail worker on a timer: every registered mailbox, each inside its own tenant. */
export async function syncAll(deps: Deps, cfg: GoogleConfig, hooks: SyncHooks = {}) {
  const rows = (await deps.db.query(`SELECT mailbox_id, tenant_id FROM mailbox_registry`)).rows;
  const out = [];
  for (const r of rows) out.push({ mailbox: r.mailbox_id as string, ...(await syncMailbox(deps, cfg, r.tenant_id, r.mailbox_id, new Date(), hooks)) });
  return out;
}

/** Reply detection (sending) plugs in here without the read path knowing about sending. */
export interface SyncHooks {
  /** `providerId`: the provider's own id for the message, so a later read can fetch it directly. */
  beforeIngest?: (tenantId: string, mb: MailboxRow, mail: Awaited<ReturnType<typeof parseEml>>, threadId: string | null, providerId?: string | null) => Promise<void | 'hold'>;
}

/** Recent mail in the person's own mailbox that matched nothing: shown live, never stored (only hashes are kept). */
export async function unmatchedMail(deps: Deps, cfg: GoogleConfig, tenantId: string, mailboxId: string, days = 14, max = 50) {
  const mb = await withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  if (!mb) return [];
  const g = gmailFor(deps.db, cfg, mb);
  const hashes = new Set(await withTenant(deps.db, tenantId, async (tx) =>
    (await tx.query(`SELECT message_id_hash FROM mail_unmatched WHERE mailbox_id = $1`, [mailboxId])).rows.map((r) => r.message_id_hash)));
  const out = [];
  for (const ref of await g.listSince(new Date(Date.now() - days * 86_400_000), max)) {
    const m = await parseEml((await g.raw(ref.id)).raw);
    if (hashes.has(hashMessageId(messageKey(m)))) out.push({ provider_id: ref.id, subject: m.subject, from: m.from, date: m.date?.toISOString() ?? null, attachments: m.attachments.length });
  }
  return out;
}

/** A person links one unmatched mail to a shipment (rule 3). */
export async function linkUnmatched(deps: Deps, cfg: GoogleConfig, tenantId: string, mailboxId: string, providerId: string, shipmentId: string, actor: string) {
  const mb = await withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId));
  if (!mb) throw new Error('mailbox not found');
  const msg = await gmailFor(deps.db, cfg, mb).raw(providerId);
  const mail = await parseEml(msg.raw);
  return withoutViewer(() => ingestMail(deps, mail, {
    tenantId, actor, source: 'google', mailboxId, mailboxOwnerId: mb.user_id, providerId, threadKey: msg.threadId, manualShipmentId: shipmentId,
  }));
}
