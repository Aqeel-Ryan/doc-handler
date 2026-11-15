import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { AuthError } from './auth.ts';
import { DEPARTMENT_INFO, DEPARTMENTS, defaultScopeFor, isDepartment, type Department } from './departments.ts';

/**
 * A company's own departments: the Owner decides which functions (sales, documentation, operations, customs, transport,
 * accounts) share a department. A function belongs to exactly one department of the company; a person belongs to one
 * department and sees and works the jobs of every function it covers. Owner only (the API checks team.manage).
 */

export interface CompanyDepartment { id: string; name: string; functions: Department[]; position: number }
export interface DepartmentDraft { id?: string | null; name: string; functions: string[] }

export interface LayoutTemplate { key: string; label: string; blurb: string; departments: Array<{ name: string; functions: Department[] }> }

const F = (...f: Department[]) => f;
export const LAYOUT_TEMPLATES: readonly LayoutTemplate[] = [
  {
    key: 'separate', label: 'Every function on its own',
    blurb: 'Six departments. Sales, Documentation, Operations, Customs, Transport and Accounts each have their own people.',
    departments: DEPARTMENTS.map((d) => ({ name: DEPARTMENT_INFO[d].label, functions: F(d) })),
  },
  {
    key: 'classic', label: 'Five departments (Operations and documentation together)',
    blurb: 'The usual freight forwarder layout: one team handles the documents and the shipment, the rest are separate.',
    departments: [
      { name: 'Sales and customer service', functions: F('sales') },
      { name: 'Operations and documentation', functions: F('documentation', 'operations') },
      { name: 'Customs clearance', functions: F('customs') },
      { name: 'Transport', functions: F('transport') },
      { name: 'Accounts', functions: F('accounts') },
    ],
  },
  {
    key: 'file_team', label: 'One team for the whole shipment file',
    blurb: 'Documentation, Operations and Customs together in one department; Sales, Transport and Accounts separate.',
    departments: [
      { name: 'Sales and customer service', functions: F('sales') },
      { name: 'Operations, documentation and customs', functions: F('documentation', 'operations', 'customs') },
      { name: 'Transport', functions: F('transport') },
      { name: 'Accounts', functions: F('accounts') },
    ],
  },
  {
    key: 'one_team', label: 'One team does everything',
    blurb: 'A small firm where everyone covers every function. Everyone in the team sees every job.',
    departments: [{ name: 'Operations team', functions: F(...DEPARTMENTS) }],
  },
];

export const templateByKey = (key: string): LayoutTemplate | undefined => LAYOUT_TEMPLATES.find((t) => t.key === key);

const row = (r: { id: string; name: string; functions: string[]; position: number }): CompanyDepartment =>
  ({ id: r.id, name: r.name, functions: r.functions.filter(isDepartment) as Department[], position: r.position });

export async function listCompanyDepartments(tx: Tx): Promise<CompanyDepartment[]> {
  return (await tx.query(`SELECT id, name, functions, position FROM company_department ORDER BY position, name`)).rows.map(row);
}

export async function departmentsConfirmed(tx: Tx): Promise<boolean> {
  return !!(await tx.query(`SELECT 1 FROM company_setting WHERE departments_confirmed_at IS NOT NULL`)).rows[0];
}

/** How many active people and open invites each department has (the Owner sees why one cannot be removed). */
export async function departmentUsage(tx: Tx): Promise<Record<string, { people: number; invites: number }>> {
  const out: Record<string, { people: number; invites: number }> = {};
  for (const r of (await tx.query(`SELECT company_department_id AS id, count(*)::int AS n FROM app_user WHERE status = 'active' AND company_department_id IS NOT NULL GROUP BY 1`)).rows) out[r.id] = { people: r.n, invites: 0 };
  for (const r of (await tx.query(
    `SELECT company_department_id AS id, count(*)::int AS n FROM auth_token
     WHERE purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() AND company_department_id IS NOT NULL GROUP BY 1`)).rows) {
    out[r.id] = { people: out[r.id]?.people ?? 0, invites: r.n };
  }
  return out;
}

/** Throws AuthError('invalid', ...) with a message the Owner can act on. Returns the cleaned draft. */
export function validateLayout(draft: DepartmentDraft[]): Array<{ id: string | null; name: string; functions: Department[] }> {
  if (!draft.length) throw new AuthError('invalid', 'Add at least one department.');
  const names = new Set<string>();
  const owner = new Map<Department, string>();
  const out = draft.map((d) => {
    const name = (d.name ?? '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) throw new AuthError('invalid', 'Give every department a name (2 to 80 characters).');
    if (names.has(name.toLowerCase())) throw new AuthError('invalid', `Two departments are called “${name}”. Give each its own name.`);
    names.add(name.toLowerCase());
    const fns = [...new Set(d.functions ?? [])];
    if (!fns.length) throw new AuthError('invalid', `“${name}” does not cover any work. Choose at least one function for it.`);
    for (const f of fns) {
      if (!isDepartment(f)) throw new AuthError('invalid', `Unknown function “${f}”.`);
      const other = owner.get(f);
      if (other) throw new AuthError('invalid', `${DEPARTMENT_INFO[f].short} is in both “${other}” and “${name}”. A function belongs to one department.`);
      owner.set(f, name);
    }
    return { id: d.id ?? null, name, functions: DEPARTMENTS.filter((f) => fns.includes(f)) };
  });
  const loose = DEPARTMENTS.filter((f) => !owner.has(f));
  if (loose.length) throw new AuthError('invalid', `${loose.map((f) => DEPARTMENT_INFO[f].short).join(', ')} ${loose.length === 1 ? 'is' : 'are'} not in any department. Every function needs a department, or jobs would get stuck.`);
  return out;
}

/**
 * Replaces the company's departments with `draft`. Entries with an id are renamed or changed; entries without one are
 * created; existing departments left out are removed, which is refused while people or open invites are in them.
 * People in a changed department keep it, so their functions change with it; their shipment scope follows (defaultScopeFor).
 */
export async function saveCompanyDepartments(tx: Tx, draft: DepartmentDraft[], actor: string, opts: { confirm?: boolean } = {}): Promise<CompanyDepartment[]> {
  const layout = validateLayout(draft);
  const before = await listCompanyDepartments(tx);
  const known = new Map(before.map((d) => [d.id, d]));
  for (const d of layout) if (d.id && !known.has(d.id)) throw new AuthError('invalid', 'One of these departments no longer exists. Reload and try again.');
  const keep = new Set(layout.map((d) => d.id).filter(Boolean));
  const usage = await departmentUsage(tx);
  for (const d of before) {
    if (keep.has(d.id)) continue;
    const u = usage[d.id];
    if (u && (u.people || u.invites)) {
      throw new AuthError('invalid', `“${d.name}” still has ${u.people ? `${u.people} ${u.people === 1 ? 'person' : 'people'}` : ''}${u.people && u.invites ? ' and ' : ''}${u.invites ? `${u.invites} open ${u.invites === 1 ? 'invite' : 'invites'}` : ''}. Move them to another department first.`);
    }
  }
  const removed = before.filter((d) => !keep.has(d.id));
  if (removed.length) {
    // Spent invites and deactivated people may still point at a department that is going; they keep their history without it.
    const ids = removed.map((d) => d.id);
    await tx.query(`UPDATE auth_token SET company_department_id = NULL WHERE company_department_id = ANY($1::uuid[])`, [ids]);
    await tx.query(`UPDATE app_user SET company_department_id = NULL WHERE company_department_id = ANY($1::uuid[])`, [ids]);
    await tx.query(`DELETE FROM company_department WHERE id = ANY($1::uuid[])`, [ids]);
  }
  // Free the names first so two departments can swap names in one save.
  const kept = layout.filter((d) => d.id);
  if (kept.length) await tx.query(`UPDATE company_department SET name = id::text WHERE id = ANY($1::uuid[])`, [kept.map((d) => d.id)]);
  const saved: CompanyDepartment[] = [];
  for (const [position, d] of layout.entries()) {
    if (d.id) {
      const r = (await tx.query(`UPDATE company_department SET name = $2, functions = $3, position = $4, updated_at = now() WHERE id = $1 RETURNING id, name, functions, position`, [d.id, d.name, d.functions, position])).rows[0];
      saved.push(row(r));
    } else {
      const r = (await tx.query(`INSERT INTO company_department (tenant_id, name, functions, position) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id, name, functions, position`, [d.name, d.functions, position])).rows[0];
      saved.push(row(r));
    }
  }
  // A person's primary function and shipment scope follow their department when its functions changed.
  for (const d of saved) {
    const was = known.get(d.id);
    if (was && was.functions.join() === d.functions.join()) continue;
    await tx.query(`UPDATE app_user SET department = $2 WHERE company_department_id = $1 AND (department IS NULL OR NOT (department = ANY($3::text[])))`, [d.id, d.functions[0], d.functions]);
    await tx.query(`UPDATE app_user SET shipment_scope = $2 WHERE company_department_id = $1 AND role = 'staff'`, [d.id, defaultScopeFor('staff', d.functions)]);
  }
  if (opts.confirm) await tx.query(`INSERT INTO company_setting (tenant_id, departments_confirmed_at) VALUES (app_current_tenant(), now()) ON CONFLICT (tenant_id) DO UPDATE SET departments_confirmed_at = coalesce(company_setting.departments_confirmed_at, now())`);
  await audit(tx, {
    actor, action: 'company.departments_saved', entity: 'tenant', entityId: null,
    data: { departments: saved.map((d) => ({ name: d.name, functions: d.functions })), removed: removed.map((d) => d.name) },
  });
  return saved;
}

/** Creates a company's departments from a template, only when it has none (registration and test tenants). */
export async function ensureCompanyDepartments(tx: Tx, templateKey = 'classic', actor = 'system'): Promise<CompanyDepartment[]> {
  const have = await listCompanyDepartments(tx);
  if (have.length) return have;
  return saveCompanyDepartments(tx, templateByKey(templateKey)!.departments.map((d) => ({ name: d.name, functions: d.functions })), actor);
}

export interface ResolvedDepartment { id: string; name: string; functions: Department[] }

/**
 * The department a new person goes to: the one with this id, or (older callers) the one that covers this function.
 * A function nobody covers means the company has no departments yet, so the default layout is created.
 */
export async function resolveDepartment(tx: Tx, pick: { departmentId?: string | null; department?: Department | null }): Promise<ResolvedDepartment | null> {
  if (pick.departmentId) {
    const r = (await tx.query(`SELECT id, name, functions, position FROM company_department WHERE id = $1`, [pick.departmentId])).rows[0];
    if (!r) throw new AuthError('invalid', 'That department does not exist.');
    return row(r);
  }
  if (!pick.department) return null;
  if (!isDepartment(pick.department)) throw new AuthError('invalid', 'Unknown department.');
  let all = await listCompanyDepartments(tx);
  if (!all.length) all = await ensureCompanyDepartments(tx);
  const hit = all.find((d) => d.functions.includes(pick.department!));
  if (!hit) throw new AuthError('invalid', 'No department covers that function.');
  return hit;
}

/** The functions a person covers, from their department. Older rows with no department fall back to their single function. */
export const functionsOf = (departmentFunctions: string[] | null | undefined, legacy: string | null | undefined): Department[] =>
  departmentFunctions?.length ? (departmentFunctions.filter(isDepartment) as Department[]) : legacy && isDepartment(legacy) ? [legacy] : [];
