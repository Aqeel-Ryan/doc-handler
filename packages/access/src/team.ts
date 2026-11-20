import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { createInvite, newToken, sha256, signOutEverywhere } from './auth.ts';
import { listCompanyDepartments, resolveDepartment } from './company-departments.ts';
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
      `SELECT u.id, u.email, u.display_name, u.role, u.department, u.company_department_id, d.name AS department_name, d.functions AS department_functions, u.shipment_scope, u.status, u.email_verified_at, u.created_at, u.capabilities,
              (SELECT max(last_seen_at) FROM auth_session s WHERE s.user_id = u.id) AS last_seen_at
       FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id ORDER BY u.status, u.display_name`)).rows,
    invites: (await tx.query(
      `SELECT t.id, t.email, t.role, t.department, t.company_department_id, d.name AS department_name, t.created_at, t.expires_at FROM auth_token t
       LEFT JOIN company_department d ON d.tenant_id = t.tenant_id AND d.id = t.company_department_id
       WHERE t.tenant_id = app_current_tenant() AND t.purpose = 'invite' AND t.used_at IS NULL AND t.revoked_at IS NULL AND t.expires_at > now() ORDER BY t.created_at DESC`)).rows,
    services: (await tx.query(
      `SELECT id, name, permissions, created_at, rotated_at, revoked_at FROM service_account WHERE tenant_id = app_current_tenant() ORDER BY name`)).rows,
  };
}

/** Active people, by name (assignment pickers). */
export async function activePeople(tx: Tx) {
  return (await tx.query(`SELECT u.id, u.display_name, u.email, u.role, u.department, u.company_department_id, d.name AS department_name FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.status = 'active' ORDER BY u.display_name`)).rows;
}

/** False when there is no open invite with that id. */
export async function revokeInvite(tx: Tx, id: string, actor: string): Promise<boolean> {
  const r = await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND used_at IS NULL AND revoked_at IS NULL RETURNING email`, [id]);
  if (!r.rowCount) return false;
  await audit(tx, { actor, action: 'user.invite_revoked', entity: 'user', entityId: null, data: { email: r.rows[0].email } });
  return true;
}

export interface UserPatch { role?: Role; department?: Department | null; departmentId?: string | null; shipment_scope?: 'all' | 'assigned'; status?: 'active' | 'deactivated'; canDeclare?: boolean; canReleaseSanctions?: boolean }

/**
 * Applies only the fields that change; null when there is no such user. Deactivation also signs the
 * person out everywhere. The database refuses to remove or demote the last Owner (error "last_owner…").
 * A person's department is a company department (departmentId); `department` (one function) is accepted for older callers
 * and means the department that covers that function.
 */
export async function updateUser(tx: Tx, id: string, patch: UserPatch, actor: string) {
  const before = (await tx.query(`SELECT id, role, department, company_department_id, shipment_scope, status FROM app_user WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!before) return null;
  if (patch.department != null && !isDepartment(patch.department)) throw new AuthError('invalid', 'Unknown department.');
  const finalRole = patch.role ?? before.role;
  const changesDept = patch.departmentId !== undefined || patch.department !== undefined;
  const picked = changesDept
    ? await resolveDepartment(tx, { departmentId: patch.departmentId, department: patch.departmentId ? null : patch.department })
    : null;
  const finalDeptId = changesDept ? (picked?.id ?? null) : before.company_department_id;
  if (needsDepartment(finalRole) && !finalDeptId && !(before.department && !changesDept)) throw new AuthError('invalid', 'A team member needs a department.');
  const deptChanged = changesDept && finalDeptId !== before.company_department_id;
  // Moving a team member to another department moves their shipment scope with it, unless the Owner set a scope in the same change.
  let scope = patch.shipment_scope;
  if (scope === undefined && finalRole === 'staff' && deptChanged) scope = defaultScopeFor(finalRole, picked?.functions ?? []);
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const want: Record<string, unknown> = { role: patch.role, shipment_scope: scope, status: patch.status };
  if (changesDept) { want.company_department_id = finalDeptId; want.department = picked?.functions[0] ?? null; }
  if (patch.status && patch.status !== before.status) want.deactivated_reason = patch.status === 'deactivated' ? 'owner' : null;
  for (const k of ['role', 'department', 'company_department_id', 'shipment_scope', 'status', 'deactivated_reason']) {
    if (want[k] !== undefined && want[k] !== before[k]) { vals.push(want[k]); sets.push(`${k} = $${vals.length}`); }
  }
  if (patch.canDeclare !== undefined) {
    const had = ((await tx.query(`SELECT capabilities FROM app_user WHERE id = $1`, [id])).rows[0]?.capabilities ?? []) as string[];
    const has = had.includes('declarant');
    if (patch.canDeclare !== has) {
      await tx.query(`UPDATE app_user SET capabilities = $2 WHERE id = $1`, [id, patch.canDeclare ? [...had, 'declarant'] : had.filter((c) => c !== 'declarant')]);
      await audit(tx, { actor, action: patch.canDeclare ? 'user.declarant_granted' : 'user.declarant_revoked', entity: 'user', entityId: id });
    }
  }
  if (patch.canReleaseSanctions !== undefined) {
    const had = ((await tx.query(`SELECT capabilities FROM app_user WHERE id = $1`, [id])).rows[0]?.capabilities ?? []) as string[];
    if (patch.canReleaseSanctions !== had.includes('sanctions_officer')) {
      await tx.query(`UPDATE app_user SET capabilities = $2 WHERE id = $1`, [id, patch.canReleaseSanctions ? [...had, 'sanctions_officer'] : had.filter((c) => c !== 'sanctions_officer')]);
      await audit(tx, { actor, action: patch.canReleaseSanctions ? 'user.sanctions_officer_granted' : 'user.sanctions_officer_revoked', entity: 'user', entityId: id });
    }
  }
  if (!sets.length) return before;
  const after = (await tx.query(`UPDATE app_user SET ${sets.join(', ')} WHERE id = $1 RETURNING id, role, department, company_department_id, shipment_scope, status`, vals)).rows[0];
  if (patch.role && patch.role !== before.role) await audit(tx, { actor, action: 'user.role_changed', entity: 'user', entityId: id, data: { from: before.role, to: patch.role } });
  if (deptChanged) {
    const fromName = before.company_department_id ? (await tx.query(`SELECT name FROM company_department WHERE id = $1`, [before.company_department_id])).rows[0]?.name ?? null : null;
    await audit(tx, { actor, action: 'user.department_changed', entity: 'user', entityId: id, data: { from: fromName, to: picked?.name ?? null } });
  }
  if (scope && scope !== before.shipment_scope) await audit(tx, { actor, action: 'user.scope_changed', entity: 'user', entityId: id, data: { from: before.shipment_scope, to: scope } });
  if (patch.status && patch.status !== before.status) {
    await audit(tx, { actor, action: patch.status === 'deactivated' ? 'user.deactivated' : 'user.reactivated', entity: 'user', entityId: id });
    if (patch.status === 'deactivated') await signOutEverywhere(tx, id);
  }
  return after;
}

// ── bulk add ──

export interface BulkRow { email: string; name?: string | null; department?: string | null; role?: Role }
export interface BulkResult { row: number; email: string; ok: boolean; department?: string; token?: string; expiresAt?: Date; error?: string }

/**
 * Invites many people at once (a pasted list or a CSV). Each row is its own invite link, made or refused on its own, so one
 * bad row never blocks the rest. `department` is a department name (any capitalisation) of this company; with `fallbackDepartmentId`
 * a blank cell goes there. Invites are links the Owner copies; nothing is emailed.
 */
export async function bulkInvite(tx: Tx, rows: BulkRow[], actor: string, opts: { fallbackDepartmentId?: string | null; now?: Date } = {}): Promise<BulkResult[]> {
  if (!rows.length) throw new AuthError('invalid', 'Add at least one person.');
  if (rows.length > 200) throw new AuthError('invalid', 'Add at most 200 people at a time.');
  const departments = await listCompanyDepartments(tx);
  const byName = new Map(departments.map((d) => [d.name.toLowerCase(), d]));
  const seen = new Set<string>();
  const out: BulkResult[] = [];
  for (const [i, r] of rows.entries()) {
    const email = (r.email ?? '').trim().toLowerCase();
    const res: BulkResult = { row: i + 1, email, ok: false };
    out.push(res);
    if (seen.has(email)) { res.error = 'This email is listed twice.'; continue; }
    seen.add(email);
    const wanted = (r.department ?? '').trim();
    const dept = wanted ? byName.get(wanted.toLowerCase()) : departments.find((d) => d.id === opts.fallbackDepartmentId);
    if (!dept) { res.error = wanted ? `There is no department called “${wanted}”.` : 'Choose a department for this person.'; continue; }
    res.department = dept.name;
    try {
      // A savepoint per row: a refused invite must not poison the transaction for the rest.
      await tx.query('SAVEPOINT bulk_row');
      const inv = await createInvite(tx, email, r.role ?? 'staff', actor, opts.now ?? new Date(), null, dept.id);
      await tx.query('RELEASE SAVEPOINT bulk_row');
      res.ok = true; res.token = inv.token; res.expiresAt = inv.expiresAt;
    } catch (e) {
      await tx.query('ROLLBACK TO SAVEPOINT bulk_row');
      if (!(e instanceof AuthError)) throw e;
      res.error = e.message;
    }
  }
  return out;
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
