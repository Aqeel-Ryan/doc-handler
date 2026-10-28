import { withoutViewer, withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';

/**
 * Rules every mailbox connector shares (Google, IMAP, and Outlook later): when reading may run, how
 * errors back off, the pause switch, and which mailbox fields may leave the server. Secrets
 * (token_ciphertext, password_ciphertext) are never in PUBLIC_MAILBOX_FIELDS.
 */

export const MAX_BACKOFF_MINUTES = 60;

/** Columns safe to return to the browser. */
export const PUBLIC_MAILBOX_FIELDS = `id, user_id, provider, address, status, sync_state, paused, window_start, last_sync_at, last_error, daily_cap, daily_count, daily_date,
  send_allowed, send_paused, hourly_send_cap, connected_at, backoff_until, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username,
  preset, save_sent_copy, sent_folder, status_reason`;

export interface GateRow { status: string; sync_state: string; paused: boolean; backoff_until: Date | null }
export type GateStop = 'not_active' | 'paused' | 'backoff';

/** Why reading must not run now, or null. */
export function readGate(mb: GateRow | null, now: Date): GateStop | null {
  if (!mb || mb.status !== 'connected' || mb.sync_state !== 'active') return 'not_active';
  if (mb.paused) return 'paused';
  if (mb.backoff_until && new Date(mb.backoff_until) > now) return 'backoff';
  return null;
}

/** 1, 2, 4 … 60 minutes after the 1st, 2nd, 3rd … failure in a row. */
export function backoffMinutes(failures: number): number {
  return Math.min(2 ** (failures - 1), MAX_BACKOFF_MINUTES);
}

export async function publicMailbox(tx: Tx, id: string) {
  return (await tx.query(`SELECT ${PUBLIC_MAILBOX_FIELDS} FROM mailbox WHERE id = $1`, [id])).rows[0] ?? null;
}

/** The pause switch for reading. Audited. */
export async function pauseMailbox(deps: Deps, tenantId: string, mailboxId: string, paused: boolean, actor: string): Promise<void> {
  await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(`UPDATE mailbox SET paused = $2, paused_by = CASE WHEN $2 THEN $3 END, updated_at = now() WHERE id = $1`, [mailboxId, paused, actor]);
    await audit(tx, { actor, action: paused ? 'mailbox.paused' : 'mailbox.resumed', entity: 'mailbox', entityId: mailboxId });
  }));
}
