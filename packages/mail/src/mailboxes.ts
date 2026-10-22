import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';

/** Mailbox columns safe to show in the app (never the token). */
const PUBLIC_FIELDS = `id, user_id, address, status, sync_state, paused, window_start, last_sync_at, last_error, daily_cap, daily_count, daily_date,
  send_allowed, send_paused, hourly_send_cap, connected_at, backoff_until`;

/** The person's current mailbox (public fields), or null. */
export async function ownMailbox(tx: Tx, userId: string) {
  return (await tx.query(
    `SELECT ${PUBLIC_FIELDS} FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [userId])).rows[0] ?? null;
}

export async function mailboxById(tx: Tx, id: string) {
  return (await tx.query(`SELECT ${PUBLIC_FIELDS} FROM mailbox WHERE id = $1`, [id])).rows[0] ?? null;
}

/** Every connected mailbox in the company (all: true), or only the person's own. */
export async function listMailboxes(tx: Tx, all: boolean, userId: string | null) {
  return (await tx.query(
    `SELECT m.id, m.user_id, u.display_name, m.address, m.status, m.sync_state, m.paused, m.last_sync_at, m.last_error, m.daily_cap, m.daily_count,
            m.send_allowed, m.send_paused, m.hourly_send_cap
     FROM mailbox m JOIN app_user u ON u.id = m.user_id WHERE m.status <> 'disconnected' AND ($1 OR m.user_id = $2) ORDER BY u.display_name`,
    [all, userId])).rows;
}

/** Pause or resume reading. */
export async function setMailboxPaused(tx: Tx, id: string, paused: boolean, actor: string): Promise<void> {
  await tx.query(`UPDATE mailbox SET paused = $2, paused_by = CASE WHEN $2 THEN $3 END, updated_at = now() WHERE id = $1`, [id, paused, actor]);
  await audit(tx, { actor, action: paused ? 'mailbox.paused' : 'mailbox.resumed', entity: 'mailbox', entityId: id });
}

/** Pause or resume sending. */
export async function setSendPaused(tx: Tx, id: string, paused: boolean, actor: string): Promise<void> {
  await tx.query(`UPDATE mailbox SET send_paused = $2, send_paused_by = CASE WHEN $2 THEN $3 END, updated_at = now() WHERE id = $1`, [id, paused, actor]);
  await audit(tx, { actor, action: paused ? 'mailbox.sending_paused' : 'mailbox.sending_resumed', entity: 'mailbox', entityId: id });
}

/** Changes the daily read cap and/or the hourly send cap; before is the mailbox as it was. */
export async function setMailboxLimits(
  tx: Tx, before: { id: string; daily_cap: number; hourly_send_cap: number }, limits: { daily_cap?: number; hourly_send_cap?: number }, actor: string,
): Promise<void> {
  await tx.query(`UPDATE mailbox SET daily_cap = COALESCE($2, daily_cap), hourly_send_cap = COALESCE($3, hourly_send_cap), updated_at = now() WHERE id = $1`,
    [before.id, limits.daily_cap ?? null, limits.hourly_send_cap ?? null]);
  await audit(tx, { actor, action: 'mailbox.limits_changed', entity: 'mailbox', entityId: before.id,
    data: { daily_cap: { from: before.daily_cap, to: limits.daily_cap ?? before.daily_cap }, hourly_send_cap: { from: before.hourly_send_cap, to: limits.hourly_send_cap ?? before.hourly_send_cap } } });
}

/** Linked mails on a shipment: who, when, subject (never a body). */
export async function linkedMail(tx: Tx, shipmentId: string) {
  return (await tx.query(
    `SELECT m.id, m.from_addr, m.to_addrs, m.cc_addrs, m.sent_at, m.subject, m.attachments, m.source, l.rule, l.matched_ref, l.linked_at
     FROM mail_link l JOIN mail_message m ON m.id = l.mail_id WHERE l.shipment_id = $1 ORDER BY coalesce(m.sent_at, l.linked_at) DESC`, [shipmentId])).rows;
}
