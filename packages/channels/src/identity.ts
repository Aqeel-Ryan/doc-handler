import { createHash, randomBytes, randomInt } from 'node:crypto';
import { functionsOf, isDepartment, sha256, type Department, type Role } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { ChannelKind } from './types.ts';

/**
 * Who is on the other end. A phone number or a Telegram id is NOT an authenticated user. It becomes one only by being bound, once, to a person
 * who proved who they are on the web: they make a one-time code (or deep link) while signed in, and sending it from the chat binds that chat to them.
 * Until then a sender gets a "link your account" reply and nothing else. After it the chat speaks as that person: their role, department and
 * shipment scope, nothing more. person_channel holds the binding; channel_registry lets a webhook (which has no company) find the company by a
 * hash of the address; channel_link_token holds the one-time codes (hashes only).
 */
export const LINK_CODE_MINUTES = 10;
// No 0/O, 1/I/L: a code is read off a screen and typed into a phone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

/** "abcd efgh", "ABCD-EFGH" and "abcdefgh" are the same code. */
export const normaliseCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const looksLikeCode = (s: string) => new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(normaliseCode(s));
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
const TELEGRAM_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
export const looksLikeToken = (kind: ChannelKind, s: string) => (kind === 'whatsapp' ? looksLikeCode(s) : TELEGRAM_TOKEN.test(s.trim()));
const hashOf = (kind: ChannelKind, raw: string) => sha256(kind === 'whatsapp' ? normaliseCode(raw) : raw.trim());
/** How the registry knows an address: a hash, so it holds no phone number or chat id. */
export const addressHash = (address: string) => createHash('sha256').update(address, 'utf8').digest('hex');

/** The WhatsApp format is +E.164, Telegram's is the numeric id. Anything else is refused before it reaches the database. */
export const validAddress = (kind: ChannelKind, a: string) => (kind === 'whatsapp' ? /^\+[1-9][0-9]{6,14}$/.test(a) : /^[1-9][0-9]{0,19}$/.test(a));

export interface LinkedPerson {
  personChannelId: string; kind: ChannelKind; address: string; userId: string; tenantId: string; role: Role; scope: 'all' | 'assigned';
  department: Department | null; functions: Department[]; capabilities: string[]; displayName: string; email: string; timezone: string | null;
  /** When this person last wrote before the message now being handled (the 24-hour WhatsApp window runs from their last message). */
  previousInboundAt: Date | null;
}

/** A fresh code or deep-link token for a signed-in person (an earlier unused one stops working). Shown once; only its hash is kept. */
export async function issueLinkToken(db: Db, tenantId: string, userId: string, kind: ChannelKind, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = kind === 'whatsapp' ? Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]!).join('') : randomBytes(24).toString('base64url');
  const expiresAt = new Date(now.getTime() + LINK_CODE_MINUTES * 60_000);
  await db.query(`UPDATE channel_link_token SET used_at = $4 WHERE tenant_id = $1 AND user_id = $2 AND kind = $3 AND used_at IS NULL`, [tenantId, userId, kind, now]);
  await db.query(`INSERT INTO channel_link_token (token_hash, tenant_id, user_id, kind, expires_at) VALUES ($1, $2, $3, $4, $5)`, [hashOf(kind, token), tenantId, userId, kind, expiresAt]);
  return { token, expiresAt };
}

export type LinkResult = { ok: true; userId: string; tenantId: string; replaced: boolean } | { ok: false; reason: 'invalid' };

/**
 * The chat at `address` sends the code: it is bound to the code's person. A code works once. The address's earlier owner (if any, even in another
 * company) and the person's earlier address on this channel (if any) are replaced: a person who changes phone makes a new code.
 */
export async function redeemLinkToken(db: Db, kind: ChannelKind, address: string, raw: string, now = new Date()): Promise<LinkResult> {
  if (!validAddress(kind, address) || !looksLikeToken(kind, raw)) return { ok: false, reason: 'invalid' };
  const t = (await db.query(
    `UPDATE channel_link_token SET used_at = $3 WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > $3 RETURNING tenant_id, user_id`,
    [hashOf(kind, raw), kind, now])).rows[0];
  if (!t) return { ok: false, reason: 'invalid' };
  const co = (await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [t.tenant_id])).rows[0]?.status ?? 'active';
  const active = co === 'active' && await withTenant(db, t.tenant_id, async (tx) => (await tx.query(`SELECT status FROM app_user WHERE id = $1`, [t.user_id])).rows[0]?.status === 'active');
  if (!active) return { ok: false, reason: 'invalid' };

  // Whoever held this address before loses it, whichever company they are in.
  let replaced = false;
  const prior = (await db.query(`SELECT tenant_id FROM channel_registry WHERE kind = $1 AND address_hash = $2`, [kind, addressHash(address)])).rows[0];
  if (prior) {
    await withTenant(db, prior.tenant_id, async (tx) => { replaced = ((await tx.query(`DELETE FROM person_channel WHERE kind = $1 AND address = $2`, [kind, address])).rowCount ?? 0) > 0; });
  }
  await withTenant(db, t.tenant_id, async (tx) => {
    const old = (await tx.query(`DELETE FROM person_channel WHERE user_id = $1 AND kind = $2 RETURNING address`, [t.user_id, kind])).rows;
    for (const o of old) { replaced = true; if (o.address !== address) await tx.query(`DELETE FROM channel_registry WHERE kind = $1 AND address_hash = $2 AND tenant_id = $3`, [kind, addressHash(o.address), t.tenant_id]); }
    await tx.query(
      `INSERT INTO person_channel (tenant_id, user_id, kind, address, verified_at, opted_in_at, last_inbound_at, created_by)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $4, $4, $5)`, [t.user_id, kind, address, now, `user:${t.user_id}`]);
    await audit(tx, { actor: `user:${t.user_id}`, action: `${kind}.linked`, entity: 'user', entityId: t.user_id, data: { address_tail: address.slice(-4), replaced } });
  });
  await db.query(`INSERT INTO channel_registry (kind, address_hash, tenant_id) VALUES ($1, $2, $3) ON CONFLICT (kind, address_hash) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`, [kind, addressHash(address), t.tenant_id]);
  return { ok: true, userId: t.user_id, tenantId: t.tenant_id, replaced };
}

export async function unlinkChannel(db: Db, tenantId: string, userId: string, kind: ChannelKind): Promise<boolean> {
  const gone = await withTenant(db, tenantId, async (tx) => {
    const rows = (await tx.query(`DELETE FROM person_channel WHERE user_id = $1 AND kind = $2 RETURNING address`, [userId, kind])).rows;
    for (const r of rows) await tx.query(`DELETE FROM channel_registry WHERE kind = $1 AND address_hash = $2 AND tenant_id = $3`, [kind, addressHash(r.address), tenantId]);
    if (rows.length) await audit(tx, { actor: `user:${userId}`, action: `${kind}.unlinked`, entity: 'user', entityId: userId });
    return rows.length > 0;
  });
  await db.query(`UPDATE channel_link_token SET used_at = now() WHERE tenant_id = $1 AND user_id = $2 AND kind = $3 AND used_at IS NULL`, [tenantId, userId, kind]);
  return gone;
}

/** The linked address of a signed-in person, for the Account page. */
export async function linkOf(db: Db, tenantId: string, userId: string, kind: ChannelKind): Promise<{ addressTail: string; linkedAt: Date } | null> {
  const r = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT address, verified_at FROM person_channel WHERE user_id = $1 AND kind = $2 AND verified_at IS NOT NULL`, [userId, kind])).rows[0]);
  return r ? { addressTail: String(r.address).slice(-4), linkedAt: r.verified_at } : null;
}

/**
 * The person behind an address, or null: not linked, not verified and opted in, deactivated, or their company is not active. Nothing about the
 * message decides this: only a binding made on the web. Marks the chat as just heard from.
 */
export async function personByAddress(db: Db, kind: ChannelKind, address: string, now = new Date()): Promise<LinkedPerson | null> {
  if (!validAddress(kind, address)) return null;
  const reg = (await db.query(`SELECT tenant_id FROM channel_registry WHERE kind = $1 AND address_hash = $2`, [kind, addressHash(address)])).rows[0];
  if (!reg) return null;
  if (((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [reg.tenant_id])).rows[0]?.status ?? 'active') !== 'active') return null;
  return withTenant(db, reg.tenant_id, async (tx) => {
    const r = (await tx.query(
      `SELECT pc.id AS pc_id, pc.last_inbound_at, u.id, u.role, u.department, u.shipment_scope, u.email, u.display_name, u.timezone, u.status, u.capabilities, d.functions AS department_functions
       FROM person_channel pc JOIN app_user u ON u.id = pc.user_id AND u.tenant_id = pc.tenant_id
       LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id
       WHERE pc.kind = $1 AND pc.address = $2 AND pc.verified_at IS NOT NULL AND pc.opted_in_at IS NOT NULL`, [kind, address])).rows[0];
    if (!r || r.status !== 'active') return null;
    await tx.query(`UPDATE person_channel SET last_inbound_at = $2 WHERE id = $1`, [r.pc_id, now]);
    return {
      personChannelId: r.pc_id, kind, address, userId: r.id, tenantId: reg.tenant_id, role: r.role, scope: r.shipment_scope, department: isDepartment(r.department) ? r.department : null,
      functions: functionsOf(r.department_functions, r.department), capabilities: r.capabilities ?? [], displayName: r.display_name, email: r.email, timezone: r.timezone ?? null,
      previousInboundAt: r.last_inbound_at ?? null,
    } satisfies LinkedPerson;
  });
}

/** The person behind a user id on a channel (to send THEM something), or null: not linked, not verified and opted in, deactivated, or their company is not active. Never marks the chat as heard from. */
export async function personByUser(db: Db, tenantId: string, userId: string, kind: ChannelKind): Promise<LinkedPerson | null> {
  if (((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0]?.status ?? 'active') !== 'active') return null;
  return withTenant(db, tenantId, async (tx) => {
    const r = (await tx.query(
      `SELECT pc.id AS pc_id, pc.address, pc.last_inbound_at, u.id, u.role, u.department, u.shipment_scope, u.email, u.display_name, u.timezone, u.status, u.capabilities, d.functions AS department_functions
       FROM person_channel pc JOIN app_user u ON u.id = pc.user_id AND u.tenant_id = pc.tenant_id
       LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id
       WHERE pc.kind = $1 AND pc.user_id = $2 AND pc.verified_at IS NOT NULL AND pc.opted_in_at IS NOT NULL`, [kind, userId])).rows[0];
    if (!r || r.status !== 'active') return null;
    return {
      personChannelId: r.pc_id, kind, address: r.address, userId: r.id, tenantId, role: r.role, scope: r.shipment_scope, department: isDepartment(r.department) ? r.department : null,
      functions: functionsOf(r.department_functions, r.department), capabilities: r.capabilities ?? [], displayName: r.display_name, email: r.email, timezone: r.timezone ?? null,
      previousInboundAt: r.last_inbound_at ?? null,
    } satisfies LinkedPerson;
  });
}

/** True the first time a provider's message id is seen on a channel (providers redeliver until they get a 200). Covers senders who are not linked too. */
export async function firstTimeSeen(db: Db, kind: ChannelKind, providerId: string): Promise<boolean> {
  const r = await db.query(`INSERT INTO channel_seen (kind, provider_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [kind, providerId]);
  if (Math.random() < 0.01) await db.query(`DELETE FROM channel_seen WHERE received_at < now() - interval '3 days'`).catch(() => undefined);
  return (r.rowCount ?? 0) > 0;
}
