import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { newToken, sha256, signOutEverywhere } from './auth.ts';
import { defaultScopeFor, isDepartment, needsDepartment, type Department } from './departments.ts';
import { AuthError } from './auth.ts';
import type { Role } from './permissions.ts';

/**
 * Team administration (Owner only; the API checks team.manage). Every invite revocation, role change,
 * scope change, deactivation and service login change is audited here.
 */

export async function listTeam(tx: Tx) {
  return {
    users: (await tx.query(
      `SELECT u.id, u.email, u.display_name, u.role, u.department, u.shipment_scope, u.status, u.email_verified_at, u.created_at,
              (SELECT max(last_seen_at) FROM auth_session s WHERE s.user_id = u.id) AS last_seen_at
       FROM app_user u ORDER BY u.status, u.display_name`)).rows,
    invites: (await tx.query(
      `SELECT id, email, role, department, created_at, expires_at FROM auth_token
       WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`)).rows,
    services: (await tx.query(
      `SELECT id, name, permissions, created_at, rotated_at, revoked_at FROM service_account WHERE tenant_id = app_current_tenant() ORDER BY name`)).rows,
  };
}

/** Active people, by name (assignment pickers). */
export async function activePeople(tx: Tx) {
  return (await tx.query(`SELECT id, display_name, email, role, department FROM app_user WHERE status = 'active' ORDER BY display_name`)).rows;
}

/** False when there is no open invite with that id. */
export async function revokeInvite(tx: Tx, id: string, actor: string): Promise<boolean> {
  const r = await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND used_at IS NULL AND revoked_at IS NULL RETURNING email`, [id]);
  if (!r.rowCount) return false;
  await audit(tx, { actor, action: 'user.invite_revoked', entity: 'user', entityId: null, data: { email: r.rows[0].email } });
  return true;
}

export interface UserPatch { role?: Role; department?: Department | null; shipment_scope?: 'all' | 'assigned'; status?: 'active' | 'deactivated' }

/**
 * Applies only the fields that change; null when there is no such user. Deactivation also signs the
 * person out everywhere. The database refuses to remove or demote the last Owner (error "last_owner…").
 */
export async function updateUser(tx: Tx, id: string, patch: UserPatch, actor: string) {
  const before = (await tx.query(`SELECT id, role, department, shipment_scope, status FROM app_user WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!before) return null;
  if (patch.department != null && !isDepartment(patch.department)) throw new AuthError('invalid', 'Unknown department.');
  const finalRole = patch.role ?? before.role;
  const finalDept = patch.department === undefined ? before.department : patch.department;
  if (needsDepartment(finalRole) && !finalDept) throw new AuthError('invalid', 'A team member needs a department.');
  // Moving a team member to another department moves their shipment scope with it, unless the Owner set a scope in the same change.
  if (patch.shipment_scope === undefined && finalRole === 'staff' && patch.department !== undefined && patch.department !== before.department) {
    patch = { ...patch, shipment_scope: defaultScopeFor(finalRole, finalDept) };
  }
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const k of ['role', 'department', 'shipment_scope', 'status'] as const) {
    if (patch[k] !== undefined && patch[k] !== before[k]) { vals.push(patch[k]); sets.push(`${k} = $${vals.length}`); }
  }
  if (!sets.length) return before;
  const after = (await tx.query(`UPDATE app_user SET ${sets.join(', ')} WHERE id = $1 RETURNING id, role, department, shipment_scope, status`, vals)).rows[0];
  if (patch.role && patch.role !== before.role) await audit(tx, { actor, action: 'user.role_changed', entity: 'user', entityId: id, data: { from: before.role, to: patch.role } });
  if (patch.department !== undefined && patch.department !== before.department) await audit(tx, { actor, action: 'user.department_changed', entity: 'user', entityId: id, data: { from: before.department, to: patch.department } });
  if (patch.shipment_scope && patch.shipment_scope !== before.shipment_scope) await audit(tx, { actor, action: 'user.scope_changed', entity: 'user', entityId: id, data: { from: before.shipment_scope, to: patch.shipment_scope } });
  if (patch.status && patch.status !== before.status) {
    await audit(tx, { actor, action: patch.status === 'deactivated' ? 'user.deactivated' : 'user.reactivated', entity: 'user', entityId: id });
    if (patch.status === 'deactivated') await signOutEverywhere(tx, id);
  }
  return after;
}

/** The token is returned once and only its hash is stored. A duplicate name fails with Postgres code 23505. */
export async function createServiceAccount(tx: Tx, name: string, permissions: string[], actor: string) {
  const token = newToken();
  const id = (await tx.query(
    `INSERT INTO service_account (tenant_id, name, token_hash, permissions, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`,
    [name, sha256(token), permissions, actor])).rows[0].id;
  await audit(tx, { actor, action: 'service.created', entity: 'service_account', entityId: id, data: { name, permissions } });
  return { id, name, token };
}

/** False when there is no active service login with that id. */
export async function revokeServiceAccount(tx: Tx, id: string, actor: string): Promise<boolean> {
  const r = await tx.query(`UPDATE service_account SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND revoked_at IS NULL RETURNING name`, [id]);
  if (!r.rowCount) return false;
  await audit(tx, { actor, action: 'service.revoked', entity: 'service_account', entityId: id, data: { name: r.rows[0].name } });
  return true;
}

/** The guided first shipment: done (finished or skipped) or shown again. */
export async function setOnboardingDone(tx: Tx, userId: string, done: boolean): Promise<void> {
  await tx.query(`UPDATE app_user SET onboarding_done_at = CASE WHEN $2 THEN coalesce(onboarding_done_at, now()) END WHERE id = $1`, [userId, done]);
}
