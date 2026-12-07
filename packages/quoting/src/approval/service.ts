import type { Tx } from '@spot/db';
import { addTimeline, audit, AUTOMATION, isOwnWork, movePassedOn } from '@spot/kernel';
import { QuotingError } from '../errors.ts';
import { approvalContext, needsOf, needText, type ApprovalKind, type Need } from './context.ts';
import { commercialTermsOf } from './hash.ts';

/**
 * The approval engine's writes. Everything here is a row in approval_request, a timeline line, an audit entry and an alert; NOTHING here sends anything. Approving a request only lets a person press Send:
 * the one Send route checks the approvals again at send (prepareSend), and the person still presses the button on a draft they read.
 *
 * The manager decides two things: approve (with an optional note) or decline (a reason of 10 to 500 characters). Nothing else: no edit, no price change, no send, and NO CANCEL (there is no route or
 * function for the manager to cancel or withdraw: a request ends by a decision, by the coordinator withdrawing it (withdrawApproval) or by the system when the facts change (reconcileApprovals).
 * The coordinator may withdraw their own pending request, and after a decline may ask again WITH a note (10 to 500 characters), whether or not the terms changed.
 */
export const DECLINE_MIN = 10;
export const DECLINE_MAX = 500;
export const ASK_NOTE_MIN = 10;
export const ASK_NOTE_MAX = 500;

const userOf = (actor: string): string => {
  const m = /^user:([0-9a-f-]{36})$/i.exec(actor);
  if (!m) throw new QuotingError('invalid', 'A request for approval is made by a person.');
  return m[1]!;
};

const WHAT: Record<ApprovalKind, string> = { markup: 'markup', credit: 'credit terms', protection_skip: 'skipping the protection document' };
export const approvalWhat = (kind: ApprovalKind): string => WHAT[kind];

async function noteAlert(tx: Tx, a: { userId: string; kind: 'approval_needed' | 'approval_decided' | 'approval_reminder' | 'approval_withdrawn'; rfqId: string; text: string }): Promise<void> {
  await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [a.userId, a.kind, a.rfqId, a.text]);
}

export interface RequestInput {
  rfqId: string; kind: ApprovalKind; subjectId: string; hash: string; snapshot: Record<string, unknown>;
  /** The person asking: a user: actor. */
  actor: string; now?: Date;
  /** The coordinator pressed "ask": a request they withdrew for these same terms is asked again (a Send never re-asks a withdrawn one). */
  explicit?: boolean;
  /** The note that goes with asking again after a decline (10 to 500 characters, checked by askApprovalAgain); kept in the request's snapshot, with the declined request it follows. */
  note?: string;
}
export type Requested = { kind: 'requested'; id: string } | { kind: 'kept'; id: string; status: 'pending' | 'approved' | 'declined' | 'withdrawn' } | { kind: 'no_manager' };

/**
 * Asks the RFQ's manager to approve ONE thing for ONE subject at ONE hash. The engine call the protection-document screens will use for kind 'protection_skip' (a later round: the subject is then the
 * booking leg and the hash is the hash of its terms); the quotation's kinds come here through ensureApprovals.
 *  - no manager (Managers off, none assigned): { kind: 'no_manager' } and nothing is written (the caller follows the no-manager rules);
 *  - an open or decided request for the same terms is kept as it is; a DECLINED one is asked again only with a note (a.note: the coordinator's own act, `askApprovalAgain`), and one the coordinator
 *    WITHDREW only when they ask on purpose (a.explicit), never by a Send;
 *  - a request for other terms of the same subject is cancelled ("terms changed") and a new one is made.
 */
export async function requestApproval(tx: Tx, a: RequestInput): Promise<Requested> {
  const now = a.now ?? new Date();
  const requester = userOf(a.actor);
  const ctx = await approvalContext(tx, a.rfqId);
  if (!ctx?.manager) return { kind: 'no_manager' };
  const same = (await tx.query(
    `SELECT id, status, cancelled_why FROM approval_request WHERE rfq_id = $1 AND kind = $2 AND subject_id = $3 AND terms_hash = $4
        AND (status IN ('pending', 'approved', 'declined') OR (status = 'cancelled' AND cancelled_why = 'withdrawn')) ORDER BY requested_at DESC, id LIMIT 1`, [a.rfqId, a.kind, a.subjectId, a.hash])).rows[0];
  if (same && same.status === 'cancelled') { if (!a.explicit) return { kind: 'kept', id: same.id, status: 'withdrawn' }; }
  else if (same && !(same.status === 'declined' && a.note)) return { kind: 'kept', id: same.id, status: same.status };
  // the decline this request follows (on the same quotation, whatever its terms were): its reason stays on the card and in the history
  const prior = a.note ? (await tx.query(`SELECT id FROM approval_request WHERE rfq_id = $1 AND kind = $2 AND subject_id = $3 AND status = 'declined' ORDER BY decided_at DESC NULLS LAST LIMIT 1`, [a.rfqId, a.kind, a.subjectId])).rows[0] : null;
  const snapshot = a.note ? { ...a.snapshot, askNote: a.note, ...(prior ? { askedAgainOf: prior.id as string } : {}) } : a.snapshot;
  await cancelWhere(tx, { rfqId: a.rfqId, kind: a.kind, subjectId: a.subjectId, exceptHash: a.hash, why: 'terms changed', actor: a.actor, statuses: ['pending', 'approved'] });
  const ins = (await tx.query(
    `INSERT INTO approval_request (tenant_id, rfq_id, kind, subject_id, terms_hash, snapshot, requested_by, requested_at, manager_id) VALUES (app_current_tenant(), $1, $2, $3, $4, $5::jsonb, $6, $7, $8) RETURNING id`,
    [a.rfqId, a.kind, a.subjectId, a.hash, JSON.stringify(snapshot), requester, now, ctx.manager.id])).rows[0];
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'approval.requested', data: { kind: a.kind, manager: ctx.manager.id, hash: a.hash, ...(a.note ? { again: true, note: a.note } : {}) } });
  await audit(tx, { actor: a.actor, action: 'approval.requested', entity: 'approval_request', entityId: ins.id, data: { rfq: a.rfqId, kind: a.kind, subject: a.subjectId, hash: a.hash, manager: ctx.manager.id, ...(a.note ? { again: true, note: a.note, after: prior?.id ?? null } : {}) } });
  await noteAlert(tx, { userId: ctx.manager.id, kind: 'approval_needed', rfqId: a.rfqId, text: `${ctx.reference} needs your approval: ${WHAT[a.kind]}.` });
  return { kind: 'requested', id: ins.id };
}

interface CancelFilter { rfqId: string; kind?: ApprovalKind; subjectId?: string; exceptHash?: string; why: string; actor: string; statuses?: Array<'pending' | 'approved'>; ids?: string[] }

/**
 * The words the holder is told, by the reason the request was cancelled (docs/records/ALERTS-QUIET.md; the same sentences are in apps/web/lib/alerts.ts with their Arabic). 'rfq unassigned' has
 * no holder to tell. Fixed sentences: no name, no price, no text of anyone.
 */
const NO_LONGER_STANDS: Record<string, string> = {
  'terms changed': 'the terms changed',
  'no longer needed': 'the quotation no longer needs it',
  'quotation replaced': 'the quotation was replaced',
  'quotation withdrawn': 'the quotation was withdrawn',
  'managers switched off': 'Managers were switched off',
  'manager removed': 'your manager was removed',
};

/**
 * Cancels requests (the history stays): pending ones, and with `statuses` approved ones too. Each is on the timeline and in the audit log.
 * Alert `approval_withdrawn` (decision 37 item 7: the coordinator believes the request stands and the customer is waiting on them): when a PENDING request is cancelled by anything other than the
 * coordinator's own act, the RFQ's holder is told once per RFQ that it no longer stands. Never for their own act (their own edit of the terms, their own withdrawal: that has no alert). A request
 * cancelled because the RFQ was passed on tells the NEW holder. An RFQ nobody holds tells nobody.
 */
async function cancelWhere(tx: Tx, f: CancelFilter): Promise<number> {
  const rows = (await tx.query(
    `UPDATE approval_request SET status = 'cancelled', cancelled_why = $2
      WHERE rfq_id = $1 AND status = ANY($3::text[]) AND ($4::text IS NULL OR kind = $4) AND ($5::uuid IS NULL OR subject_id = $5) AND ($6::text IS NULL OR terms_hash <> $6) AND ($7::uuid[] IS NULL OR id = ANY($7))
      RETURNING id, kind, status, terms_hash, manager_id, requested_by, (SELECT o.status FROM approval_request o WHERE o.id = approval_request.id) AS was`,
    [f.rfqId, f.why, f.statuses ?? ['pending'], f.kind ?? null, f.subjectId ?? null, f.exceptHash ?? null, f.ids ?? null])).rows;
  for (const r of rows) {
    await addTimeline(tx, { rfqId: f.rfqId, actor: f.actor, kind: 'approval.cancelled', data: { kind: r.kind, why: f.why, hash: String(r.terms_hash).trim() } });
    await audit(tx, { actor: f.actor, action: 'approval.cancelled', entity: 'approval_request', entityId: r.id, data: { rfq: f.rfqId, kind: r.kind, why: f.why, hash: String(r.terms_hash).trim() } });
  }
  if (rows.some((r) => r.was === 'pending')) {
    const rfq = (await tx.query(`SELECT reference, assignee_id FROM rfq WHERE id = $1`, [f.rfqId])).rows[0];
    const holder: string | null = rfq?.assignee_id ?? null;
    const ownAct = holder !== null && f.actor === `user:${holder}` && !(f.why in SYSTEM_REASONS);
    const sentence = f.why === 'passed on' ? 'the RFQ was passed on to you; the earlier request was cancelled' : NO_LONGER_STANDS[f.why];
    if (holder && !ownAct && sentence) {
      await noteAlert(tx, { userId: holder, kind: 'approval_withdrawn', rfqId: f.rfqId, text: f.why === 'passed on' ? `${rfq.reference}: ${sentence}.` : `${rfq.reference}: the approval request no longer stands: ${sentence}.` });
    }
  }
  return rows.length;
}
/** Reasons that come from the system or from someone else's change, never from the coordinator's own edit (even when the coordinator's click, such as Send, is what noticed it). */
const SYSTEM_REASONS: Record<string, true> = { 'managers switched off': true, 'manager removed': true, 'passed on': true, 'rfq unassigned': true };

/** The quotation was replaced or withdrawn: its pending requests are cancelled. */
export const cancelForQuotation = (tx: Tx, a: { rfqId: string; quoteId: string; why: string; actor: string }) => cancelWhere(tx, { rfqId: a.rfqId, subjectId: a.quoteId, why: a.why, actor: a.actor, statuses: ['pending'] });

const snapshotOf = (q: NonNullable<Awaited<ReturnType<typeof commercialTermsOf>>>, n: Need) => ({
  reasonCode: n.code, reasonParams: n.params, reason: needText(n), version: q.version, cost: Number(q.terms.cost), currency: q.terms.currency, markupPct: Number(q.terms.markupPct), sell: Number(q.terms.sell),
  validUntil: q.terms.validUntil, paymentTerms: q.terms.paymentTerms,
});

export interface EnsureResult { needs: Need[]; requested: number; hash: string | null }
/**
 * Makes the requests a quotation needs, now, and cancels the ones that no longer match. Called when the draft is made and when the coordinator asks again. It evaluates the rules on the server
 * (needsOf) and never trusts the page. A quotation that needs nothing (no manager, or within policy) gets no request.
 */
export async function ensureApprovals(tx: Tx, a: { quoteId: string; actor: string; now?: Date; explicit?: boolean; note?: string }): Promise<EnsureResult> {
  const { quote, needs } = await needsOf(tx, a.quoteId);
  if (!quote) return { needs: [], requested: 0, hash: null };
  // requests for other terms of this quotation, and for kinds no longer needed, are cancelled (an approved one too: the terms it approved are gone)
  await cancelWhere(tx, { rfqId: quote.rfqId, subjectId: quote.quoteId, exceptHash: quote.hash, why: 'terms changed', actor: a.actor, statuses: ['pending', 'approved'] });
  for (const kind of ['markup', 'credit'] as const) {
    if (!needs.some((n) => n.kind === kind)) await cancelWhere(tx, { rfqId: quote.rfqId, kind, subjectId: quote.quoteId, why: 'no longer needed', actor: a.actor, statuses: ['pending'] });
  }
  let requested = 0;
  for (const n of needs) {
    const r = await requestApproval(tx, { rfqId: quote.rfqId, kind: n.kind, subjectId: quote.quoteId, hash: quote.hash, snapshot: snapshotOf(quote, n), actor: a.actor, now: a.now, explicit: a.explicit, note: a.note });
    if (r.kind === 'requested') requested++;
  }
  return { needs, requested, hash: quote.hash };
}

/**
 * The coordinator asks on purpose ("Ask the manager to approve"). After a DECLINE on this quotation a note is required (10 to 500 characters), whether or not the terms changed; the note goes to the
 * manager with the new request, and the manager's earlier reason stays on the card and in the history. Without a decline a note is optional (the same length rule). Sends nothing.
 */
export async function askApprovalAgain(tx: Tx, a: { quoteId: string; actor: string; note?: string | null; now?: Date }): Promise<EnsureResult & { declinedBefore: boolean }> {
  userOf(a.actor);
  const quote = (await tx.query(`SELECT id FROM customer_quote WHERE id = $1 AND status = 'draft'`, [a.quoteId])).rows[0];
  if (!quote) throw new QuotingError('conflict', 'There is no draft quotation to ask about.');
  const declinedBefore = ((await tx.query(`SELECT 1 FROM approval_request WHERE subject_id = $1 AND status = 'declined' LIMIT 1`, [a.quoteId])).rowCount ?? 0) > 0;
  const note = (a.note ?? '').trim();
  if ((declinedBefore || note) && (note.length < ASK_NOTE_MIN || note.length > ASK_NOTE_MAX)) throw new QuotingError('invalid', `Give a note of ${ASK_NOTE_MIN} to ${ASK_NOTE_MAX} characters to ask again.`);
  return { ...(await ensureApprovals(tx, { quoteId: a.quoteId, actor: a.actor, now: a.now, explicit: true, note: note || undefined })), declinedBefore };
}

export type Withdrawal =
  | { kind: 'withdrawn'; id: string; ids: string[] }
  | { kind: 'not_found' }
  | { kind: 'refused'; status: number; code: string; message: string };

/**
 * The coordinator who holds the RFQ takes back their own pending request. Only the pending request is touched (an approved one is cancelled by a change of terms, not by this). The quotation stays a DRAFT, editable,
 * with nothing sent: the Send button says the manager has not been asked. Any other pending request for the same quotation is withdrawn with it (a quotation cannot wait on half of its approvals).
 * No alert goes to anyone for this: the coordinator did it themselves, and the manager has nothing left to decide (docs/records/ALERTS-QUIET.md). The timeline and the audit log say 'approval.withdrawn'. The manager has no such power: this is the only way a person ends a request.
 */
export async function withdrawApproval(tx: Tx, a: { rfqId: string; requestId: string; userId: string; now?: Date }): Promise<Withdrawal> {
  const actor = `user:${a.userId}`;
  const r = (await tx.query(`SELECT * FROM approval_request WHERE id = $1 AND rfq_id = $2 FOR UPDATE`, [a.requestId, a.rfqId])).rows[0];
  if (!r) return { kind: 'not_found' };
  if (r.status !== 'pending') return { kind: 'refused', status: 409, code: 'not_pending', message: r.status === 'cancelled' ? 'This request was cancelled. Read the page again.' : 'This request was already decided.' };
  const rfq = (await tx.query(`SELECT assignee_id FROM rfq WHERE id = $1`, [a.rfqId])).rows[0];
  if (!rfq || rfq.assignee_id !== a.userId || r.requested_by !== a.userId) return { kind: 'refused', status: 403, code: 'not_yours_to_withdraw', message: 'Only the coordinator who holds this RFQ can withdraw its request.' };
  const ctx = await approvalContext(tx, a.rfqId);
  const rows = (await tx.query(
    `UPDATE approval_request SET status = 'cancelled', cancelled_why = 'withdrawn' WHERE rfq_id = $1 AND subject_id = $2 AND status = 'pending' RETURNING id, kind, terms_hash, manager_id`, [a.rfqId, r.subject_id])).rows;
  for (const w of rows) {
    const hash = String(w.terms_hash).trim();
    await addTimeline(tx, { rfqId: a.rfqId, actor, kind: 'approval.withdrawn', data: { kind: w.kind, hash } });
    await audit(tx, { actor, action: 'approval.withdrawn', entity: 'approval_request', entityId: w.id, data: { rfq: a.rfqId, kind: w.kind, subject: r.subject_id, hash, manager: w.manager_id } });
  }
  // no alert to the manager: a request that is withdrawn no longer waits on them (the timeline and the audit log say so): docs/records/ALERTS-QUIET.md
  void ctx;
  return { kind: 'withdrawn', id: r.id, ids: rows.map((w) => w.id as string) };
}

export type Decision =
  | { kind: 'approved' | 'declined'; id: string }
  | { kind: 'not_found' }
  | { kind: 'refused'; status: number; code: string; message: string };

const refuse = (status: number, code: string, message: string): Decision => ({ kind: 'refused', status, code, message });

/**
 * The manager's decision. Checks, in order: the request is this RFQ's; it is pending; the person is the manager it was addressed to and still the RFQ's manager (Managers on); it is not their own work
 * (isOwnWork; the Owner and the Admin are never approvers, the route's permission check refuses them first); the terms are still the ones asked about (else it is cancelled and the manager is told to read again);
 * a decline carries a reason of 10 to 500 characters. It changes nothing else and sends nothing.
 */
export async function decideApproval(tx: Tx, a: { rfqId: string; requestId: string; userId: string; decision: 'approve' | 'decline'; reason?: string | null; now?: Date }): Promise<Decision> {
  const now = a.now ?? new Date();
  const actor = `user:${a.userId}`;
  const r = (await tx.query(`SELECT * FROM approval_request WHERE id = $1 AND rfq_id = $2 FOR UPDATE`, [a.requestId, a.rfqId])).rows[0];
  if (!r) return { kind: 'not_found' };
  if (r.status !== 'pending') return refuse(409, 'not_pending', r.status === 'cancelled' ? 'This request was cancelled. Read the page again.' : 'This request was already decided.');
  const rfq = (await tx.query(`SELECT assignee_id, created_by_id, forwarded_by_id, requested_by_id, passed_from_id FROM rfq WHERE id = $1`, [a.rfqId])).rows[0];
  if (isOwnWork(a.userId, rfq) || r.requested_by === a.userId) return refuse(403, 'own_work', 'Nobody approves their own work.');
  const ctx = await approvalContext(tx, a.rfqId);
  if (r.manager_id !== a.userId || ctx?.manager?.id !== a.userId) return refuse(403, 'not_your_approval', 'This request is not yours to decide.');
  const reason = (a.reason ?? '').trim();
  if (a.decision === 'decline' && (reason.length < DECLINE_MIN || reason.length > DECLINE_MAX)) return refuse(400, 'reason_needed', `Give a reason of ${DECLINE_MIN} to ${DECLINE_MAX} characters for declining.`);
  if (a.decision === 'approve' && reason.length > DECLINE_MAX) return refuse(400, 'note_too_long', `A note is ${DECLINE_MAX} characters at most.`);
  if (r.kind === 'markup' || r.kind === 'credit') {
    const now_ = await commercialTermsOf(tx, r.subject_id);
    if (!now_ || now_.status !== 'draft' || now_.hash !== String(r.terms_hash).trim()) {
      await cancelWhere(tx, { rfqId: a.rfqId, ids: [r.id], why: 'terms changed', actor, statuses: ['pending'] });
      return refuse(409, 'terms_changed', 'The terms changed after this was asked. Read the page again.');
    }
  }
  if (r.kind === 'protection_skip') {
    // the request stands only while it is the booking leg's own current one (the leg was not cancelled by a reopen and no newer request replaced it)
    const leg = (await tx.query(`SELECT 1 FROM booking_leg WHERE id = $1 AND skip_approval_id = $2 AND cancelled_at IS NULL`, [r.subject_id, r.id])).rowCount;
    if (!leg) {
      await cancelWhere(tx, { rfqId: a.rfqId, ids: [r.id], why: 'terms changed', actor, statuses: ['pending'] });
      return refuse(409, 'terms_changed', 'This request no longer stands. Read the page again.');
    }
  }
  const status = a.decision === 'approve' ? 'approved' : 'declined';
  await tx.query(`UPDATE approval_request SET status = $2, decided_by = $3, decided_at = $4, decision_reason = $5 WHERE id = $1`, [r.id, status, a.userId, now, reason || null]);
  await addTimeline(tx, { rfqId: a.rfqId, actor, kind: `approval.${status}`, data: { kind: r.kind, hash: String(r.terms_hash).trim(), ...(a.decision === 'decline' ? { reason } : {}) } });
  await audit(tx, { actor, action: status === 'approved' ? 'approval.approved' : 'approval.declined', entity: 'approval_request', entityId: r.id, data: { rfq: a.rfqId, kind: r.kind, subject: r.subject_id, hash: String(r.terms_hash).trim(), ...(reason ? { reason } : {}) } });
  const ref = ctx?.reference ?? '';
  await noteAlert(tx, { userId: r.requested_by, kind: 'approval_decided', rfqId: a.rfqId, text: `${ref}: your manager ${status === 'approved' ? 'approved' : 'declined'} the request.` });
  if (r.kind === 'protection_skip' && status === 'approved') await movePassedOn(tx, a.rfqId, 'partner_reply', now);   // the skip stands: the protection step is over for this leg (decision 38)
  return { kind: status === 'approved' ? 'approved' : 'declined', id: r.id };
}

/**
 * Brings every pending request in line with who the RFQ's manager is NOW (docs/plans/ROLES.md 7.7). Called after the Admin changes a manager or the Managers switch, after a pass-on, when a person is deactivated,
 * at Send and when the approvals are read, so none of them can leave a request waiting on someone who can no longer decide.
 *  - Managers switched off, no manager any more, or the RFQ has no assignee: cancelled; the coordinator then follows the no-manager rules;
 *  - the RFQ was passed on (its assignee is no longer the person who asked): cancelled, and asked again of the new assignee's manager when the quotation still stands;
 *  - the manager was changed: the request is moved to the new manager (one new alert).
 */
export async function reconcileApprovals(tx: Tx, o: { actor?: string; rfqId?: string; now?: Date } = {}): Promise<{ cancelled: number; moved: number; asked: number }> {
  const actor = o.actor ?? AUTOMATION;
  const pending = (await tx.query(`SELECT id, rfq_id, kind, subject_id, requested_by, manager_id FROM approval_request WHERE status = 'pending' AND ($1::uuid IS NULL OR rfq_id = $1) ORDER BY requested_at`, [o.rfqId ?? null])).rows;
  const out = { cancelled: 0, moved: 0, asked: 0 };
  const seen = new Map<string, Awaited<ReturnType<typeof approvalContext>>>();
  const reAsk = new Set<string>();
  for (const r of pending) {
    if (!seen.has(r.rfq_id)) seen.set(r.rfq_id, await approvalContext(tx, r.rfq_id));
    const ctx = seen.get(r.rfq_id)!;
    if (!ctx) continue;
    const why = !ctx.managersOn ? 'managers switched off' : !ctx.assigneeId ? 'rfq unassigned' : !ctx.manager ? 'manager removed' : r.requested_by !== ctx.assigneeId ? 'passed on' : null;
    if (why) {
      out.cancelled += await cancelWhere(tx, { rfqId: r.rfq_id, ids: [r.id], why, actor, statuses: ['pending'] });
      if (why === 'passed on') reAsk.add(r.rfq_id);
    } else if (ctx.manager && r.manager_id !== ctx.manager.id) {
      await tx.query(`UPDATE approval_request SET manager_id = $2, reminder_at = NULL WHERE id = $1 AND status = 'pending'`, [r.id, ctx.manager.id]);
      await addTimeline(tx, { rfqId: r.rfq_id, actor, kind: 'approval.moved', data: { kind: r.kind, from: r.manager_id, to: ctx.manager.id } });
      await audit(tx, { actor, action: 'approval.moved', entity: 'approval_request', entityId: r.id, data: { rfq: r.rfq_id, kind: r.kind, from: r.manager_id, to: ctx.manager.id } });
      await noteAlert(tx, { userId: ctx.manager.id, kind: 'approval_needed', rfqId: r.rfq_id, text: `${ctx.reference} needs your approval: ${WHAT[r.kind as ApprovalKind]}.` });
      out.moved++;
    }
  }
  // passed on: the new assignee's manager is asked about the draft that stands (the new assignee is the requester of the new request)
  for (const rfqId of reAsk) {
    const ctx = seen.get(rfqId);
    const q = (await tx.query(`SELECT id FROM customer_quote WHERE rfq_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [rfqId])).rows[0];
    if (q && ctx?.assigneeId) out.asked += (await ensureApprovals(tx, { quoteId: q.id, actor: `user:${ctx.assigneeId}`, now: o.now })).requested;
  }
  return out;
}
