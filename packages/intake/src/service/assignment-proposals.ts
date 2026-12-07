import type { Tx } from '@spot/db';
import { isPaused } from '@spot/kernel';

/**
 * THE ONE PROPOSED RULE (docs/plans/LEARNING.md 3.10, review point R7 "Proposed rule only"; round 3.5). A PROPOSAL, shown to the person who owns the setting (the Owner: "The Owner also holds assignment rules",
 * role definitions) and NEVER applied by itself: accepting it only adds a row to the Owner's list, which changes nothing until the Owner saves the rules (the existing route, audited). It is not a learning entry and
 * is not counted as learning. Read-only: nothing here writes.
 *
 * Made from the review log's claims (kind `assignment`, field `claim`: a person took an UNASSIGNED RFQ), by the web only (an Aqeel card click is not counted, plan question 8), in the last 180 days, and not later
 * passed on by the same person. A proposal is "mode + origin country + destination country of the first lane -> that person" when:
 *   - ONE active coordinator claimed at least PROPOSE_AFTER different RFQs of that kind, and nobody else claimed one of that kind in the window;
 *   - no assignment rule already names that mode and those two countries (on or off: the Owner has already decided about it);
 *   - learning is not paused.
 * Nothing about price, coverage, sanctions, approval or Send is read or proposed: only who took which kind of RFQ. The Owner sees names and counts, never an RFQ.
 */
export const PROPOSE_AFTER = 5;
export const PROPOSE_WINDOW_DAYS = 180;
export interface AssignmentProposal { mode: string; originCountry: string; destCountry: string; assigneeId: string; assigneeName: string; claims: number }

export async function assignmentProposals(tx: Tx, now: Date = new Date()): Promise<AssignmentProposal[]> {
  if (await isPaused(tx)) return [];
  const rows = (await tx.query(
    `WITH c AS (
       SELECT l.user_id, l.rfq_id, ln.mode, left(ln.origin_locode, 2) AS oc, left(ln.dest_locode, 2) AS dc
         FROM review_log l JOIN rfq_lane ln ON ln.rfq_id = l.rfq_id AND ln.tenant_id = l.tenant_id AND ln.seq = 1
        WHERE l.kind = 'assignment' AND l.field = 'claim' AND l.via = 'web' AND l.at > $1::timestamptz - make_interval(days => $2)
          AND ln.mode IS NOT NULL AND ln.origin_locode IS NOT NULL AND ln.dest_locode IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM review_log p WHERE p.kind = 'assignment' AND p.field = 'pass_on' AND p.rfq_id = l.rfq_id AND p.user_id = l.user_id AND p.at > l.at)
     )
     SELECT c.mode, c.oc, c.dc, min(c.user_id::text) AS user_id, count(DISTINCT c.rfq_id)::int AS n
       FROM c GROUP BY c.mode, c.oc, c.dc
      HAVING count(DISTINCT c.user_id) = 1 AND count(DISTINCT c.rfq_id) >= $3
      ORDER BY n DESC, c.mode, c.oc, c.dc LIMIT 20`, [now, PROPOSE_WINDOW_DAYS, PROPOSE_AFTER])).rows as Array<{ mode: string; oc: string; dc: string; user_id: string; n: number }>;
  if (!rows.length) return [];
  const rules = (await tx.query(`SELECT mode, origin_country, dest_country FROM assignment_rule`)).rows as Array<{ mode: string | null; origin_country: string | null; dest_country: string | null }>;
  const people = new Map((await tx.query(`SELECT id, display_name FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows.map((r) => [r.id as string, (r.display_name as string | null) ?? '']));
  const out: AssignmentProposal[] = [];
  for (const r of rows) {
    if (!people.has(r.user_id)) continue;
    if (rules.some((x) => x.mode === r.mode && x.origin_country === r.oc && x.dest_country === r.dc)) continue;
    out.push({ mode: r.mode, originCountry: r.oc, destCountry: r.dc, assigneeId: r.user_id, assigneeName: people.get(r.user_id)!, claims: r.n });
  }
  return out.slice(0, 10);
}
