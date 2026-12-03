import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor, type JobRow } from '../jobs.ts';
import { AUTOMATION } from './sourcing.ts';

/**
 * A customer who asks to cancel. MARSA never cancels on a mail, but it must stop chasing for a job that may be dead:
 *   pause   (automatic, on the mail): unsent drafts to partners and the customer are withdrawn, the quote deadline stops, and no timer
 *           (comparing, document chasing, customs, haulage, reminders) touches the job. Anything already sent cannot be recalled.
 *   resume  (a person): the customer did not mean it; the job carries on (the partners can be asked again with one click).
 *   cancel  (a person): the job is closed as cancelled, and who still holds a request is listed so they can be told.
 */

export interface Pause { reason: 'cancel_requested'; at: string; from: string }
export const pausedOf = (job: Pick<JobRow, 'details'>): Pause | null => ((job.details as Record<string, unknown> | null)?.paused as Pause | undefined) ?? null;

const withdrawDrafts = async (tx: Tx, jobId: string) =>
  (await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND status = 'draft' AND kind IN ('rfq', 'enquiry_clarification', 'status_update', 'customer_quote', 'booking_confirmation')`, [jobId])).rowCount ?? 0;

/** Who was already asked for a price and has not answered: those requests cannot be recalled, only followed by a message. */
async function openRequests(tx: Tx, jobId: string): Promise<string[]> {
  return (await tx.query(`SELECT p.name FROM job_message m JOIN freight_partner p ON p.id = m.partner_id WHERE m.job_id = $1 AND m.kind = 'rfq' AND m.status = 'sent' AND m.replied_at IS NULL ORDER BY p.name`, [jobId])).rows.map((r) => r.name as string);
}

export async function pauseForCancellation(tx: Tx, job: JobRow, from: string, now = new Date()): Promise<{ withdrawn: number; stillOut: string[] }> {
  const pause: Pause = { reason: 'cancel_requested', at: now.toISOString(), from };
  await tx.query(`UPDATE job SET details = details || $2::jsonb, rfq_deadline = NULL, updated_at = now() WHERE id = $1`, [job.id, JSON.stringify({ paused: pause })]);
  const withdrawn = await withdrawDrafts(tx, job.id);
  const stillOut = await openRequests(tx, job.id);
  await addEvent(tx, job.id, {
    department: job.current_department, kind: 'job.paused', actor: AUTOMATION.label,
    summary: `The customer asks to cancel, so the job is PAUSED: nothing more is sent to partners or the customer, and no timer touches it.${withdrawn ? ` ${withdrawn} unsent draft${withdrawn === 1 ? ' was' : 's were'} withdrawn.` : ''}${stillOut.length ? ` ${stillOut.join(', ')} ${stillOut.length === 1 ? 'was' : 'were'} already asked for a rate and cannot be recalled: tell them if it is cancelled.` : ''} Confirm the cancellation, or resume the job if they did not mean it.`,
    data: { from, withdrawn, still_out: stillOut },
  });
  await audit(tx, { actor: AUTOMATION.label, action: 'job.paused', entity: 'job', entityId: job.id, data: { from } });
  return { withdrawn, stillOut };
}

export async function resumeJob(tx: Tx, actor: Actor, jobId: string): Promise<JobRow> {
  const job = await lockJob(tx, actor, jobId);
  if (!pausedOf(job)) throw new WorkflowError('conflict', 'This job is not paused.');
  await tx.query(`UPDATE job SET details = details - 'paused', updated_at = now() WHERE id = $1`, [jobId]);
  await addEvent(tx, jobId, { department: job.current_department, kind: 'job.resumed', actor: actor.label, summary: 'The job was resumed: the customer did not mean to cancel. Automation carries on; prepare the rate requests again if they were withdrawn.' });
  await audit(tx, { actor: actor.label, action: 'job.resumed', entity: 'job', entityId: jobId, data: {} });
  return jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0] as JobRow);
}

/** A person confirms: the job is closed as cancelled. Returns who still holds an unanswered request. */
export async function cancelJob(tx: Tx, actor: Actor, jobId: string, reason?: string): Promise<{ stillOut: string[] }> {
  const job = await lockJob(tx, actor, jobId);
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is already closed.');
  await withdrawDrafts(tx, jobId);
  const stillOut = await openRequests(tx, jobId);
  await tx.query(`UPDATE job SET status = 'cancelled', details = details - 'paused', updated_at = now() WHERE id = $1`, [jobId]);
  await addEvent(tx, jobId, {
    department: job.current_department, kind: 'job.cancelled', actor: actor.label,
    summary: `The job was cancelled${reason?.trim() ? `: ${reason.trim().slice(0, 200)}` : ''}.${stillOut.length ? ` ${stillOut.join(', ')} still hold${stillOut.length === 1 ? 's' : ''} a request: tell ${stillOut.length === 1 ? 'them' : 'them'} to disregard it.` : ''}`,
    data: { still_out: stillOut },
  });
  await audit(tx, { actor: actor.label, action: 'job.cancelled', entity: 'job', entityId: jobId, data: { reason: reason ?? null } });
  return { stillOut };
}
