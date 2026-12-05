import { withTenant, type Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql, type Viewer } from '@spot/kernel';
import { QuotingError } from '@spot/quoting';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import type { Deps } from '../../common/deps.ts';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who is asking, for the visibility rule: the person's id and role (and the Owner's "also a coordinator" flag). One place, so no controller builds it by hand. */
export const viewerOf = (req: AuthedRequest): Viewer => ({ userId: req.session.id, role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });
/** The columns of an RFQ that say whose it is (what canEditRfq reads). */
export const peopleOf = (r: Record<string, any>) => ({ assignee_id: r.assignee_id, created_by_id: r.created_by_id, forwarded_by_id: r.forwarded_by_id, requested_by_id: r.requested_by_id, passed_from_id: r.passed_from_id });

/** The RFQ, if this person may see it (else 404, never 403). */
export async function visibleRfq(req: AuthedRequest, tx: Tx, id: string): Promise<Record<string, any>> {
  if (!UUID.test(id)) throw notFound();
  const v = viewerOf(req);
  const r = (await tx.query(`SELECT r.* FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0];
  if (!r) throw notFound();
  return r;
}
export function mustEdit(req: AuthedRequest, r: Record<string, any>, what = 'This RFQ is not yours to change.'): void {
  if (!canEditRfq(viewerOf(req), peopleOf(r))) throw forbidden(what);
}

/** A refusal of the quoting services as an HTTP error (the same mapping as the sourcing ones: refused is 422). */
export function quotingError(e: unknown): never {
  if (e instanceof QuotingError) {
    const status = e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422;
    throw new Coded(status, e.code, e.message, e.params);
  }
  throw e;
}

/** Runs fn in the person's company with the RFQ checked (visible; editable when `edit`). */
export async function runOnRfq<T>(deps: Deps, req: AuthedRequest, id: string, edit: boolean, fn: (tx: Tx, rfq: Record<string, any>) => Promise<T>): Promise<T> {
  try {
    return await withTenant(deps.db, req.tenantId, async (tx) => {
      const r = await visibleRfq(req, tx, id);
      if (edit) mustEdit(req, r);
      return fn(tx, r);
    });
  } catch (e) { return quotingError(e); }
}
