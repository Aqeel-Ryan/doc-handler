import type { Tx } from '@spot/db';
import { isOwnWork } from '@spot/kernel';
import { approvalContext, needsOf, needText, type ApprovalKind, type Need } from './context.ts';

/**
 * What the screens read about approvals. READS ONLY (nothing here writes; apps/api/test/no-auto-send.unit.test.ts keeps it so): the coordinator's card, the manager's card, the draft view's "waiting" line.
 * A decision is made in ./service.ts, by the approvals route only.
 */
export type RequestStatus = 'pending' | 'approved' | 'declined' | 'cancelled';
export interface RequestView {
  id: string; kind: ApprovalKind; subjectId: string; status: RequestStatus; requestedAt: Date; requestedBy: string | null; managerId: string; managerName: string | null;
  decidedAt: Date | null; decidedByName: string | null; reason: string | null; cancelledWhy: string | null; reminded: boolean;
  /** Frozen when asked: the figures and the reason code. Never customer details. */
  snapshot: Record<string, any>;
  /** The hash it was made for still equals the quotation's hash now (an approval of other terms is not one). */
  current: boolean;
  /** This viewer is the manager who decides it, it is pending, current, and not their own work. */
  canDecide: boolean;
}
export interface NeedView extends Need { text: string; status: 'none' | RequestStatus; requestId: string | null }
export interface ApprovalState {
  managersOn: boolean;
  manager: { id: string; name: string } | null;
  quotation: { id: string; version: number; hash: string; status: string } | null;
  /** What the current draft needs, and where each stands. */
  needs: NeedView[];
  /** True while the draft cannot be sent: some needed kind has no current approval. */
  blocked: boolean;
  waitingFor: string | null;
  declined: boolean;
  requests: RequestView[];
}

const RFQ_PEOPLE = `SELECT assignee_id, created_by_id, forwarded_by_id, requested_by_id, passed_from_id FROM rfq WHERE id = $1`;

/** The approval state of an RFQ's current quotation (the draft, else the sent one), for one viewer. */
export async function approvalState(tx: Tx, rfqId: string, viewerId: string): Promise<ApprovalState> {
  const q = (await tx.query(`SELECT id, status FROM customer_quote WHERE rfq_id = $1 AND status IN ('draft', 'sent', 'accepted') ORDER BY version DESC LIMIT 1`, [rfqId])).rows[0] as { id: string; status: string } | undefined;
  const base = q ? await needsOf(tx, q.id) : { ctx: null, quote: null, needs: [] as Need[] };
  const ctx = base.ctx ?? (await approvalContext(tx, rfqId));
  const people = (await tx.query(RFQ_PEOPLE, [rfqId])).rows[0] ?? {};
  const rows = (await tx.query(
    `SELECT a.*, m.display_name AS manager_name, d.display_name AS decided_by_name FROM approval_request a
       LEFT JOIN app_user m ON m.tenant_id = a.tenant_id AND m.id = a.manager_id LEFT JOIN app_user d ON d.tenant_id = a.tenant_id AND d.id = a.decided_by
      WHERE a.rfq_id = $1 ORDER BY a.requested_at DESC, a.id LIMIT 50`, [rfqId])).rows;
  const hash = base.quote?.hash ?? null;
  // a request to skip the partner protection document (subject: a booking leg of the won RFQ) stands while it is the leg's own current request (migration 0065): a leg that was cancelled by a reopen has none
  const legRequests = new Set((await tx.query(`SELECT skip_approval_id FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL AND skip_approval_id IS NOT NULL`, [rfqId])).rows.map((x) => x.skip_approval_id as string));
  const requests: RequestView[] = rows.map((r) => {
    const current = r.kind === 'protection_skip' ? legRequests.has(r.id) : !!hash && r.subject_id === base.quote?.quoteId && String(r.terms_hash).trim() === hash;
    return {
      id: r.id, kind: r.kind, subjectId: r.subject_id, status: r.status, requestedAt: r.requested_at, requestedBy: r.requested_by, managerId: r.manager_id, managerName: r.manager_name ?? null,
      decidedAt: r.decided_at, decidedByName: r.decided_by_name ?? null, reason: r.decision_reason, cancelledWhy: r.cancelled_why, reminded: !!r.reminder_at, snapshot: r.snapshot ?? {},
      current, canDecide: r.status === 'pending' && current && r.manager_id === viewerId && !isOwnWork(viewerId, { ...people, requested_by_id: people.requested_by_id, passed_from_id: people.passed_from_id }) && r.requested_by !== viewerId,
    };
  });
  const needs: NeedView[] = base.needs.map((n) => {
    const mine = requests.find((r) => r.kind === n.kind && r.current && r.status !== 'cancelled');
    return { ...n, text: needText(n), status: mine?.status ?? 'none', requestId: mine?.id ?? null };
  });
  const blocked = needs.some((n) => n.status !== 'approved');
  return {
    managersOn: ctx?.managersOn ?? false, manager: ctx?.manager ?? null,
    quotation: base.quote ? { id: base.quote.quoteId, version: base.quote.version, hash: base.quote.hash, status: base.quote.status } : null,
    needs, blocked, waitingFor: blocked ? (ctx?.manager?.name ?? null) : null, declined: needs.some((n) => n.status === 'declined'), requests,
  };
}

export type BlockCode = 'waiting_for_approval' | 'approval_declined' | 'approval_not_asked';
export interface DraftApproval { blocked: boolean; code: BlockCode | null; waitingFor: string | null; needs: Array<{ kind: string; code: string; params: Record<string, string | number>; status: string; text: string }> }

/**
 * The send guard and the draft's "waiting" line, ONE function (docs/plans/ROLES.md 7.3 and 7.4): a quotation needs every kind of approval it needs to have an APPROVED row whose hash equals the hash of its
 * terms now. Independent of which code path changed the quotation. Null when the message is not a draft quotation; `blocked: false` when nothing is needed or everything is approved. Reads only.
 */
export async function draftApproval(tx: Tx, messageId: string): Promise<DraftApproval | null> {
  const q = (await tx.query(`SELECT id FROM customer_quote WHERE message_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [messageId])).rows[0];
  if (!q) return null;
  const { ctx, quote, needs } = await needsOf(tx, q.id);
  if (!quote || !needs.length) return { blocked: false, code: null, waitingFor: null, needs: [] };
  const rows = (await tx.query(`SELECT kind, status FROM approval_request WHERE subject_id = $1 AND terms_hash = $2 AND status IN ('pending', 'approved', 'declined') ORDER BY requested_at DESC, id`, [q.id, quote.hash])).rows;   // the latest first: a new request after a decline stands for the kind
  const view = needs.map((n) => ({ kind: n.kind as string, code: n.code as string, params: n.params, status: (rows.find((x) => x.kind === n.kind)?.status ?? 'none') as string, text: needText(n) }));
  if (view.every((v) => v.status === 'approved')) return { blocked: false, code: null, waitingFor: null, needs: view };
  const code: BlockCode = view.some((v) => v.status === 'declined') ? 'approval_declined' : view.some((v) => v.status === 'none') ? 'approval_not_asked' : 'waiting_for_approval';
  return { blocked: true, code, waitingFor: ctx?.manager?.name ?? null, needs: view };
}
