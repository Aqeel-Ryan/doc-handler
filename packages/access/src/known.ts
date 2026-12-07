import { createHash, randomBytes } from 'node:crypto';
import { withTenant, type Db } from '@spot/db';

/**
 * KNOWN DEVICES AND SOURCES (docs/records/LOCKOUT-PROPOSAL.md, migration 0063).
 *  - A source is the client address the trusted proxy gave (`clientIp`); IPv6 is counted per /64 (one customer holds a whole /64), so an outsider cannot get a fresh source by changing the last digits.
 *  - A KNOWN DEVICE is a browser holding the `spot_device` cookie issued to the account after a FULL sign-in (password and, where it has one, the code): 60 days, a random 32-byte token of which only
 *    the SHA-256 is kept. A KNOWN SOURCE is a source with a full sign-in on the account in the last 60 days (a hash, at most 10 per account). "Known" is either.
 *  - Both are forgotten when the account's password changes or an Owner or Admin is reset by the server procedure (the way back for a person who is refused).
 */
export const KNOWN_DAYS = 60;
export const MAX_KNOWN_SOURCES = 10;
export const MAX_KNOWN_DEVICES = 10;
export const DEVICE_COOKIE = 'spot_device';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** IPv6 is counted per /64: the first four groups, written in full. IPv4 (and an IPv4-mapped IPv6 address) is the address itself. Anything else (a name such as "unknown", "self") is returned as it is. */
export function sourceKey(ip: string): string {
  const s = ip.trim().replace(/%.*$/, '').toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (mapped) return mapped[1]!;
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return s;
  const [head, tail] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return s;
  return `${groups.slice(0, 4).map((g) => g.padStart(4, '0')).join(':')}::/64`;
}

export const deviceHash = (token: string): string => sha(`device:${token}`);
export const sourceHash = (userId: string, source: string): string => sha(`source:${userId}:${sourceKey(source)}`);

export interface Standing { deviceKey: string | null; knownSource: boolean; hasMfa: boolean }

/** What the account knows about this request: a valid device cookie of this account, and whether the source is a known one. (A device cookie of another account, or an expired one, is nothing.) */
export async function standingOf(db: Db, tenantId: string, userId: string, o: { deviceToken?: string | null; source: string; hasMfa: boolean; now: Date }): Promise<Standing> {
  const dh = o.deviceToken ? deviceHash(o.deviceToken) : null;
  const sh = sourceHash(userId, o.source);
  const rows = (await withTenant(db, tenantId, (tx) => tx.query(
    `SELECT kind, key_hash FROM signin_known WHERE user_id = $1 AND expires_at > $2 AND key_hash = ANY($3::text[])`, [userId, o.now, [sh, ...(dh ? [dh] : [])]]))).rows;
  return { deviceKey: dh && rows.some((r) => r.kind === 'device' && r.key_hash === dh) ? dh : null, knownSource: rows.some((r) => r.kind === 'source' && r.key_hash === sh), hasMfa: o.hasMfa };
}

export interface FullSignIn { deviceToken: string; knownDevice: boolean; newSource: boolean }

/** A full sign-in happened: remember the device (issue a cookie when there is no valid one) and the source (at most 10; the oldest goes). `newSource` is true only when the account knew other sources already. */
export async function recordFullSignIn(db: Db, tenantId: string, userId: string, o: { deviceToken?: string | null; source: string; now: Date }): Promise<FullSignIn> {
  return withTenant(db, tenantId, async (tx) => {
    const exp = new Date(o.now.getTime() + KNOWN_DAYS * 86_400_000);
    const sh = sourceHash(userId, o.source);
    const had = (await tx.query(`SELECT kind, key_hash FROM signin_known WHERE user_id = $1 AND expires_at > $2`, [userId, o.now])).rows;
    const dh = o.deviceToken ? deviceHash(o.deviceToken) : null;
    const knownDevice = !!dh && had.some((r) => r.kind === 'device' && r.key_hash === dh);
    const newSource = had.some((r) => r.kind === 'source') && !had.some((r) => r.kind === 'source' && r.key_hash === sh);
    let token = o.deviceToken ?? '';
    if (knownDevice) await tx.query(`UPDATE signin_known SET last_used_at = $3, expires_at = $4 WHERE user_id = $1 AND kind = 'device' AND key_hash = $2`, [userId, dh, o.now, exp]);
    else {
      token = randomBytes(32).toString('base64url');
      await tx.query(`INSERT INTO signin_known (tenant_id, user_id, kind, key_hash, created_at, last_used_at, expires_at) VALUES (app_current_tenant(), $1, 'device', $2, $3, $3, $4)`, [userId, deviceHash(token), o.now, exp]);
    }
    await tx.query(
      `INSERT INTO signin_known (tenant_id, user_id, kind, key_hash, created_at, last_used_at, expires_at) VALUES (app_current_tenant(), $1, 'source', $2, $3, $3, $4)
       ON CONFLICT (user_id, kind, key_hash) DO UPDATE SET last_used_at = EXCLUDED.last_used_at, expires_at = EXCLUDED.expires_at`, [userId, sh, o.now, exp]);
    for (const [kind, max] of [['source', MAX_KNOWN_SOURCES], ['device', MAX_KNOWN_DEVICES]] as const) {
      await tx.query(
        `DELETE FROM signin_known WHERE id IN (SELECT id FROM signin_known WHERE user_id = $1 AND kind = $2 ORDER BY last_used_at DESC, created_at DESC OFFSET $3)`, [userId, kind, max]);
    }
    return { deviceToken: token, knownDevice, newSource };
  });
}

/** The password changed (or the server procedure reset the account): every known device and source is forgotten. */
export async function forgetKnown(db: Db, tenantId: string, userId: string): Promise<void> {
  await withTenant(db, tenantId, (tx) => tx.query(`DELETE FROM signin_known WHERE user_id = $1`, [userId]));
}

/**
 * The Admin's "Clear sign-in limits" for one person (the way back for a person refused as an unknown source): the delays, the attack state, the shared budget and the code counters of the account are cleared.
 * Known devices and sources are NOT touched (they only ever help the person). The caller audits it.
 */
export async function clearSignInLimits(db: Db, tenantId: string, userId: string): Promise<{ email: string } | null> {
  const u = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT email FROM app_user WHERE id = $1`, [userId]))).rows[0];
  if (!u) return null;
  const subject = createHash('sha256').update(String(u.email).trim().toLowerCase()).digest('hex');
  await db.query(`DELETE FROM signin_fail WHERE kind = 'user' AND subject = $1`, [subject]);
  await db.query(`DELETE FROM rate_hit WHERE key LIKE '%:' || $1 OR key LIKE 'mfa-fail:%:' || $2 || ':%' OR key LIKE 'mfa-own:%:' || $2 || '%'`, [subject, userId]);
  return { email: u.email };
}
