import { createHash, randomBytes } from 'node:crypto';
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

/**
 * A message counts for the chat's card state only when it was logged after the person last cleared the chat (/clear).
 * SQL over channel_message with person_channel_id = $1; the message log itself is never trimmed.
 */
export const SINCE_CLEARED = `created_at > COALESCE((SELECT cleared_at FROM person_channel WHERE id = $1), '-infinity'::timestamptz)`;

/** How far back Telegram lets a bot delete messages in a private chat (48 hours), with an hour to spare. */
export const CLEAR_WINDOW_MS = 47 * 3_600_000;

/**
 * Clears a channel (/clear): cards sent before now stop counting, so a waiting card is sent again fresh; files still
 * held in an unfinished batch go to the web's unfiled list. Returns the provider ids logged on this channel inside the
 * delete window, oldest first, so the adapter can delete them from the chat. Inside withTenant.
 */
export async function clearChannel(tx: Tx, ch: PersonChannelRow, now: Date): Promise<{ providerMessageIds: string[]; unfiled: number }> {
  const ids = (await tx.query(
    `SELECT provider_message_id FROM channel_message WHERE person_channel_id = $1 AND provider_message_id IS NOT NULL AND created_at > $2
     ORDER BY created_at, id`, [ch.id, new Date(now.getTime() - CLEAR_WINDOW_MS)])).rows.map((r) => r.provider_message_id as string);
  const unfiled = (await tx.query(
    `UPDATE chat_intake SET state = 'unfiled', updated_at = $2 WHERE person_channel_id = $1 AND state = 'held'`, [ch.id, now])).rowCount ?? 0;
  await tx.query(`UPDATE person_channel SET cleared_at = clock_timestamp() WHERE id = $1`, [ch.id]);
  return { providerMessageIds: ids, unfiled };
}

/** Decisions already delivered on this channel (a card goes out once; a fresh card has a fresh id). */
export async function deliveredDecisions(tx: Tx, channelId: string): Promise<Set<string>> {
  const r = await tx.query(`SELECT DISTINCT decision_id FROM channel_message WHERE person_channel_id = $1 AND direction = 'out' AND status = 'sent' AND decision_id IS NOT NULL
     AND ${SINCE_CLEARED}`, [channelId]);
  return new Set(r.rows.map((x) => x.decision_id as string));
}

/** The latest card sent on this channel, for a typed 1, 2 or 3. */
export async function lastCardSent(tx: Tx, channelId: string): Promise<{ decisionId: string; body: OutboundMessage } | null> {
  const r = await tx.query(
    `SELECT decision_id, body FROM channel_message WHERE person_channel_id = $1 AND direction = 'out' AND status = 'sent' AND decision_id IS NOT NULL AND body->>'type' = 'card'
     AND ${SINCE_CLEARED} ORDER BY created_at DESC, id DESC LIMIT 1`, [channelId]);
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

// ───────────────────────── link tokens (Telegram deep link) ─────────────────────────

/** A link token lives 15 minutes and works once (docs/TELEGRAM-PLAN.md). */
export const LINK_TOKEN_TTL_MS = 15 * 60_000;
export const hashLinkToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** What a token looks like on the way in: 43 base64url characters, well inside the 64 a deep link allows. */
export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Makes a one-time token for a person (inside withTenant) and stores only its hash. The caller prints
 * t.me/<bot>?start=<token>; the token itself is never kept.
 */
export async function issueLinkToken(tx: Tx, input: { userId: string; kind: 'telegram'; now: Date }): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(input.now.getTime() + LINK_TOKEN_TTL_MS);
  await tx.query(
    `INSERT INTO channel_link_token (token_hash, tenant_id, user_id, kind, expires_at) VALUES ($1, app_current_tenant(), $2, $3, $4)`,
    [hashLinkToken(token), input.userId, input.kind, expiresAt]);
  return { token, expiresAt };
}

export type ClaimResult =
  | { status: 'linked'; tenantId: string; userId: string; displayName: string }
  | { status: 'invalid' }
  | { status: 'address_registered' };

/**
 * Links a Telegram account (its user id) to the person a token was made for. No tenant is known yet (this is /start),
 * so the token's hash finds it. The claim, the link and its audit entry share one transaction: a link that
 * fails leaves the token unused. Unknown, expired and used tokens are all just 'invalid' (no hint which).
 * 'address_registered': the account is already linked to someone else here, or registered to another company.
 */
export async function claimLinkToken(db: Db, input: { token: string; kind: 'telegram'; address: string; now: Date }): Promise<ClaimResult> {
  if (!LINK_TOKEN.test(input.token)) return { status: 'invalid' };
  const hash = hashLinkToken(input.token);
  const found = (await db.query(`SELECT tenant_id FROM channel_link_token WHERE token_hash = $1 AND kind = $2`, [hash, input.kind])).rows[0] as { tenant_id: string } | undefined;
  if (!found) return { status: 'invalid' };
  const tenantId = found.tenant_id;
  try {
    return await withTenant(db, tenantId, async (tx): Promise<ClaimResult> => {
      // One statement claims it: of two taps at once, one gets the row.
      const claimed = (await tx.query(
        `UPDATE channel_link_token SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING user_id`, [hash, input.now])).rows[0] as { user_id: string } | undefined;
      if (!claimed) return { status: 'invalid' };
      const name = (await tx.query(`SELECT display_name FROM app_user WHERE id = $1 AND status = 'active'`, [claimed.user_id])).rows[0] as { display_name: string } | undefined;
      if (!name) throw new LinkFailed('invalid');
      let row: PersonChannelRow;
      try {
        row = await upsertPersonChannel(tx, { userId: claimed.user_id, kind: input.kind, address: input.address, verified: true, actor: 'telegram:link', now: input.now });
      } catch {
        // Registered to another company, or already this company's other person: the throw rolls back the claim, so the token stays unused.
        throw new LinkFailed('address_registered');
      }
      // The audit entry names the person and the channel kind, never the Telegram id or the token (same row as kernel's audit()).
      await tx.query(
        `INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data) VALUES (app_current_tenant(), 'telegram:link', 'person_channel.linked', 'person_channel', $1, $2)`,
        [row.id, JSON.stringify({ kind: input.kind, user_id: claimed.user_id })]);
      return { status: 'linked', tenantId, userId: claimed.user_id, displayName: name.display_name };
    });
  } catch (e) {
    if (e instanceof LinkFailed) return { status: e.status };
    throw e;
  }
}

/** Thrown inside the claim's transaction so that it rolls back (the token stays unused). */
class LinkFailed extends Error {
  constructor(readonly status: 'invalid' | 'address_registered') { super(status); }
}
