import type { Tx } from '@spot/db';
import { addTimeline } from './timeline.ts';
import { audit } from './audit.ts';
import { savedChoice } from './choices.ts';

/**
 * "PASSED ON BY ME" (decision 38; migration 0065). An RFQ moves to the assignee's "Passed on by me" list at the moment the person chose (ask-once choice 1, copied onto the RFQ at Won as `handover_moment`
 * so a later change applies to later RFQs only):
 *   partner_reply       once every leg of the won RFQ has the partner's reply on the booking path: the reply to the protection document, or, when no protection step applies (or it was skipped), the reply to the
 *                       rate request that is already on record (the RFQ was won on it);
 *   confirmation_sent   once every leg's booking confirmation was sent (or recorded as sent by hand).
 * It is a LIST SCOPE and a FLAG (rfq.passed_on_at), never a reassignment: the same person still holds the RFQ and can edit it (the confirmation may still need sending). The move is a system event, not a review,
 * and nothing is sent. Returns true when it moved the RFQ now. Safe to call again.
 */
export type HandoverMoment = 'partner_reply' | 'confirmation_sent';
export const HANDOVER_MOMENTS: readonly HandoverMoment[] = ['partner_reply', 'confirmation_sent'];

export async function movePassedOn(tx: Tx, rfqId: string, moment: HandoverMoment, now: Date = new Date()): Promise<boolean> {
  const r = (await tx.query(`SELECT assignee_id, handover_moment, passed_on_at, status FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r || r.status !== 'won' || r.passed_on_at || !r.assignee_id) return false;
  // an RFQ won before the person had answered the question takes their answer when they give it (ask-once choice 1); an answer given later never moves an RFQ that already has its moment
  const chosen = r.handover_moment ?? (await savedChoice(tx, r.assignee_id, 'passed_on_moment'));
  if (chosen !== moment) return false;
  if (!r.handover_moment) await tx.query(`UPDATE rfq SET handover_moment = $2 WHERE id = $1`, [rfqId, moment]);
  const legs = (await tx.query(`SELECT * FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL AND generation = (SELECT max(generation) FROM booking_leg WHERE rfq_id = $1)`, [rfqId])).rows;
  if (!legs.length) return false;
  let due: boolean;
  if (moment === 'confirmation_sent') due = legs.every((l) => l.confirmed_at);
  else {
    due = true;
    for (const l of legs) {
      const noStep = !(l.cases as string[]).length;
      const replied = (await tx.query(`SELECT 1 FROM partner_reply WHERE rfq_id = $1 AND partner_id = $2 AND purpose = 'protection' LIMIT 1`, [rfqId, l.partner_id])).rowCount;
      const skipped = l.protection_answer === 'no' && (!l.skip_approval_id || (await tx.query(`SELECT 1 FROM approval_request WHERE id = $1 AND status = 'approved'`, [l.skip_approval_id])).rowCount);
      if (!(noStep || replied || skipped)) { due = false; break; }
    }
  }
  if (!due) return false;
  await tx.query(`UPDATE rfq SET passed_on_at = $2, updated_at = now() WHERE id = $1`, [rfqId, now]);
  await addTimeline(tx, { rfqId, actor: 'system:booking', kind: 'booking.passed_on', data: { moment } });
  await audit(tx, { actor: 'system:booking', action: 'booking.passed_on', entity: 'rfq', entityId: rfqId, data: { moment } });
  return true;
}
