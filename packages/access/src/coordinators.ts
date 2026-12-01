import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { AuthError } from './auth.ts';

/** Which Sales managers each Sales coordinator works for (migration 0051). The coordinator then sees those managers' shipments. */
export async function listCoordinatorAssignments(tx: Tx) {
  const rows = (await tx.query(
    `SELECT a.coordinator_id, a.sales_manager_id, m.display_name AS sales_manager_name
     FROM sales_coordinator_assignment a JOIN app_user m ON m.id = a.sales_manager_id WHERE a.removed_at IS NULL ORDER BY m.display_name`)).rows;
  const margins = !!(await tx.query(`SELECT coordinator_sees_margins AS v FROM company_setting`)).rows[0]?.v;
  return { assignments: rows as Array<{ coordinator_id: string; sales_manager_id: string; sales_manager_name: string }>, coordinator_sees_margins: margins };
}

/** Replaces the set of Sales managers a coordinator works for. Every added or removed manager is audited. */
export async function setCoordinatorAssignments(tx: Tx, coordinatorId: string, salesManagerIds: string[], actor: string): Promise<void> {
  const who = (await tx.query(`SELECT id, role FROM app_user WHERE id = ANY($1)`, [[coordinatorId, ...salesManagerIds]])).rows as Array<{ id: string; role: string }>;
  const role = new Map(who.map((r) => [r.id, r.role]));
  if (role.get(coordinatorId) !== 'sales_coordinator') throw new AuthError('invalid', 'That person is not a Sales coordinator.');
  for (const id of salesManagerIds) if (role.get(id) !== 'sales_manager') throw new AuthError('invalid', 'A coordinator can only work for Sales managers.');
  const want = new Set(salesManagerIds);
  const have = new Set((await tx.query(`SELECT sales_manager_id FROM sales_coordinator_assignment WHERE coordinator_id = $1 AND removed_at IS NULL`, [coordinatorId])).rows.map((r) => r.sales_manager_id as string));
  for (const id of want) if (!have.has(id)) {
    await tx.query(
      `INSERT INTO sales_coordinator_assignment (tenant_id, coordinator_id, sales_manager_id, assigned_by) VALUES (app_current_tenant(), $1, $2, $3)
       ON CONFLICT (tenant_id, coordinator_id, sales_manager_id) DO UPDATE SET removed_at = NULL, assigned_by = $3, assigned_at = now()`, [coordinatorId, id, actor]);
    await audit(tx, { actor, action: 'coordinator.assigned', entity: 'user', entityId: coordinatorId, data: { sales_manager: id } });
  }
  for (const id of have) if (!want.has(id)) {
    await tx.query(`UPDATE sales_coordinator_assignment SET removed_at = now() WHERE coordinator_id = $1 AND sales_manager_id = $2`, [coordinatorId, id]);
    await audit(tx, { actor, action: 'coordinator.unassigned', entity: 'user', entityId: coordinatorId, data: { sales_manager: id } });
  }
}

export async function setCoordinatorSeesMargins(tx: Tx, allowed: boolean, actor: string): Promise<void> {
  await tx.query(`INSERT INTO company_setting (tenant_id, coordinator_sees_margins) VALUES (app_current_tenant(), $1)
    ON CONFLICT (tenant_id) DO UPDATE SET coordinator_sees_margins = EXCLUDED.coordinator_sees_margins`, [allowed]);
  await audit(tx, { actor, action: 'settings.coordinator_margins', entity: 'settings', entityId: 'coordinator_sees_margins', data: { allowed } });
}
