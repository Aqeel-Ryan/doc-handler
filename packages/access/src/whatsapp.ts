import { randomInt } from 'node:crypto';
import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { sha256 } from './auth.ts';
import { functionsOf } from './company-departments.ts';
import { isDepartment, type Department } from './departments.ts';
import type { Role } from './permissions.ts';

/**
 * A person's WhatsApp number, linked to their account by a one-time code they make while signed in on the web and then send from
 * that phone. The number then speaks as that person: same role, department and shipment scope, nothing more. One number, one person.
 */

export const LINK_CODE_MINUTES = 10;
// No 0/O, 1/I/L: a code is read off a screen and typed into a phone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

/** "abcd efgh", "ABCD-EFGH" and "abcdefgh" are the same code. */
export const normaliseCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const looksLikeCode = (s: string) => new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(normaliseCode(s));
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
/** WhatsApp's own number format is digits only; this accepts what a person might type. */
export const digitsOnly = (s: string) => s.replace(/\D/g, '');

export interface WhatsappLink { phone: string; linkedAt: Date; lastInboundAt: Date | null }

export async function whatsappLinkOf(db: Db, userId: string): Promise<WhatsappLink | null> {
  const r = (await db.query(`SELECT phone, linked_at, last_inbound_at FROM whatsapp_link WHERE user_id = $1`, [userId])).rows[0];
  return r ? { phone: r.phone, linkedAt: r.linked_at, lastInboundAt: r.last_inbound_at } : null;
}

/** A fresh code for this person (any earlier unused one stops working). Shown once; only its hash is kept. */
export async function createLinkCode(db: Db, tenantId: string, userId: string, now = new Date()): Promise<{ code: string; expiresAt: Date }> {
  const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]!).join('');
  const expiresAt = new Date(now.getTime() + LINK_CODE_MINUTES * 60_000);
  await db.query(`UPDATE whatsapp_link_code SET used_at = $2 WHERE user_id = $1 AND used_at IS NULL`, [userId, now]);
  await db.query(`INSERT INTO whatsapp_link_code (code_hash, tenant_id, user_id, expires_at) VALUES ($1, $2, $3, $4)`, [sha256(normaliseCode(code)), tenantId, userId, expiresAt]);
  return { code, expiresAt };
}

export type LinkResult = { ok: true; userId: string; tenantId: string; replaced: boolean } | { ok: false; reason: 'invalid' };

/**
 * Sends the code from `phone`: links that number to the code's person. A code works once. The number's earlier owner (if any) and the
 * person's earlier number (if any) are replaced: a person who changes phone just makes a new code.
 */
export async function redeemLinkCode(db: Db, phone: string, rawCode: string, now = new Date()): Promise<LinkResult> {
  if (!/^[0-9]{7,15}$/.test(phone)) return { ok: false, reason: 'invalid' };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const c = (await client.query(
      `UPDATE whatsapp_link_code SET used_at = $2 WHERE code_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING tenant_id, user_id`,
      [sha256(normaliseCode(rawCode)), now])).rows[0];
    const active = c && (await client.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [c.tenant_id])).rows[0]?.status !== 'closed';
    if (!c || !active) { await client.query('ROLLBACK'); return { ok: false, reason: 'invalid' }; }
    const had = (await client.query(`DELETE FROM whatsapp_link WHERE phone = $1 OR user_id = $2 RETURNING phone`, [phone, c.user_id])).rowCount ?? 0;
    await client.query(`INSERT INTO whatsapp_link (phone, tenant_id, user_id, last_inbound_at) VALUES ($1, $2, $3, $4)`, [phone, c.tenant_id, c.user_id, now]);
    await client.query('COMMIT');
    await withTenant(db, c.tenant_id, (tx) => audit(tx, { actor: `user:${c.user_id}`, action: 'whatsapp.linked', entity: 'user', entityId: c.user_id, data: { phone_tail: phone.slice(-4) } }));
    return { ok: true, userId: c.user_id, tenantId: c.tenant_id, replaced: had > 0 };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function unlinkWhatsapp(db: Db, tenantId: string, userId: string): Promise<boolean> {
  const n = (await db.query(`DELETE FROM whatsapp_link WHERE user_id = $1 AND tenant_id = $2`, [userId, tenantId])).rowCount ?? 0;
  await db.query(`UPDATE whatsapp_link_code SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [userId]);
  if (n) await withTenant(db, tenantId, (tx) => audit(tx, { actor: `user:${userId}`, action: 'whatsapp.unlinked', entity: 'user', entityId: userId }));
  return n > 0;
}

/** The person behind a number, or null (not linked, deactivated, or their company is not active). Marks the number as just heard from. */
export interface LinkedPerson {
  phone: string; userId: string; tenantId: string; role: Role; scope: 'all' | 'assigned'; department: Department | null; functions: Department[];
  displayName: string; email: string; timezone: string | null;
}
export async function personByPhone(db: Db, phone: string, now = new Date()): Promise<LinkedPerson | null> {
  const l = (await db.query(`SELECT tenant_id, user_id FROM whatsapp_link WHERE phone = $1`, [phone])).rows[0];
  if (!l) return null;
  if (((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [l.tenant_id])).rows[0]?.status ?? 'active') !== 'active') return null;
  const u = await withTenant(db, l.tenant_id, async (tx) => (await tx.query(
    `SELECT u.id, u.role, u.department, u.shipment_scope, u.email, u.display_name, u.timezone, u.status, d.functions AS department_functions
     FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.id = $1`, [l.user_id])).rows[0]);
  if (!u || u.status !== 'active') return null;
  await db.query(`UPDATE whatsapp_link SET last_inbound_at = $2 WHERE phone = $1`, [phone, now]);
  return {
    phone, userId: u.id, tenantId: l.tenant_id, role: u.role, scope: u.shipment_scope, department: isDepartment(u.department) ? u.department : null,
    functions: functionsOf(u.department_functions, u.department), displayName: u.display_name, email: u.email, timezone: u.timezone ?? null,
  };
}

/** True the first time a WhatsApp message id is seen (WhatsApp redelivers until it gets a 200). */
export async function firstTimeSeen(db: Db, wamid: string): Promise<boolean> {
  const r = await db.query(`INSERT INTO whatsapp_seen (wamid) VALUES ($1) ON CONFLICT DO NOTHING`, [wamid]);
  if (Math.random() < 0.01) await db.query(`DELETE FROM whatsapp_seen WHERE received_at < now() - interval '3 days'`).catch(() => undefined);
  return (r.rowCount ?? 0) > 0;
}
