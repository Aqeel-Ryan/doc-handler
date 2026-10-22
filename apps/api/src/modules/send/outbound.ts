import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';

/**
 * Data access for the Send route, and nothing else. Kept next to send.controller.ts (and imported only
 * by it) rather than in a package, so that "only Send now creates or sends a message" stays a property
 * of one place: apps/api/test/no-auto-send.unit.test.ts checks both files.
 */

export async function ownerAddress(tx: Tx): Promise<string | null> {
  return (await tx.query(`SELECT email FROM app_user WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.email ?? null;
}

/** Every address that has appeared on this shipment: its people, its linked mails, earlier sends, party contacts. */
export async function knownAddresses(tx: Tx, shipmentId: string): Promise<Set<string>> {
  const rows = (await tx.query(
    `SELECT u.email AS a FROM shipment_participant p JOIN app_user u ON u.id = p.user_id WHERE p.shipment_id = $1
     UNION SELECT unnest(array_append(m.to_addrs || m.cc_addrs, m.from_addr)) FROM mail_link l JOIN mail_message m ON m.id = l.mail_id WHERE l.shipment_id = $1
     UNION SELECT unnest(o.to_addrs || o.cc_addrs) FROM outbound_message o WHERE o.shipment_id = $1 AND o.status = 'sent'
     UNION SELECT lower(c.email) FROM contact c JOIN entity_alias ea ON ea.party_id = c.party_id
       WHERE c.email IS NOT NULL AND ea.normalised IN (
         SELECT DISTINCT upper(regexp_replace(f.value_raw, '\\s+', ' ', 'g')) FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
         JOIN document d ON d.id = v.document_id WHERE d.shipment_id = $1 AND f.path LIKE 'parties.%' AND f.superseded_at IS NULL)`, [shipmentId])).rows;
  return new Set(rows.map((r) => String(r.a ?? '').toLowerCase()).filter(Boolean));
}

/** The person's mailbox with its token (sending needs it), or undefined. */
export async function sendingMailbox(tx: Tx, userId: string) {
  return (await tx.query(`SELECT * FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC LIMIT 1`, [userId])).rows[0];
}

/** What the compose screen shows about the person's mailbox (no token). */
export async function composeMailbox(tx: Tx, userId: string) {
  return (await tx.query(`SELECT address, status, send_allowed, send_paused FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' LIMIT 1`, [userId])).rows[0] ?? null;
}

export async function idempotencyKeyUsed(tx: Tx, key: string): Promise<boolean> {
  return !!(await tx.query(`SELECT id, status FROM outbound_message WHERE idempotency_key = $1`, [key])).rows[0];
}

export interface PreparedMessage {
  shipmentId: string; findingId: string; mailboxId: string; createdBy: string; idempotencyKey: string;
  from: string; to: string[]; cc: string[]; subject: string; body: string; contentHash: string; newRecipients: string[];
  sandbox: boolean; deliveredTo: string[]; deliveredSubject: string;
}

/** Records exactly what will be sent. Returns the outbound id. */
export async function recordPrepared(tx: Tx, m: PreparedMessage): Promise<string> {
  return (await tx.query(
    `INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, mailbox_id, created_by, idempotency_key, from_addr, to_addrs, cc_addrs, subject, body,
       content_hash, new_recipients, sandbox, delivered_to, delivered_subject)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
    [m.shipmentId, m.findingId, m.mailboxId, m.createdBy, m.idempotencyKey, m.from, m.to, m.cc, m.subject, m.body, m.contentHash, m.newRecipients, m.sandbox,
      m.deliveredTo, m.deliveredSubject])).rows[0].id;
}

export async function outboundById(tx: Tx, id: string) {
  return (await tx.query(`SELECT * FROM outbound_message WHERE id = $1`, [id])).rows[0];
}

export async function outboundStatus(tx: Tx, id: string) {
  return (await tx.query(`SELECT status, sent_at FROM outbound_message WHERE id = $1`, [id])).rows[0];
}

/** Atomic claim: of two clicks or retries, exactly one moves prepared → sending, within the hourly cap. */
export async function claimForSending(tx: Tx, id: string, mailboxId: string, hourlyCap: number): Promise<'ok' | 'cap' | 'taken'> {
  const sentLastHour = (await tx.query(
    `SELECT count(*)::int AS n FROM outbound_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour'`, [mailboxId])).rows[0].n;
  if (sentLastHour >= hourlyCap) return 'cap';
  const r = await tx.query(`UPDATE outbound_message SET status = 'sending', sent_at = now() WHERE id = $1 AND status = 'prepared' RETURNING id`, [id]);
  return r.rowCount ? 'ok' : 'taken';
}

export async function saveMailboxTokens(tx: Tx, mailboxId: string, ciphertext: string): Promise<void> {
  await tx.query(`UPDATE mailbox SET token_ciphertext = $2 WHERE id = $1`, [mailboxId, ciphertext]);
}

export async function markSent(
  tx: Tx, row: { id: string; finding_id: string; shipment_id: string; from_addr: string; to_addrs: string[]; cc_addrs: string[]; delivered_to: string[]; subject: string; content_hash: string; sandbox: boolean },
  sent: { id: string; threadId: string; rfcId: string; rfcIdHash: string }, actor: string,
): Promise<void> {
  await tx.query(
    `UPDATE outbound_message SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5 WHERE id = $1`,
    [row.id, sent.id, sent.threadId, sent.rfcId, sent.rfcIdHash]);
  await audit(tx, {
    actor, action: 'message.sent', entity: 'finding', entityId: row.finding_id,
    data: { outbound_id: row.id, shipment_id: row.shipment_id, mailbox: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, delivered_to: row.delivered_to,
      subject: row.subject, content_hash: row.content_hash, sandbox: row.sandbox, provider_message_id: sent.id, thread_id: sent.threadId },
  });
}

export async function markFailed(tx: Tx, id: string, error: string): Promise<void> {
  await tx.query(`UPDATE outbound_message SET status = 'failed', error = $2 WHERE id = $1`, [id, error]);
}

export async function markReconnectNeeded(tx: Tx, mailboxId: string): Promise<void> {
  await tx.query(`UPDATE mailbox SET status = 'reconnect_needed' WHERE id = $1`, [mailboxId]);
}

/** Messages sent through MARSA on a shipment (timeline and Waiting on others use the same rows). */
export async function sentMessages(tx: Tx, shipmentId: string) {
  return (await tx.query(
    `SELECT id, finding_id, from_addr, to_addrs, cc_addrs, subject, sandbox, delivered_to, sent_at, replied_at, created_by FROM outbound_message
     WHERE shipment_id = $1 AND status = 'sent' ORDER BY sent_at DESC`, [shipmentId])).rows;
}
