import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { AuthError, HANDLE_RE, signOutEverywhere } from './auth.ts';
import { isRole, type Role } from './permissions.ts';

/**
 * Team administration (Owner only; the API checks team.manage). Every invite revocation, role change,
 * deactivation and reviewer change is audited here.
 */

export async function listTeam(tx: Tx) {
  return {
    users: (await tx.query(
      `SELECT id, email, display_name AS "displayName", handle, role, status, sanctions_reviewer AS "sanctionsReviewer", created_at AS "createdAt"
       FROM app_user ORDER BY status, display_name`)).rows as { id: string; email: string; displayName: string; handle: string | null; role: Role; status: 'active' | 'deactivated'; sanctionsReviewer: boolean; createdAt: Date }[],
    invites: (await tx.query(
      `SELECT id, email, role, expires_at AS "expiresAt" FROM auth_token
       WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`)).rows as { id: string; email: string; role: Role; expiresAt: Date }[],
  };
}

/** False when there is no open invite with that id. */
export async function revokeInvite(tx: Tx, id: string, actor: string): Promise<boolean> {
  const r = await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND used_at IS NULL AND revoked_at IS NULL RETURNING email`, [id]);
  if (!r.rowCount) return false;
  await audit(tx, { actor, action: 'user.invite_revoked', entity: 'user', entityId: null, data: { email: r.rows[0].email } });
  return true;
}

export interface UserPatch { role?: Role; handle?: string | null; status?: 'active' | 'deactivated'; sanctionsReviewer?: boolean }

const HANDLE_HELP = 'A handle is lower-case letters, digits, dot, dash or underscore, up to 31 characters.';

/**
 * Applies only the fields that change; null when there is no such user. Deactivation also signs the person out everywhere.
 * The database refuses to remove or demote the last Owner (trigger error "last_owner..."): that becomes AuthError('last_owner').
 */
export async function updateUser(tx: Tx, id: string, patch: UserPatch, actor: string) {
  const before = (await tx.query(`SELECT id, role, handle, status, sanctions_reviewer FROM app_user WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!before) return null;
  if (patch.role !== undefined && !isRole(patch.role)) throw new AuthError('invalid', 'Unknown role.');
  if (patch.status !== undefined && patch.status !== 'active' && patch.status !== 'deactivated') throw new AuthError('invalid', 'Unknown status.');
  if (patch.handle != null && !HANDLE_RE.test(patch.handle)) throw new AuthError('invalid', HANDLE_HELP);
  const want: Record<string, unknown> = { role: patch.role, handle: patch.handle, status: patch.status, sanctions_reviewer: patch.sanctionsReviewer };
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const [k, v] of Object.entries(want)) {
    if (v !== undefined && v !== before[k]) { vals.push(v); sets.push(`${k} = $${vals.length}`); }
  }
  if (!sets.length) return before;
  let after;
  try {
    after = (await tx.query(`UPDATE app_user SET ${sets.join(', ')} WHERE id = $1 RETURNING id, role, handle, status, sanctions_reviewer`, vals)).rows[0];
  } catch (e) {
    const err = e as { code?: string; message?: string; constraint?: string };
    if (err.message?.startsWith('last_owner')) throw new AuthError('last_owner', 'There must always be one active Owner. Make someone else an Owner first.');
    if (err.code === '23505' && err.constraint === 'app_user_handle_uq') throw new AuthError('exists', 'Someone already uses that handle.');
    throw e;
  }
  if (patch.role && patch.role !== before.role) await audit(tx, { actor, action: 'user.role_changed', entity: 'user', entityId: id, data: { from: before.role, to: patch.role } });
  if (patch.handle !== undefined && patch.handle !== before.handle) await audit(tx, { actor, action: 'user.handle_changed', entity: 'user', entityId: id, data: { from: before.handle, to: patch.handle } });
  if (patch.sanctionsReviewer !== undefined && patch.sanctionsReviewer !== before.sanctions_reviewer) {
    await audit(tx, { actor, action: patch.sanctionsReviewer ? 'user.sanctions_reviewer_granted' : 'user.sanctions_reviewer_revoked', entity: 'user', entityId: id });
  }
  if (patch.status && patch.status !== before.status) {
    await audit(tx, { actor, action: patch.status === 'deactivated' ? 'user.deactivated' : 'user.reactivated', entity: 'user', entityId: id });
    if (patch.status === 'deactivated') await signOutEverywhere(tx, id);
  }
  return after;
}

/** A person's own profile (PATCH /me): name, language, handle. Null when there is no such user. */
export async function updateProfile(tx: Tx, id: string, patch: { displayName?: string; language?: 'en' | 'ar'; handle?: string | null }) {
  const name = patch.displayName?.trim();
  if (patch.displayName !== undefined && (!name || name.length > 120)) throw new AuthError('invalid', 'Please enter your name.');
  if (patch.language !== undefined && patch.language !== 'en' && patch.language !== 'ar') throw new AuthError('invalid', 'Unknown language.');
  if (patch.handle != null && !HANDLE_RE.test(patch.handle)) throw new AuthError('invalid', HANDLE_HELP);
  const want: Record<string, unknown> = { display_name: name, language: patch.language, handle: patch.handle };
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const [k, v] of Object.entries(want)) if (v !== undefined) { vals.push(v); sets.push(`${k} = $${vals.length}`); }
  if (!sets.length) return (await tx.query(`SELECT id FROM app_user WHERE id = $1`, [id])).rows[0] ?? null;
  try {
    return (await tx.query(`UPDATE app_user SET ${sets.join(', ')} WHERE id = $1 RETURNING id, display_name, language, handle`, vals)).rows[0] ?? null;
  } catch (e) {
    if ((e as { constraint?: string }).constraint === 'app_user_handle_uq') throw new AuthError('exists', 'Someone already uses that handle.');
    throw e;
  }
}
