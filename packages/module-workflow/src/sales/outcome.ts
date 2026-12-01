import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { lastStage } from '../stages.ts';

/**
 * How a Sales job ends when the company has no Operations to hand it to (or loses the sale).
 *   won   the customer accepted and the booking is confirmed (stage "booked"): the job is closed as won. A company that has Operations hands the job on instead (handOff records the win and the job stays open).
 *   lost  the customer declined, or went quiet: any open Sales job can be closed as lost, with an optional reason. Unsent drafts to partners and the customer are withdrawn.
 * Both are done by a person, never by a timer, and leave an event on the job and an audit row. A closed job reads as Won / Lost on its page and counts in the Sales numbers.
 */
export type SalesOutcome = 'won' | 'lost';

const DRAFT_KINDS = `('rfq', 'enquiry_clarification', 'status_update', 'customer_quote', 'booking_confirmation')`;

export async function closeSalesJob(tx: Tx, actor: Actor, jobId: string, outcome: SalesOutcome, reason?: string): Promise<JobRow> {
  const job = await lockJob(tx, actor, jobId);
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is already closed.');
  if (job.current_department !== 'sales') throw new WorkflowError('conflict', 'Only a job that is with Sales can be closed as won or lost here.');
  if (outcome === 'won' && job.stage !== lastStage('sales')) throw new WorkflowError('conflict', 'A job is won once the booking is confirmed. Finish the earlier steps first.');
  const why = reason?.trim().slice(0, 300) || null;
  if (outcome === 'lost') await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND status = 'draft' AND kind IN ${DRAFT_KINDS}`, [jobId]);
  const updated = jobRow((await tx.query(`UPDATE job SET status = $2, details = details - 'paused', rfq_deadline = CASE WHEN $2 = 'lost' THEN NULL ELSE rfq_deadline END, updated_at = now() WHERE id = $1 RETURNING *`, [jobId, outcome])).rows[0]);
  await addEvent(tx, jobId, {
    department: 'sales', kind: outcome === 'won' ? 'job.won' : 'job.lost', actor: actor.label,
    summary: outcome === 'won' ? 'Job won: the customer confirmed the booking.' : `Job lost${why ? `: ${why}` : '.'}`,
    data: { reason: why },
  });
  await audit(tx, { actor: actor.label, action: outcome === 'won' ? 'job.won' : 'job.lost', entity: 'job', entityId: jobId, data: { reason: why } });
  return updated;
}
