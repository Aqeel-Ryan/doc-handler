/**
 * Who may see an RFQ (docs/DECISIONS.md 12). An RFQ a person may not see answers 404, never 403. There is no "all RFQs" for anybody.
 *
 *   coordinator (and an Owner marked also a coordinator): own, or unassigned. Own = the assignee, the person who created, forwarded or requested it,
 *     and the coordinator who passed it on (read-only after passing: see canEditRfq);
 *   manager: RFQs whose assignee is one of the coordinators they manage (read only), and only while the company's Managers switch is on;
 *   owner (not flagged) and admin: none.
 * Pure SQL fragments so the same rule is used by lists, single reads and every route that carries an RFQ id.
 */
export type ViewerRole = 'owner' | 'coordinator' | 'manager' | 'admin';
export interface Viewer { userId: string; role: ViewerRole; alsoCoordinator?: boolean }

/** Does this person work RFQs under the coordinator rules: a coordinator, or an Owner the Admin marked as also a coordinator. */
export const viewerWorks = (v: Pick<Viewer, 'role' | 'alsoCoordinator'>): boolean => v.role === 'coordinator' || (v.role === 'owner' && v.alsoCoordinator === true);

/** WHERE fragment over rfq alias `r`; `$n` is the position of the user id parameter (always referenced, so the parameter has a type). */
export function rfqVisibleSql(v: Viewer, userParam: number, alias = 'r'): string {
  const p = `$${userParam}::uuid`;
  if (viewerWorks(v)) {
    return `(${alias}.assignee_id = ${p} OR ${alias}.created_by_id = ${p} OR ${alias}.forwarded_by_id = ${p} OR ${alias}.requested_by_id = ${p}`
      + ` OR ${alias}.passed_from_id = ${p} OR ${alias}.assignee_id IS NULL)`;
  }
  if (v.role === 'manager') {
    return `(${alias}.assignee_id IN (SELECT mu.id FROM app_user mu WHERE mu.tenant_id = ${alias}.tenant_id AND mu.manager_id = ${p})`
      + ` AND COALESCE((SELECT cs.managers_enabled FROM company_setting cs WHERE cs.tenant_id = ${alias}.tenant_id), false))`;
  }
  return `(FALSE AND ${p} IS NOT NULL)`;
}

type RfqPeople = { assignee_id: string | null; created_by_id: string | null; forwarded_by_id: string | null; requested_by_id: string | null; passed_from_id: string | null };

/** May this person change the RFQ? Only a coordinator who is the assignee, or any coordinator while it is unassigned (to claim it). Nobody else: not the one who passed it on, not an Owner, Manager or Admin. */
export function canEditRfq(v: Pick<Viewer, 'userId' | 'role' | 'alsoCoordinator'>, r: RfqPeople): boolean {
  if (!viewerWorks(v)) return false;
  return r.assignee_id === v.userId || r.assignee_id === null;
}

/** The assignee passes their own RFQ on; nobody else does (the Owner no longer reassigns; a deactivated person's RFQs go to unassigned). */
export function canPassOn(v: Pick<Viewer, 'userId' | 'role' | 'alsoCoordinator'>, r: Pick<RfqPeople, 'assignee_id'>): boolean {
  return viewerWorks(v) && r.assignee_id === v.userId;
}

/** Nobody approves their own work: the decider must not be the assignee, creator, forwarder, requester or the one who passed the RFQ on. Used by the approval step (packages/quoting/src/approval). */
export function isOwnWork(userId: string, r: { assignee_id?: string | null; created_by_id?: string | null; forwarded_by_id?: string | null; requested_by_id?: string | null; passed_from_id?: string | null }): boolean {
  return [r.assignee_id, r.created_by_id, r.forwarded_by_id, r.requested_by_id, r.passed_from_id].some((x) => x != null && x === userId);
}
