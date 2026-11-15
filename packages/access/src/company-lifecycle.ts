import { verify } from '@node-rs/argon2';
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { AuthError, signOutEverywhere } from './auth.ts';

/**
 * Leaving a company, closing it, suspending it, reopening it. A closed company keeps its data for RETENTION_DAYS (so a mistake can
 * be undone), then tools/scripts/purge-closed.ts deletes it. Nothing here deletes data.
 */

export const RETENTION_DAYS = 30;
export type CompanyStatus = 'active' | 'suspended' | 'closed' | 'purged';

/** Lets the last-Owner rule step aside for this transaction only (closing a company, or the operator removing an Owner). */
export const allowLastOwnerChange = (tx: Tx) => tx.query(`SELECT set_config('marsa.closing_company', 'on', true)`);

export async function verifyPassword(db: Db, userId: string, password: string): Promise<boolean> {
  const c = (await db.query(`SELECT password_hash FROM auth_credential WHERE user_id = $1`, [userId])).rows[0];
  return !!c && (await verify(c.password_hash, password).catch(() => false));
}

export async function companyStatus(db: Db | Tx, tenantId: string): Promise<{ status: CompanyStatus; name: string | null; purgeAfter: Date | null }> {
  const r = (await db.query(`SELECT status, name, purge_after FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0];
  return { status: (r?.status ?? 'active') as CompanyStatus, name: r?.name ?? null, purgeAfter: r?.purge_after ?? null };
}

/**
 * A person leaves: their account is deactivated (history stays, because audit entries and messages point to them) and they are
 * signed out everywhere. The only Owner cannot leave: make someone else an Owner, or close the company.
 */
export async function leaveCompany(db: Db, tenantId: string, userId: string, password: string): Promise<void> {
  if (!(await verifyPassword(db, userId, password))) throw new AuthError('invalid', 'Your password is not right.');
  try {
    await withTenant(db, tenantId, async (tx) => {
      const r = await tx.query(`UPDATE app_user SET status = 'deactivated', deactivated_reason = 'left' WHERE id = $1 AND status = 'active' RETURNING role`, [userId]);
      if (!r.rowCount) throw new AuthError('not_found', 'This account is already closed.');
      await audit(tx, { actor: `user:${userId}`, action: 'user.left', entity: 'user', entityId: userId, data: { role: r.rows[0].role } });
      await signOutEverywhere(tx, userId);
    });
  } catch (e) {
    if ((e as { message?: string }).message?.startsWith('last_owner')) {
      throw new AuthError('last_owner', 'You are the only Owner. Make someone else an Owner first, or close the company.');
    }
    throw e;
  }
}

/** Closes the company inside a tenant transaction: everyone deactivated, every session revoked, retention clock started. */
export async function closeTenant(tx: Tx, tenantId: string, by: string, reason: string | null, now = new Date()): Promise<{ purgeAfter: Date; people: number }> {
  await allowLastOwnerChange(tx);
  const people = await tx.query(`UPDATE app_user SET status = 'deactivated', deactivated_reason = 'company_closed' WHERE status = 'active'`);
  await tx.query(`UPDATE auth_session SET revoked_at = now() WHERE tenant_id = $1 AND revoked_at IS NULL`, [tenantId]);
  const purgeAfter = new Date(now.getTime() + RETENTION_DAYS * 86_400_000);
  await tx.query(`UPDATE tenant_directory SET status = 'closed', status_reason = $2, status_by = $3, status_at = $4, purge_after = $5 WHERE tenant_id = $1`, [tenantId, reason, by, now, purgeAfter]);
  await audit(tx, { actor: by, action: 'company.closed', entity: 'tenant', entityId: tenantId, data: { reason, people: people.rowCount, purge_after: purgeAfter } });
  return { purgeAfter, people: people.rowCount ?? 0 };
}

export async function suspendTenant(tx: Tx, tenantId: string, by: string, reason: string, now = new Date()): Promise<void> {
  await tx.query(`UPDATE auth_session SET revoked_at = now() WHERE tenant_id = $1 AND revoked_at IS NULL`, [tenantId]);
  await tx.query(`UPDATE tenant_directory SET status = 'suspended', status_reason = $2, status_by = $3, status_at = $4 WHERE tenant_id = $1`, [tenantId, reason, by, now]);
  await audit(tx, { actor: by, action: 'company.suspended', entity: 'tenant', entityId: tenantId, data: { reason } });
}

/** Back to active from suspended or closed (not once purged). Everyone the closure deactivated is restored; people who left stay left. */
export async function reopenTenant(tx: Tx, tenantId: string, by: string, now = new Date()): Promise<number> {
  const st = await companyStatus(tx, tenantId);
  if (st.status === 'purged') throw new AuthError('invalid', 'This company’s data has been deleted and cannot be reopened.');
  if (st.status === 'active') throw new AuthError('invalid', 'This company is already active.');
  const back = await tx.query(`UPDATE app_user SET status = 'active', deactivated_reason = NULL WHERE status = 'deactivated' AND deactivated_reason = 'company_closed'`);
  await tx.query(`UPDATE tenant_directory SET status = 'active', status_reason = NULL, status_by = $2, status_at = $3, purge_after = NULL WHERE tenant_id = $1`, [tenantId, by, now]);
  await audit(tx, { actor: by, action: 'company.reopened', entity: 'tenant', entityId: tenantId, data: { people_restored: back.rowCount } });
  return back.rowCount ?? 0;
}

/** An Owner closes their own company: they must be an active Owner, type the company's name and give their password. */
export async function closeCompany(db: Db, tenantId: string, userId: string, a: { companyName: string; password: string; reason?: string | null }, now = new Date()) {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const st = await companyStatus(db, tenantId);
  if (st.status !== 'active') throw new AuthError('invalid', 'This company is not active.');
  if (!st.name || norm(a.companyName) !== norm(st.name)) throw new AuthError('invalid', 'Type the company name exactly as shown to confirm.');
  if (!(await verifyPassword(db, userId, a.password))) throw new AuthError('invalid', 'Your password is not right.');
  return withTenant(db, tenantId, async (tx) => {
    const me = (await tx.query(`SELECT role FROM app_user WHERE id = $1 AND status = 'active'`, [userId])).rows[0];
    if (me?.role !== 'owner') throw new AuthError('forbidden', 'Only an Owner can close the company.');
    return closeTenant(tx, tenantId, `user:${userId}`, a.reason?.trim().slice(0, 500) || null, now);
  });
}
