import type { Tx } from '@spot/db';
import { rfqReadiness } from '../service/readiness.ts';
import { cardVisibleSql } from '../service/mail-access.ts';
import { nextFactsOf } from './panel.ts';
import { nextStep, type NextStep } from './nextstep.ts';
import { dismissalsOf, strongOf } from './marks.ts';
import type { SignCode } from '../sort/index.ts';

/**
 * "To do": ONLY RFQ work that waits on this person (decision 37 items 7 and 8; the third-batch ruling). One item per RFQ (a bunch), with the reasons it waits and ONE next step.
 * Not here: ordinary mail, Possible RFQs (only their COUNTS are given, split into strong and other, so the list can say "3 possible RFQs"; no option lists them), RFQs nobody holds (those are on the board), and RFQs of other people. Managers have no mail: their approvals are on their board, and the route
 * answers them 404 before it gets here.
 */
export type TodoReason = 'check_request' | 'review_price' | 'send_draft' | 'read_reply' | 'approval_declined';
export interface TodoItem { rfqId: string; reference: string; customer: string | null; reasons: TodoReason[]; next: NextStep; since: string; /** How many mails of this RFQ the product knows (the bunch). */ mails: number }
export interface Todo {
  counts: { total: number; check_request: number; review_price: number; send_draft: number; read_reply: number; approval_declined: number; possibleStrong: number; possibleOther: number };
  items: TodoItem[];
}

export async function loadTodo(tx: Tx, userId: string, o: { limit?: number } = {}): Promise<Todo> {
  const rfqs = (await tx.query(
    `SELECT r.id, r.reference, c.name AS customer, r.updated_at, r.customer_email, r.customer_email_confirmed_at,
            (SELECT count(*)::int FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AS reviews_open,
            (SELECT count(*)::int FROM rfq_mail_ref x WHERE x.rfq_id = r.id) AS mails,
            EXISTS (SELECT 1 FROM approval_request a WHERE a.rfq_id = r.id AND a.requested_by = $1 AND a.status = 'declined'
                     AND NOT EXISTS (SELECT 1 FROM approval_request b WHERE b.rfq_id = a.rfq_id AND b.kind = a.kind AND b.subject_id = a.subject_id AND b.requested_at > a.requested_at)) AS declined
       FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
      WHERE r.assignee_id = $1 AND r.status = 'open' ORDER BY r.updated_at DESC LIMIT $2`, [userId, Math.min(o.limit ?? 100, 200)])).rows;
  const items: TodoItem[] = [];
  const counts = { total: 0, check_request: 0, review_price: 0, send_draft: 0, read_reply: 0, approval_declined: 0, possibleStrong: 0, possibleOther: 0 };
  for (const r of rfqs) {
    const readiness = await rfqReadiness(tx, r.id);
    const needsCheck = !readiness.quotation.ok || r.reviews_open > 0 || (!!r.customer_email && !r.customer_email_confirmed_at);
    const f = await nextFactsOf(tx, userId, r.id, { needsCheck });
    const reasons: TodoReason[] = [];
    if (f.replyToRead) reasons.push('read_reply');
    if (f.needsCheck) reasons.push('check_request');
    if (f.priceToReview) reasons.push('review_price');
    if (f.draftToSend) reasons.push('send_draft');
    if (r.declined) reasons.push('approval_declined');
    if (!reasons.length) continue;
    for (const k of reasons) counts[k]++;
    counts.total++;
    items.push({ rfqId: r.id, reference: r.reference, customer: r.customer ?? null, reasons, next: nextStep({ rfqId: r.id, ...f }), since: new Date(r.updated_at).toISOString(), mails: r.mails });
  }
  // Possible RFQs: counts only (the person's own marks, minus the ones they said "not for us" to)
  const possible = (await tx.query(
    `SELECT t.mailbox_id, t.provider_ref, t.signs FROM triage_item t WHERE t.state = 'open' AND t.kind <> 'processing_failed' AND NOT ('partner_reply_unlinked' = ANY(t.signs)) AND ${cardVisibleSql('t', 1)}`, [userId])).rows as Array<{ mailbox_id: string; provider_ref: string; signs: SignCode[] }>;
  const dismissed = await dismissalsOf(tx, userId);
  for (const p of possible) if (dismissed.has(p.mailbox_id, p.provider_ref)) continue; else if (strongOf(p.signs)) counts.possibleStrong++; else counts.possibleOther++;
  return { counts, items };
}
