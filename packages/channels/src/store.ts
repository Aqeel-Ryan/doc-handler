import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@marsa/db';
import type { ChannelKind, OutboundMessage } from './types.ts';

/**
 * Chat addresses and the message log. person_channel and channel_message are tenant data under row-level security;
 * channel_registry (no RLS, no address) lets a webhook find the tenant first. Called inside withTenant except where noted.
 */

export const addressHash = (kind: ChannelKind, address: string) => createHash('sha256').update(`${kind}:${address}`).digest('hex');

export interface PersonChannelRow {
  id: string; user_id: string; kind: ChannelKind; address: string;
  verified_at: Date | null; opted_in_at: Date | null; last_inbound_at: Date | null;
}
const COLS = 'id, user_id, kind, address, verified_at, opted_in_at, last_inbound_at';

/** Adds or updates a person's address and registers it. Verified and opted in when the caller vouches for both. */
export async function upsertPersonChannel(tx: Tx, input: { userId: string; kind: ChannelKind; address: string; verified: boolean; actor: string; now: Date }): Promise<PersonChannelRow> {
  const at = input.verified ? input.now : null;
  const row = (await tx.query(
    `INSERT INTO person_channel (tenant_id, user_id, kind, address, verified_at, opted_in_at, created_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $4, $5)
     ON CONFLICT (tenant_id, user_id, kind) DO UPDATE SET address = EXCLUDED.address,
       verified_at = COALESCE(EXCLUDED.verified_at, CASE WHEN person_channel.address = EXCLUDED.address THEN person_channel.verified_at END),
       opted_in_at = COALESCE(EXCLUDED.opted_in_at, CASE WHEN person_channel.address = EXCLUDED.address THEN person_channel.opted_in_at END)
     RETURNING ${COLS}`, [input.userId, input.kind, input.address, at, input.actor])).rows[0] as PersonChannelRow;
  // One address, one company: a number already registered elsewhere fails here, not silently.
  const reg = await tx.query(
    `INSERT INTO channel_registry (kind, address_hash, tenant_id) VALUES ($1, $2, app_current_tenant())
     ON CONFLICT (kind, address_hash) DO UPDATE SET tenant_id = channel_registry.tenant_id WHERE channel_registry.tenant_id = app_current_tenant()`,
    [input.kind, addressHash(input.kind, input.address)]);
  if (reg.rowCount === 0) throw new Error('This number is registered to another company.');
  return row;
}

/** No tenant yet (a webhook): which company an address belongs to. */
export async function tenantForAddress(db: Db, kind: ChannelKind, address: string): Promise<string | null> {
  const r = await db.query(`SELECT tenant_id FROM channel_registry WHERE kind = $1 AND address_hash = $2`, [kind, addressHash(kind, address)]);
  return (r.rows[0]?.tenant_id as string | undefined) ?? null;
}

/** A reachable address: verified and opted in. Anything else is not on the allowlist. */
export async function reachableChannel(tx: Tx, kind: ChannelKind, address: string): Promise<PersonChannelRow | null> {
  const r = await tx.query(`SELECT ${COLS} FROM person_channel WHERE kind = $1 AND address = $2 AND verified_at IS NOT NULL AND opted_in_at IS NOT NULL`, [kind, address]);
  return (r.rows[0] as PersonChannelRow | undefined) ?? null;
}

export async function channelForUser(tx: Tx, userId: string, kind: ChannelKind): Promise<PersonChannelRow | null> {
  const r = await tx.query(`SELECT ${COLS} FROM person_channel WHERE user_id = $1 AND kind = $2 AND verified_at IS NOT NULL AND opted_in_at IS NOT NULL`, [userId, kind]);
  return (r.rows[0] as PersonChannelRow | undefined) ?? null;
}

/**
 * Every address a person has, verified or not (WhatsApp and the simulator): the web uses it to tell whether a held
 * file is one this person forwarded, even after their number is unlinked.
 */
export async function channelsOfUser(tx: Tx, userId: string): Promise<PersonChannelRow[]> {
  return (await tx.query(`SELECT ${COLS} FROM person_channel WHERE user_id = $1 ORDER BY kind`, [userId])).rows as PersonChannelRow[];
}

/** Logs an inbound message (log time is the database clock, so a conversation keeps its order; at moves the 24-hour window). False when this provider id was already handled (Meta retries deliveries). */
export async function recordInbound(tx: Tx, ch: PersonChannelRow, m: { providerMessageId: string; body: unknown; decisionId?: string | null; at: Date }): Promise<boolean> {
  const r = await tx.query(
    `INSERT INTO channel_message (tenant_id, person_channel_id, kind, direction, provider_message_id, decision_id, body, status, created_at)
     VALUES (app_current_tenant(), $1, $2, 'in', $3, $4, $5, 'received', clock_timestamp())
     ON CONFLICT (tenant_id, kind, provider_message_id) WHERE provider_message_id IS NOT NULL DO NOTHING RETURNING id`,
    [ch.id, ch.kind, m.providerMessageId, m.decisionId ?? null, JSON.stringify(m.body)]);
  if (!r.rowCount) return false;
  await tx.query(`UPDATE person_channel SET last_inbound_at = GREATEST(COALESCE(last_inbound_at, $2), $2) WHERE id = $1`, [ch.id, m.at]);
  return true;
}

export async function recordOutbound(tx: Tx, ch: PersonChannelRow, m: { msg: OutboundMessage; decisionId?: string | null; providerMessageId: string | null; error?: string | null }) {
  await tx.query(
    `INSERT INTO channel_message (tenant_id, person_channel_id, kind, direction, provider_message_id, decision_id, body, status, error, created_at)
     VALUES (app_current_tenant(), $1, $2, 'out', $3, $4, $5, $6, $7, clock_timestamp())`,
    [ch.id, ch.kind, m.providerMessageId, m.decisionId ?? null, JSON.stringify(m.msg), m.error ? 'failed' : 'sent', m.error ?? null]);
}

/** Decisions already delivered on this channel (a card goes out once; a fresh card has a fresh id). */
export async function deliveredDecisions(tx: Tx, channelId: string): Promise<Set<string>> {
  const r = await tx.query(`SELECT DISTINCT decision_id FROM channel_message WHERE person_channel_id = $1 AND direction = 'out' AND status = 'sent' AND decision_id IS NOT NULL`, [channelId]);
  return new Set(r.rows.map((x) => x.decision_id as string));
}

/** The latest card sent on this channel, for a typed 1, 2 or 3. */
export async function lastCardSent(tx: Tx, channelId: string): Promise<{ decisionId: string; body: OutboundMessage } | null> {
  const r = await tx.query(
    `SELECT decision_id, body FROM channel_message WHERE person_channel_id = $1 AND direction = 'out' AND status = 'sent' AND decision_id IS NOT NULL AND body->>'type' = 'card'
     ORDER BY created_at DESC, id DESC LIMIT 1`, [channelId]);
  return r.rows[0] ? { decisionId: r.rows[0].decision_id as string, body: r.rows[0].body as OutboundMessage } : null;
}

/**
 * One logged message. provider_message_id is what a reply quotes: the simulator page sends it back as replyTo, as
 * WhatsApp sends context.id.
 */
export interface ConversationRow {
  id: string; direction: 'in' | 'out'; provider_message_id: string | null; body: Record<string, unknown>; status: string; decision_id: string | null; created_at: Date;
}

/** The simulator's view: the last messages on one channel, oldest first. */
export async function conversation(db: Db, tenantId: string, channelId: string, limit = 100): Promise<ConversationRow[]> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT * FROM (SELECT id, direction, provider_message_id, body, status, decision_id, created_at FROM channel_message WHERE person_channel_id = $1
     ORDER BY created_at DESC, id DESC LIMIT $2) m ORDER BY created_at, id`, [channelId, limit])).rows as ConversationRow[]);
}

/**
 * A card image as it was sent on this channel: the decision it belongs to and the type the card declared. Null when
 * no message sent on this channel carries that object key, so a person can only fetch pictures they were sent.
 */
export async function cardImageOnChannel(tx: Tx, channelId: string, objectKey: string): Promise<{ decisionId: string | null; mimeType: string } | null> {
  const r = await tx.query(
    `SELECT decision_id, body->'image'->>'mimeType' AS mime_type FROM channel_message
     WHERE person_channel_id = $1 AND direction = 'out' AND status = 'sent' AND body->>'type' = 'card' AND body->'image'->>'objectKey' = $2
     ORDER BY created_at DESC, id DESC LIMIT 1`, [channelId, objectKey]);
  const row = r.rows[0] as { decision_id: string | null; mime_type: string | null } | undefined;
  return row?.mime_type ? { decisionId: row.decision_id, mimeType: row.mime_type } : null;
}
