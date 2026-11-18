import { randomUUID } from 'node:crypto';
import type { Tx } from '@marsa/db';

/**
 * Held files (migration 0034, chat_intake): a document or photo forwarded to the chat, from arrival until it is filed
 * on a shipment, left for the web's unfiled list, or refused. The bytes are in object storage; a row holds only the
 * key and the SHA-256. Called inside withTenant: row-level security keeps every query to one company.
 */

export type IntakeState = 'held' | 'filed' | 'unfiled' | 'rejected';

/** Files one person forwards within this long of the previous one belong to the same batch. */
export const BATCH_WINDOW_MS = 60_000;

/** Where a held file may go next. Filed and rejected are final. */
const MOVES: Record<IntakeState, readonly IntakeState[]> = {
  held: ['filed', 'unfiled', 'rejected'],
  unfiled: ['filed', 'rejected'],
  filed: [],
  rejected: [],
};

export const canMove = (from: IntakeState, to: IntakeState) => MOVES[from].includes(to);
const fromStates = (to: IntakeState) => (Object.keys(MOVES) as IntakeState[]).filter((s) => canMove(s, to));

/**
 * The batch a file received at `at` joins: the previous file's batch when it came less than the window before,
 * otherwise a new one. A file stamped earlier than the previous one (clock skew) joins it too.
 */
export function batchKeyFor(last: { batch_key: string; received_at: Date } | null, at: Date, windowMs = BATCH_WINDOW_MS): string {
  if (last && at.getTime() - last.received_at.getTime() < windowMs) return last.batch_key;
  return `batch:${randomUUID()}`;
}

export interface ChatIntakeRow {
  id: string; person_channel_id: string; provider_message_id: string; envelope_id: string | null;
  object_key: string; object_version_id: string | null; filename: string | null; mime_type: string | null; size_bytes: string | null;
  content_sha256: string; caption: string | null; batch_key: string; state: IntakeState; reject_reason: string | null;
  shipment_id: string | null; document_id: string | null; filed_by: string | null; filed_at: Date | null;
  received_at: Date; created_at: Date; updated_at: Date;
}
const COLS = `id, person_channel_id, provider_message_id, envelope_id, object_key, object_version_id, filename, mime_type, size_bytes,
  content_sha256, caption, batch_key, state, reject_reason, shipment_id, document_id, filed_by, filed_at, received_at, created_at, updated_at`;

export interface HoldInput {
  channelId: string; providerMessageId: string; envelopeId?: string | null;
  objectKey: string; objectVersionId?: string | null; filename: string | null; mimeType: string | null; sizeBytes?: number | null;
  sha256: string; caption: string | null; batchKey: string; receivedAt: Date;
}

/** What is wrong with a file before it is held; empty when it can be. */
export function holdProblems(input: HoldInput): string[] {
  const out: string[] = [];
  if (!input.channelId.trim()) out.push('a held file needs its channel');
  if (!input.providerMessageId.trim()) out.push('a held file needs the message it came in');
  if (!input.objectKey.trim()) out.push('a held file needs its object key');
  if (!/^[0-9a-f]{64}$/.test(input.sha256)) out.push('content_sha256 must be 64 lowercase hex characters');
  if (!input.batchKey.trim()) out.push('a held file needs a batch key');
  if (input.sizeBytes != null && (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0)) out.push('size must be a whole number of bytes');
  if (Number.isNaN(input.receivedAt.getTime())) out.push('a held file needs the time it arrived');
  return out;
}

/**
 * Holds a forwarded file. The same inbound message held twice (a webhook delivered again) returns the first row
 * with fresh = false, so the file is held once.
 */
export async function holdFile(tx: Tx, input: HoldInput): Promise<{ row: ChatIntakeRow; fresh: boolean }> {
  const problems = holdProblems(input);
  if (problems.length) throw new Error(`file not held: ${problems.join('; ')}`);
  const ins = await tx.query(
    `INSERT INTO chat_intake (tenant_id, person_channel_id, provider_message_id, envelope_id, object_key, object_version_id, filename, mime_type,
       size_bytes, content_sha256, caption, batch_key, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (tenant_id, person_channel_id, provider_message_id) DO NOTHING RETURNING ${COLS}`,
    [input.channelId, input.providerMessageId, input.envelopeId ?? null, input.objectKey, input.objectVersionId ?? null, input.filename, input.mimeType,
      input.sizeBytes ?? null, input.sha256, input.caption, input.batchKey, input.receivedAt]);
  if (ins.rows[0]) return { row: ins.rows[0] as ChatIntakeRow, fresh: true };
  const old = await tx.query(`SELECT ${COLS} FROM chat_intake WHERE person_channel_id = $1 AND provider_message_id = $2`, [input.channelId, input.providerMessageId]);
  return { row: old.rows[0] as ChatIntakeRow, fresh: false };
}

export async function intakeById(tx: Tx, id: string): Promise<ChatIntakeRow | null> {
  return ((await tx.query(`SELECT ${COLS} FROM chat_intake WHERE id = $1`, [id])).rows[0] as ChatIntakeRow | undefined) ?? null;
}

/** The last file this person forwarded, whatever its state: batchKeyFor decides whether the next one joins it. */
export async function latestIntake(tx: Tx, channelId: string): Promise<ChatIntakeRow | null> {
  return ((await tx.query(`SELECT ${COLS} FROM chat_intake WHERE person_channel_id = $1 ORDER BY received_at DESC, created_at DESC, id DESC LIMIT 1`, [channelId]))
    .rows[0] as ChatIntakeRow | undefined) ?? null;
}

/** Every file in one batch, in the order they arrived. */
export async function batchFiles(tx: Tx, channelId: string, batchKey: string): Promise<ChatIntakeRow[]> {
  return (await tx.query(`SELECT ${COLS} FROM chat_intake WHERE person_channel_id = $1 AND batch_key = $2 ORDER BY received_at, created_at, id`,
    [channelId, batchKey])).rows as ChatIntakeRow[];
}

/** The same content already forwarded on this channel and not refused (duplicates are filed once), latest first. */
export async function sameFileOnChannel(tx: Tx, channelId: string, sha256: string): Promise<ChatIntakeRow | null> {
  return ((await tx.query(
    `SELECT ${COLS} FROM chat_intake WHERE person_channel_id = $1 AND content_sha256 = $2 AND state <> 'rejected'
     ORDER BY received_at DESC, created_at DESC, id DESC LIMIT 1`, [channelId, sha256])).rows[0] as ChatIntakeRow | undefined) ?? null;
}

/** The web's unfiled list, newest first; with userId, only the files that person forwarded. */
export async function unfiledFiles(tx: Tx, opts: { userId?: string; limit?: number } = {}): Promise<Array<ChatIntakeRow & { user_id: string }>> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  return (await tx.query(
    `SELECT ${COLS.split(',').map((c) => `i.${c.trim()}`).join(', ')}, p.user_id FROM chat_intake i JOIN person_channel p ON p.id = i.person_channel_id
     WHERE i.state = 'unfiled' AND ($1::uuid IS NULL OR p.user_id = $1::uuid)
     ORDER BY i.received_at DESC, i.id DESC LIMIT $2`, [opts.userId ?? null, limit])).rows as Array<ChatIntakeRow & { user_id: string }>;
}

async function move(tx: Tx, id: string, to: IntakeState, set: string, params: unknown[], now: Date): Promise<ChatIntakeRow | null> {
  const r = await tx.query(
    `UPDATE chat_intake SET state = $2, updated_at = $3${set ? `, ${set}` : ''} WHERE id = $1 AND state = ANY($4::text[]) RETURNING ${COLS}`,
    [id, to, now, fromStates(to), ...params]);
  return (r.rows[0] as ChatIntakeRow | undefined) ?? null;
}

/** Files a held or unfiled file on a shipment as the given document. Null when it is already filed or refused. */
export function fileIntake(tx: Tx, id: string, f: { shipmentId: string; documentId: string; actor: string; now: Date }) {
  return move(tx, id, 'filed', 'shipment_id = $5, document_id = $6, filed_by = $7, filed_at = $3', [f.shipmentId, f.documentId, f.actor], f.now);
}

/** "File it later on the web": a held file goes to the unfiled list. Null unless it was held. */
export function markUnfiled(tx: Tx, id: string, now: Date) {
  return move(tx, id, 'unfiled', '', [], now);
}

/** Refuses a held or unfiled file, with the reason. Null when it is already filed or refused. */
export function rejectIntake(tx: Tx, id: string, reason: string, now: Date) {
  if (!reason.trim()) throw new Error('a refused file needs a reason');
  return move(tx, id, 'rejected', 'reject_reason = $5', [reason.trim()], now);
}

/** What the web's unfiled list shows of a held file: never its object key, hash, batch or channel. */
export interface UnfiledView { id: string; filename: string | null; mime_type: string | null; size_bytes: number | null; caption: string | null; received_at: Date }

export function unfiledView(row: Pick<ChatIntakeRow, 'id' | 'filename' | 'mime_type' | 'size_bytes' | 'caption' | 'received_at'>): UnfiledView {
  const size = row.size_bytes === null ? null : Number(row.size_bytes); // bigint arrives as a string
  return {
    id: row.id, filename: row.filename, mime_type: row.mime_type, size_bytes: size !== null && Number.isFinite(size) ? size : null,
    caption: row.caption, received_at: new Date(row.received_at),
  };
}
