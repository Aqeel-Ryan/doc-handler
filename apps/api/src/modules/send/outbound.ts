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

/** The person's mailbox (the chosen one, else the latest) with its token (sending needs it), or undefined. */
export async function sendingMailbox(tx: Tx, userId: string, mailboxId?: string | null) {
  return (await tx.query(
    `SELECT * FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' AND ($2::uuid IS NULL OR id = $2) ORDER BY connected_at DESC LIMIT 1`, [userId, mailboxId ?? null])).rows[0];
}

/** What the compose screen shows about the person's mailboxes (no token). */
export async function composeMailboxes(tx: Tx, userId: string) {
  return (await tx.query(
    `SELECT id, address, provider, status, send_allowed, send_paused FROM mailbox WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at DESC`, [userId])).rows as
    Array<{ id: string; address: string; provider: string; status: string; send_allowed: boolean; send_paused: boolean }>;
}

export async function ownMailboxId(tx: Tx, mailboxId: string, userId: string): Promise<boolean> {
  return !!(await tx.query(`SELECT id FROM mailbox WHERE id = $1 AND user_id = $2 AND status <> 'disconnected'`, [mailboxId, userId])).rows[0];
}

/** This shipment's documents, current file each (what can be attached). */
export async function shipmentDocuments(tx: Tx, shipmentId: string) {
  return (await tx.query(
    `SELECT d.id, d.doc_type, v.filename, v.size_bytes::int AS size_bytes FROM document d
     JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.shipment_id = $1 ORDER BY d.created_at`, [shipmentId])).rows;
}

export interface AttachmentRef { document_id: string; version_id: string; filename: string; size_bytes: number; sha256: string }

/** The current file of each chosen document that is on this shipment (the caller checks every id was found). */
export async function currentFiles(tx: Tx, shipmentId: string, ids: string[]): Promise<AttachmentRef[]> {
  return (await tx.query(
    `SELECT d.id AS document_id, v.id AS version_id, v.filename, v.size_bytes::int AS size_bytes, v.content_sha256 AS sha256
     FROM document d JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.shipment_id = $1 AND d.id = ANY($2)`, [shipmentId, ids])).rows as AttachmentRef[];
}

/** The stored file of one version, to attach byte for byte. */
export async function storedVersion(tx: Tx, versionId: string) {
  return (await tx.query(`SELECT object_key, object_version_id, content_sha256 FROM document_version WHERE id = $1`, [versionId])).rows[0] as
    { object_key: string; object_version_id: string | null; content_sha256: string } | undefined;
}

/** The person's saved draft for a problem, or null. */
export async function savedDraft(tx: Tx, findingId: string, userId: string) {
  return (await tx.query(`SELECT * FROM message_draft WHERE finding_id = $1 AND user_id = $2`, [findingId, userId])).rows[0] ?? null;
}

export interface DraftInput { mailboxId: string | null; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; attachmentIds: string[] }

/** One draft per person and problem. Returns when it was saved. */
export async function saveDraft(tx: Tx, findingId: string, userId: string, d: DraftInput): Promise<Date> {
  return (await tx.query(
    `INSERT INTO message_draft (tenant_id, finding_id, user_id, mailbox_id, to_addrs, cc_addrs, bcc_addrs, subject, body, attachment_ids)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (finding_id, user_id) DO UPDATE SET mailbox_id = EXCLUDED.mailbox_id, to_addrs = EXCLUDED.to_addrs, cc_addrs = EXCLUDED.cc_addrs,
       bcc_addrs = EXCLUDED.bcc_addrs, subject = EXCLUDED.subject, body = EXCLUDED.body, attachment_ids = EXCLUDED.attachment_ids, updated_at = now()
     RETURNING updated_at`, [findingId, userId, d.mailboxId, d.to, d.cc, d.bcc, d.subject, d.body, d.attachmentIds])).rows[0].updated_at;
}

/** The person's saved drafts on a shipment's problems. */
export async function shipmentDrafts(tx: Tx, shipmentId: string, userId: string) {
  return (await tx.query(
    `SELECT d.finding_id, d.subject, d.body, d.to_addrs AS to, d.updated_at FROM message_draft d JOIN finding f ON f.id = d.finding_id
     WHERE f.shipment_id = $1 AND d.user_id = $2`, [shipmentId, userId])).rows;
}

export async function findingOpen(tx: Tx, findingId: string): Promise<boolean> {
  return !!(await tx.query(`SELECT 1 FROM finding WHERE id = $1 AND state = 'open'`, [findingId])).rowCount;
}

/** For an IMAP follow-up: earlier sends on this finding from this mailbox and the replies to them, oldest first. */
export async function conversationChain(tx: Tx, findingId: string, mailboxId: string, outboundId: string): Promise<string[]> {
  return (await tx.query(
    `SELECT x.mid FROM (
       SELECT o.rfc_message_id AS mid, o.sent_at AS at FROM outbound_message o
        WHERE o.finding_id = $1 AND o.mailbox_id = $2 AND o.status = 'sent' AND o.id <> $3 AND o.rfc_message_id IS NOT NULL
       UNION ALL
       SELECT m.message_id, m.created_at FROM outbound_message o JOIN mail_message m ON m.message_id_hash = o.reply_message_id_hash
        WHERE o.finding_id = $1 AND o.mailbox_id = $2 AND o.status = 'sent' AND o.id <> $3 AND m.message_id IS NOT NULL
     ) x ORDER BY x.at`, [findingId, mailboxId, outboundId])).rows.map((r) => r.mid as string);
}

export async function idempotencyKeyUsed(tx: Tx, key: string): Promise<boolean> {
  return !!(await tx.query(`SELECT id, status FROM outbound_message WHERE idempotency_key = $1`, [key])).rows[0];
}

export interface PreparedMessage {
  shipmentId: string; findingId: string; mailboxId: string; createdBy: string; idempotencyKey: string;
  from: string; to: string[]; cc: string[]; bcc: string[]; attachments: AttachmentRef[]; subject: string; body: string; contentHash: string; newRecipients: string[];
  sandbox: boolean; deliveredTo: string[]; deliveredSubject: string;
  /** The other problems this request names, on the same shipment. */
  alsoFindingIds: string[];
}

/** Whether every one of these problems is still open on this shipment. */
export async function allOpenOnShipment(tx: Tx, findingIds: string[], shipmentId: string): Promise<boolean> {
  return (await tx.query(`SELECT count(*)::int AS n FROM finding WHERE id = ANY($1) AND shipment_id = $2 AND state = 'open'`, [findingIds, shipmentId])).rows[0].n === findingIds.length;
}

/** Records exactly what will be sent. Returns the outbound id. */
export async function recordPrepared(tx: Tx, m: PreparedMessage): Promise<string> {
  return (await tx.query(
    `INSERT INTO outbound_message (tenant_id, shipment_id, finding_id, mailbox_id, created_by, idempotency_key, from_addr, to_addrs, cc_addrs, bcc_addrs, attachments, subject, body,
       content_hash, new_recipients, sandbox, delivered_to, delivered_subject, also_finding_ids)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
    [m.shipmentId, m.findingId, m.mailboxId, m.createdBy, m.idempotencyKey, m.from, m.to, m.cc, m.bcc, JSON.stringify(m.attachments), m.subject, m.body, m.contentHash,
      m.newRecipients, m.sandbox, m.deliveredTo, m.deliveredSubject, m.alsoFindingIds])).rows[0].id;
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

type SentRow = {
  id: string; finding_id: string; shipment_id: string; created_by: string; from_addr: string; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[];
  delivered_to: string[]; attachments: AttachmentRef[] | null; subject: string; content_hash: string; sandbox: boolean;
};

/** Gmail or IMAP accepted it: record the ids, drop the saved draft (it became the message), audit. */
export async function markSent(
  tx: Tx, row: SentRow,
  sent: { providerMessageId: string; threadId?: string | null; rfcId: string; rfcIdHash: string; sentCopy?: string | null; inReplyTo?: string | null },
  actor: string, extra: Record<string, unknown> = {},
): Promise<void> {
  await tx.query(
    `UPDATE outbound_message SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5,
       sent_copy = COALESCE($6, sent_copy), in_reply_to = COALESCE($7, in_reply_to) WHERE id = $1`,
    [row.id, sent.providerMessageId, sent.threadId ?? null, sent.rfcId, sent.rfcIdHash, sent.sentCopy ?? null, sent.inReplyTo ?? null]);
  await tx.query(`DELETE FROM message_draft WHERE finding_id = $1 AND user_id = $2`, [row.finding_id, String(row.created_by).replace(/^user:/, '')]);
  await audit(tx, {
    actor, action: 'message.sent', entity: 'finding', entityId: row.finding_id,
    data: { outbound_id: row.id, shipment_id: row.shipment_id, mailbox: row.from_addr, to: row.to_addrs, cc: row.cc_addrs, bcc: row.bcc_addrs, delivered_to: row.delivered_to,
      attachments: (row.attachments ?? []).map((a) => ({ filename: a.filename, sha256: a.sha256 })), subject: row.subject, content_hash: row.content_hash, sandbox: row.sandbox,
      ...extra },
  });
}

export async function markFailed(tx: Tx, id: string, error: string): Promise<void> {
  await tx.query(`UPDATE outbound_message SET status = 'failed', error = $2 WHERE id = $1`, [id, error]);
}

export async function markReconnectNeeded(tx: Tx, mailboxId: string, lastError?: string): Promise<void> {
  if (lastError === undefined) await tx.query(`UPDATE mailbox SET status = 'reconnect_needed' WHERE id = $1`, [mailboxId]);
  else await tx.query(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = 'auth', last_error = $2 WHERE id = $1`, [mailboxId, lastError]);
}

/** Messages sent through MARSA on a shipment (timeline and Waiting on others use the same rows). */
export async function sentMessages(tx: Tx, shipmentId: string) {
  return (await tx.query(
    `SELECT id, finding_id, from_addr, to_addrs, cc_addrs, subject, sandbox, delivered_to, sent_at, replied_at, created_by FROM outbound_message
     WHERE shipment_id = $1 AND status = 'sent' ORDER BY sent_at DESC`, [shipmentId])).rows;
}
