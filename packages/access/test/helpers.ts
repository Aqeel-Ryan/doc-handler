import { randomUUID } from 'node:crypto';
import { createPool, withTenant, type Db } from '@spot/db';
import { acceptInvite, AuthError, createCompany, createUser, fromBase32, hotp, totpStep, type Role } from '../src/index.ts';

// Synthetic data only.
export const PASSWORD = 'correct horse battery 1';
export const wrong = 'not the password at all';

export const connect = (): Db => createPool(process.env.DATABASE_URL);

export const uniqueEmail = (p = 'user') => `${p}.${randomUUID().slice(0, 8)}@example.test`;

/** A company with its Admin (made the real way: createCompany, then the invite is accepted) and one Owner (made by createUser). Each is the last holder of their role. */
export async function newCompany(db: Db, name = 'Test Freight') {
  const adminEmail = uniqueEmail('admin');
  const c = await createCompany(db, { name, country: 'QA', adminEmail }, 'system:test');
  const s = await acceptInvite(db, c.inviteToken, 'Test Admin', PASSWORD);
  const email = uniqueEmail('owner');
  const id = await withTenant(db, c.tenantId, (tx) => createUser(tx, { email, displayName: 'Test Owner', role: 'owner', password: PASSWORD }, 'system:test'));
  return { tenantId: c.tenantId, owner: { id, email }, admin: { id: s.userId, email: adminEmail } };
}

export async function newUser(db: Db, tenantId: string, role: Role, extra: { handle?: string; sanctionsReviewer?: boolean } = {}) {
  const email = uniqueEmail(role);
  const id = await withTenant(db, tenantId, (tx) => createUser(tx, { email, displayName: `Test ${role}`, role, password: PASSWORD, ...extra }, 'system:test'));
  return { id, email };
}

export const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e instanceof AuthError ? e.code : `other:${(e as Error).message}`));
export const tally = (xs: string[]) => xs.reduce<Record<string, number>>((a, x) => ({ ...a, [x]: (a[x] ?? 0) + 1 }), {});

export const auditCount = (db: Db, tenantId: string, entityId: string, action: string) =>
  withTenant(db, tenantId, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM audit_entry WHERE entity_id = $1 AND action = $2`, [entityId, action])).rows[0].n));

export const totp = (secret: string, now: Date, offset = 0) => hotp(fromBase32(secret), totpStep(now) + offset);
/** A six-digit code that is not valid at `now` (or one step either side). */
export function wrongCode(secret: string, now: Date): string {
  const good = [-1, 0, 1].map((o) => totp(secret, now, o));
  let c = '';
  do { c = String(Math.floor(Math.random() * 1e6)).padStart(6, '0'); } while (good.includes(c));
  return c;
}
