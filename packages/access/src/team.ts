import type { Tx } from '@spot/db';
import { addTimeline, audit } from '@spot/kernel';
import { AuthError, HANDLE_RE, signOutEverywhere } from './auth.ts';
import { isRole, type Role } from './permissions.ts';

/**
 * Team administration (the Admin only; the API checks team.manage). Every invite revocation, role change,
 * deactivation and reviewer change is audited here.
 */

export type TeamUser = { id: string; email: string; displayName: string; handle: string | null; role: Role; status: 'active' | 'deactivated'; sanctionsReviewer: boolean; alsoCoordinator: boolean; managerId: string | null; createdAt: Date };

export async function listTeam(tx: Tx) {
  return {
    users: (await tx.query(
      `SELECT id, email, display_name AS "displayName", handle, role, status, sanctions_reviewer AS "sanctionsReviewer", also_coordinator AS "alsoCoordinator", manager_id AS "managerId", created_at AS "createdAt"
       FROM app_user ORDER BY status, display_name`)).rows as TeamUser[],
    invites: (await tx.query(
      `SELECT id, email, role, also_coordinator AS "alsoCoordinator", expires_at AS "expiresAt" FROM auth_token
       WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`)).rows as { id: string; email: string; role: Role; alsoCoordinator: boolean; expiresAt: Date }[],
  };
}

/** False when there is no open invite with that id. */
export async function revokeInvite(tx: Tx, id: string, actor: string): Promise<boolean> {
  const r = await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND used_at IS NULL AND revoked_at IS NULL RETURNING email`, [id]);
  if (!r.rowCount) return false;
  await audit(tx, { actor, action: 'user.invite_revoked', entity: 'user', entityId: null, data: { email: r.rows[0].email } });
  return true;
}

/** The Admin's changes to a person. Naming a sanctions reviewer is the Owner's (setSanctionsReviewer); the manager link has its own function (setManager). */
export interface UserPatch { role?: Role; handle?: string | null; status?: 'active' | 'deactivated'; alsoCoordinator?: boolean }

const HANDLE_HELP = 'A handle is lower-case letters, digits, dot, dash or underscore, up to 31 characters.';

/** Gives every open RFQ a person holds back to "unassigned" (the only way an RFQ is released): audited, on the RFQ's timeline, and the unclaimed alert can fire again. Returns how many. */
export async function releaseOpenRfqs(tx: Tx, userId: string, actor: string, why: 'deactivated'): Promise<number> {
  const rows = (await tx.query(
    `UPDATE rfq SET assignee_id = NULL, assigned_how = NULL, assigned_note = NULL, assigned_at = now(), passed_from_id = NULL, unclaimed_alerted_at = NULL, updated_at = now()
     WHERE assignee_id = $1 AND status IN ('open', 'paused') RETURNING id`, [userId])).rows;
  for (const r of rows) {
    await addTimeline(tx, { rfqId: r.id, actor, kind: 'rfq.released', data: { from: userId, why } });
    await audit(tx, { actor, action: 'rfq.released', entity: 'rfq', entityId: r.id, data: { from: userId, why } });
  }
  return rows.length;
}

const openRfqCount = async (tx: Tx, userId: string) => Number((await tx.query(`SELECT count(*)::int AS n FROM rfq WHERE assignee_id = $1 AND status IN ('open', 'paused')`, [userId])).rows[0].n);

/**
 * Applies only the fields that change; null when there is no such user. Deactivation also signs the person out everywhere and gives their open RFQs back to "unassigned",
 * in the same transaction. The database refuses to remove or demote the last Owner or the last Admin (trigger errors "last_owner..." / "last_admin...").
 * A person who works RFQs cannot be given another role while they hold open RFQs (nothing else releases an RFQ): pass them on or deactivate first.
 */
export async function updateUser(tx: Tx, id: string, patch: UserPatch, actor: string) {
  const before = (await tx.query(`SELECT id, role, handle, status, sanctions_reviewer, also_coordinator, manager_id FROM app_user WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!before) return null;
  if (patch.role !== undefined && !isRole(patch.role)) throw new AuthError('invalid', 'Unknown role.');
  if (patch.status !== undefined && patch.status !== 'active' && patch.status !== 'deactivated') throw new AuthError('invalid', 'Unknown status.');
  if (patch.handle != null && !HANDLE_RE.test(patch.handle)) throw new AuthError('invalid', HANDLE_HELP);
  const newRole: Role = patch.role ?? before.role;
  const wantFlag = newRole === 'owner' ? (patch.alsoCoordinator ?? before.also_coordinator) : false;
  if (patch.alsoCoordinator === true && newRole !== 'owner') throw new AuthError('invalid', 'Only an Owner can be marked as also a coordinator.');
  const wasWorking = before.role === 'coordinator' || (before.role === 'owner' && before.also_coordinator);
  const willWork = newRole === 'coordinator' || (newRole === 'owner' && wantFlag);
  const staysActive = (patch.status ?? before.status) === 'active';
  if (wasWorking && !willWork && staysActive && (await openRfqCount(tx, id)) > 0) throw new AuthError('invalid', 'This person still holds open RFQs. They pass them on first, or you deactivate them (their open RFQs then go to unassigned).');
  // a manager who is changed or deactivated releases their coordinators: each one is audited here before the database's safety net runs
  if (before.role === 'manager' && ((patch.role && patch.role !== 'manager') || patch.status === 'deactivated')) {
    for (const c of (await tx.query(`SELECT id FROM app_user WHERE manager_id = $1`, [id])).rows) {
      await audit(tx, { actor, action: 'user.manager_removed', entity: 'user', entityId: c.id, data: { manager: id, why: patch.status === 'deactivated' ? 'deactivated' : 'role_changed' } });
    }
  }
  const want: Record<string, unknown> = { role: patch.role, handle: patch.handle, status: patch.status, also_coordinator: wantFlag !== before.also_coordinator ? wantFlag : undefined };
  if (patch.role !== undefined && patch.role !== before.role && !willWork) want.sanctions_reviewer = false;   // a reviewer is a person who works RFQs
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const [k, v] of Object.entries(want)) {
    if (v !== undefined && v !== before[k]) { vals.push(v); sets.push(`${k} = $${vals.length}`); }
  }
  if (!sets.length) return before;
  let after;
  try {
    after = (await tx.query(`UPDATE app_user SET ${sets.join(', ')} WHERE id = $1 RETURNING id, role, handle, status, sanctions_reviewer, also_coordinator, manager_id`, vals)).rows[0];
  } catch (e) {
    const err = e as { code?: string; message?: string; constraint?: string };
    if (err.message?.startsWith('last_owner')) throw new AuthError('last_owner', 'There must always be one active Owner. Make someone else an Owner first.');
    if (err.message?.startsWith('last_admin')) throw new AuthError('last_admin', 'There must always be one active Admin. Make someone else an Admin first.');
    if (err.code === '23505' && err.constraint === 'app_user_handle_uq') throw new AuthError('exists', 'Someone already uses that handle.');
    throw e;
  }
  if (patch.role && patch.role !== before.role) await audit(tx, { actor, action: 'user.role_changed', entity: 'user', entityId: id, data: { from: before.role, to: patch.role } });
  // round 4.4: a role that may not have a staff line (a plain Owner, the Admin) loses the link and the stored number at once
  if ((patch.role && patch.role !== before.role) || after.also_coordinator !== before.also_coordinator) {
    const keeps = after.role === 'coordinator' || after.role === 'manager' || (after.role === 'owner' && after.also_coordinator);
    if (!keeps && (await tx.query(`DELETE FROM whatsapp_identity WHERE user_id = $1`, [id])).rowCount) await audit(tx, { actor, action: 'whatsapp.unlinked', entity: 'user', entityId: id, data: { why: 'role_changed' } });
  }
  if (after.also_coordinator !== before.also_coordinator) await audit(tx, { actor, action: after.also_coordinator ? 'user.also_coordinator_granted' : 'user.also_coordinator_revoked', entity: 'user', entityId: id });
  if (before.manager_id && !after.manager_id) await audit(tx, { actor, action: 'user.manager_removed', entity: 'user', entityId: id, data: { manager: before.manager_id, why: 'role_changed' } });
  if (patch.handle !== undefined && patch.handle !== before.handle) await audit(tx, { actor, action: 'user.handle_changed', entity: 'user', entityId: id, data: { from: before.handle, to: patch.handle } });
  if (before.sanctions_reviewer && !after.sanctions_reviewer) await audit(tx, { actor, action: 'user.sanctions_reviewer_revoked', entity: 'user', entityId: id, data: { why: 'role_changed' } });
  if (patch.status && patch.status !== before.status) {
    await audit(tx, { actor, action: patch.status === 'deactivated' ? 'user.deactivated' : 'user.reactivated', entity: 'user', entityId: id });
    if (patch.status === 'deactivated') {
      // round 4.4 (WHATSAPP-RECONCILE 4.4 step 1): deactivation stops the staff-line link and erases the stored number
      if ((await tx.query(`DELETE FROM whatsapp_identity WHERE user_id = $1`, [id])).rowCount) await audit(tx, { actor, action: 'whatsapp.unlinked', entity: 'user', entityId: id, data: { why: 'deactivated' } });
      await signOutEverywhere(tx, id);
      const released = await releaseOpenRfqs(tx, id, actor, 'deactivated');
      if (released) await audit(tx, { actor, action: 'user.open_rfqs_released', entity: 'user', entityId: id, data: { count: released } });
    }
  }
  return after;
}

/**
 * The Owner names (or un-names) a sanctions reviewer. Only a person who works RFQs can be one: a coordinator, or an Owner who is also a coordinator.
 * Null when there is no such user.
 */
export async function setSanctionsReviewer(tx: Tx, id: string, on: boolean, actor: string) {
  const u = (await tx.query(`SELECT id, role, also_coordinator, status, sanctions_reviewer FROM app_user WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!u) return null;
  if (on && (u.status !== 'active' || !(u.role === 'coordinator' || (u.role === 'owner' && u.also_coordinator)))) throw new AuthError('invalid', 'A sanctions reviewer is an active coordinator.');
  if (u.sanctions_reviewer !== on) {
    await tx.query(`UPDATE app_user SET sanctions_reviewer = $2 WHERE id = $1`, [id, on]);
    await audit(tx, { actor, action: on ? 'user.sanctions_reviewer_granted' : 'user.sanctions_reviewer_revoked', entity: 'user', entityId: id });
  }
  return { id, sanctionsReviewer: on };
}

/**
 * The Admin gives a coordinator a manager, or takes it away (managerId null). Needs the Managers switch on. One manager per coordinator; a manager has many.
 * The database trigger refuses anything but an active manager on a coordinator. Null when there is no such coordinator.
 */
export async function setManager(tx: Tx, coordinatorId: string, managerId: string | null, actor: string) {
  const c = (await tx.query(`SELECT id, role, manager_id FROM app_user WHERE id = $1 FOR UPDATE`, [coordinatorId])).rows[0];
  if (!c) return null;
  if (managerId !== null && !(await tx.query(`SELECT managers_enabled FROM company_setting`)).rows[0]?.managers_enabled) throw new AuthError('invalid', 'Managers are switched off. Switch them on first.');
  if (c.role !== 'coordinator') throw new AuthError('invalid', 'Only a coordinator has a manager.');
  if (managerId !== null && !(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND role = 'manager' AND status = 'active'`, [managerId])).rowCount) throw new AuthError('manager_invalid', 'Choose an active manager.');
  if (c.manager_id === managerId) return { id: coordinatorId, managerId };
  try { await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [coordinatorId, managerId]); }
  catch (e) { if ((e as { message?: string }).message?.startsWith('manager_invalid')) throw new AuthError('manager_invalid', 'Choose an active manager.'); throw e; }
  await audit(tx, { actor, action: managerId ? 'user.manager_assigned' : 'user.manager_removed', entity: 'user', entityId: coordinatorId, data: { from: c.manager_id, to: managerId } });
  return { id: coordinatorId, managerId };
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
