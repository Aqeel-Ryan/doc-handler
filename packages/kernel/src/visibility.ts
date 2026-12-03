/**
 * Who may see an RFQ (product spec section 5). An RFQ a person may not see answers 404, never 403.
 *
 * The Owner sees every RFQ. A coordinator sees:
 *   - own: the assignee, the person who created, forwarded or requested it, and the coordinator who passed it on
 *     (read-only after passing: see canEditRfq);
 *   - unassigned: no assignee yet (so any coordinator can claim it)
 * unless the company setting is 'all', in which case every RFQ.
 * Pure SQL fragments so the same rule is used by lists, single reads and every route that carries an RFQ id.
 */
export type Visibility = 'own_and_unassigned' | 'all';
export interface Viewer { userId: string; role: 'owner' | 'coordinator'; visibility: Visibility }

/** WHERE fragment over rfq alias `r`; `$n` is the position of the user id parameter. Returns TRUE for those who see everything. */
export function rfqVisibleSql(v: Viewer, userParam: number, alias = 'r'): string {
  const p0 = `$${userParam}::uuid`; if (v.role === 'owner' || v.visibility === 'all') return `(${p0} IS NOT NULL)`;
  const p = `$${userParam}::uuid`;
  return `(${alias}.assignee_id = ${p} OR ${alias}.created_by_id = ${p} OR ${alias}.forwarded_by_id = ${p} OR ${alias}.requested_by_id = ${p}`
    + ` OR ${alias}.passed_from_id = ${p} OR ${alias}.assignee_id IS NULL)`;
}

/** May this person change the RFQ? The coordinator who passed it on may only read. Owners always may. */
export function canEditRfq(v: Pick<Viewer, 'userId' | 'role'>, r: { assignee_id: string | null; created_by_id: string | null; forwarded_by_id: string | null; requested_by_id: string | null; passed_from_id: string | null }): boolean {
  if (v.role === 'owner') return true;
  if (r.assignee_id === v.userId) return true;
  if (r.assignee_id === null) return true; // unassigned: any coordinator may claim and work it
  // creator/forwarder/requester who is not the assignee may read but not edit; the one who passed it on may only read
  return false;
}
