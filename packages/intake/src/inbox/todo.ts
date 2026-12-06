import type { Tx } from '@spot/db';
import { rfqReadiness } from '../service/readiness.ts';
import { cardVisibleSql } from '../service/mail-access.ts';
import { nextFactsOf } from './panel.ts';
import { nextStep, type NextStep } from './nextstep.ts';
import { dismissalsOf, strongOf } from './marks.ts';
import { colleagueCounts } from '../service/colleague.ts';
import type { SignCode } from '../sort/index.ts';

/**
 * "To do": ONLY RFQ work that waits on this person (decision 37 items 7 and 8; the third-batch ruling). One item per RFQ (a bunch), with the reasons it waits and ONE next step.
 * Not here: ordinary mail, Possible RFQs (only their COUNTS are given, split into strong and other, so the list can say "3 possible RFQs"; no option lists them), RFQs nobody holds (those are on the board), and RFQs of other people. Managers have no mail: their approvals are on their board, and the route
 * answers them 404 before it gets here.
 */
export type TodoReason = 'check_request' | 'review_price' | 'send_draft' | 'read_reply' | 'approval_declined' | 'colleague_waiting' | 'colleague_replied';
export interface TodoItem { rfqId: string; reference: string; customer: string | null; reasons: TodoReason[]; next: NextStep; since: string; /** How many mails of this RFQ the product knows (the bunch). */ mails: number }
export interface Todo {
  /** `total` and every reason count are TRUE counts: every open RFQ of this person that waits on them, not the number in `items`. */
  counts: { total: number; check_request: number; review_price: number; send_draft: number; read_reply: number; approval_declined: number; colleague_waiting: number; colleague_replied: number; possibleStrong: number; possibleOther: number };
  /** One page of the RFQs that wait, newest change first (an RFQ with nothing waiting is never in the list). */
  items: TodoItem[];
  /** Pass it back as `cursor` for the next page; null when this was the last page. */
  nextCursor: string | null;
}
export const TODO_PAGE = 100;
export const TODO_PAGE_MAX = 200;
/** The cursor is the place of the last item given: its change time and its id (the order is newest change first, then id). */
const cursorOf = (i: { since: string; rfqId: string }) => `${i.since}|${i.rfqId}`;
const afterCursor = (i: { since: string; rfqId: string }, c: { since: string; id: string }) => i.since < c.since || (i.since === c.since && i.rfqId < c.id);
const parseCursor = (c: string | null | undefined): { since: string; id: string } | null => {
  const m = /^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z)\|([0-9a-f-]{36})$/i.exec(c ?? '');
  return m ? { since: m[1]!, id: m[2]!.toLowerCase() } : null;
};

/**
 * Every open RFQ of the person is looked at (no cut by recency: an RFQ that waits is never hidden behind newer ones that do not), so the counts are the truth.
 * The ones that wait are ordered newest change first and given a page at a time (`limit`, default 100, at most 200; `cursor` from the last page's `nextCursor`).
 */
export async function loadTodo(tx: Tx, userId: string, o: { limit?: number; cursor?: string | null } = {}): Promise<Todo> {
  const limit = Math.max(1, Math.min(Math.trunc(o.limit ?? TODO_PAGE) || TODO_PAGE, TODO_PAGE_MAX));
  const rfqs = (await tx.query(
    `SELECT r.id, r.reference, c.name AS customer, r.updated_at, r.customer_email, r.customer_email_confirmed_at,
            (SELECT count(*)::int FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AS reviews_open,
            (SELECT count(*)::int FROM rfq_mail_ref x WHERE x.rfq_id = r.id) AS mails,
            EXISTS (SELECT 1 FROM approval_request a WHERE a.rfq_id = r.id AND a.requested_by = $1 AND a.status = 'declined'
                     AND NOT EXISTS (SELECT 1 FROM approval_request b WHERE b.rfq_id = a.rfq_id AND b.kind = a.kind AND b.subject_id = a.subject_id AND b.requested_at > a.requested_at)) AS declined
       FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
      WHERE r.assignee_id = $1 AND r.status = 'open' ORDER BY r.updated_at DESC, r.id DESC`, [userId])).rows;
  const all: TodoItem[] = [];
  const counts = { total: 0, check_request: 0, review_price: 0, send_draft: 0, read_reply: 0, approval_declined: 0, colleague_waiting: 0, colleague_replied: 0, possibleStrong: 0, possibleOther: 0 };
  const colleague = await colleagueCounts(tx, rfqs.map((r) => r.id as string));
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
    // a question to a colleague (decision 48): a reply the coordinator has not answered is work for them; a question still waiting is shown so it is not forgotten
    const col = colleague.get(r.id);
    if (col?.replied) reasons.push('colleague_replied');
    if (col?.waiting) reasons.push('colleague_waiting');
    if (!reasons.length) continue;
    for (const k of reasons) counts[k]++;
    counts.total++;
    all.push({ rfqId: r.id, reference: r.reference, customer: r.customer ?? null, reasons, next: nextStep({ rfqId: r.id, ...f }), since: new Date(r.updated_at).toISOString(), mails: r.mails });
  }
  all.sort((a, b) => (a.since === b.since ? (a.rfqId < b.rfqId ? 1 : -1) : a.since < b.since ? 1 : -1));   // newest change first, then id (the order of the cursor)
  const cur = parseCursor(o.cursor);
  const rest = cur ? all.filter((i) => afterCursor(i, cur)) : all;
  const items = rest.slice(0, limit);
  const nextCursor = rest.length > limit ? cursorOf(items[items.length - 1]!) : null;
  // Possible RFQs: counts only (the person's own marks, minus the ones they said "not for us" to)
  const possible = (await tx.query(
    `SELECT t.mailbox_id, t.provider_ref, t.signs FROM triage_item t WHERE t.state = 'open' AND t.kind <> 'processing_failed' AND NOT ('partner_reply_unlinked' = ANY(t.signs)) AND ${cardVisibleSql('t', 1)}`, [userId])).rows as Array<{ mailbox_id: string; provider_ref: string; signs: SignCode[] }>;
  const dismissed = await dismissalsOf(tx, userId);
  for (const p of possible) if (dismissed.has(p.mailbox_id, p.provider_ref)) continue; else if (strongOf(p.signs)) counts.possibleStrong++; else counts.possibleOther++;
  return { counts, items, nextCursor };
}
