import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';

/**
 * Rules every mailbox connector shares: when reading may run, how errors back off, the pause switch, and which mailbox fields may leave
 * the server. Secrets (token_ciphertext, password_ciphertext) are never in PUBLIC_MAILBOX_FIELDS.
 */

export const MAX_BACKOFF_MINUTES = 60;

/** Columns safe to return to the browser. */
export const PUBLIC_MAILBOX_FIELDS = `id, user_id, kind, provider, address, status, status_reason, sync_state, paused, window_start, last_sync_at, last_error, daily_cap, daily_count, daily_date,
  send_allowed, send_paused, hourly_send_cap, connected_at, backoff_until, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username,
  preset, save_sent_copy, sent_folder`;

/** The whole mailbox row, secrets included. Only server code that needs to connect to the provider reads it. */
export interface MailboxRow {
  id: string; tenant_id: string; user_id: string; kind: 'personal' | 'common'; provider: 'google' | 'microsoft' | 'imap' | 'sample'; address: string; status: string; status_reason: string | null;
  token_ciphertext: string | null; scopes: string[];
  /** What the mailbox was connected with: 'read', or 'manage' (also mark read or unread, flag, archive, when the person asks). The common mailbox is always 'read'. */
  mail_tier: 'read' | 'manage';
  sync_state: 'preview' | 'active'; paused: boolean; window_start: Date | null; cursor: string | null; cursor_validity: string | null;
  daily_cap: number; daily_count: number; daily_date: Date | string | null; backoff_until: Date | null; failures: number;
  send_allowed: boolean; send_paused: boolean; hourly_send_cap: number;
}

export interface GateRow { status: string; sync_state: string; paused: boolean; backoff_until: Date | null }
export type GateStop = 'not_active' | 'paused' | 'backoff';

/** Why reading must not run now, or null. */
export function readGate(mb: GateRow | null, now: Date): GateStop | null {
  if (!mb || mb.status !== 'connected' || mb.sync_state !== 'active') return 'not_active';
  if (mb.paused) return 'paused';
  if (mb.backoff_until && new Date(mb.backoff_until) > now) return 'backoff';
  return null;
}

/** 1, 2, 4 ... 60 minutes after the 1st, 2nd, 3rd ... failure in a row. */
export function backoffMinutes(failures: number): number {
  return Math.min(2 ** (failures - 1), MAX_BACKOFF_MINUTES);
}

export async function loadMailbox(tx: Tx, id: string): Promise<MailboxRow | null> {
  return (await tx.query(`SELECT * FROM mailbox WHERE id = $1`, [id])).rows[0] ?? null;
}

export async function publicMailbox(tx: Tx, id: string) {
  return (await tx.query(`SELECT ${PUBLIC_MAILBOX_FIELDS} FROM mailbox WHERE id = $1`, [id])).rows[0] ?? null;
}

/** The pause switch for reading. Audited. Who may press it is decided by the caller (mailboxes.ts pauseMailbox). */
export async function setPaused(tx: Tx, mailboxId: string, paused: boolean, actor: string): Promise<void> {
  await tx.query(`UPDATE mailbox SET paused = $2, paused_by = CASE WHEN $2 THEN $3 END, updated_at = now() WHERE id = $1`, [mailboxId, paused, actor]);
  await audit(tx, { actor, action: paused ? 'mailbox.paused' : 'mailbox.resumed', entity: 'mailbox', entityId: mailboxId });
}
