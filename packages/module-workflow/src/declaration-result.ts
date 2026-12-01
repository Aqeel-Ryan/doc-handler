import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';

/**
 * What the customs system did with a declaration, as the declarant records it: the lane, the inspection in detail (type, date, place, outcome, a referral to another authority with its
 * expected time), and anything customs CHANGED (the value, the code, the duty). A change raises a task to tell the job's owner and the customer BEFORE paying, and paying is refused
 * until a person has recorded whether the company accepts or objects, with a reason. A delay caused by an authority raises "check demurrage exemption eligibility".
 */
async function inCustoms(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs') throw new WorkflowError('invalid', 'The result is recorded while the job is in Customs.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  const d = (await tx.query(`SELECT status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { status: string } | undefined;
  if (!d || ['draft', 'ready'].includes(d.status)) throw new WorkflowError('conflict', 'Record the declaration as filed first.');
  return { job, d };
}
const one = (s: string | null | undefined, n = 300) => (s?.trim() ? s.trim().slice(0, n) : null);

export async function recordLane(tx: Tx, actor: Actor, jobId: string, lane: string, known: string[]): Promise<void> {
  await inCustoms(tx, actor, jobId);
  const l = known.find((k) => k.toLowerCase() === lane.trim().toLowerCase());
  if (known.length && !l) throw new WorkflowError('invalid', `"${lane}" is not a lane of this system: ${known.join(', ')}.`);
  const v = l ?? one(lane, 40);
  if (!v) throw new WorkflowError('invalid', 'Say which lane the system gave.');
  await tx.query(`UPDATE customs_declaration SET lane = $2, updated_at = now() WHERE job_id = $1`, [jobId, v]);
  await audit(tx, { actor: actor.label, action: 'customs.lane_recorded', entity: 'job', entityId: jobId, data: { lane: v } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `The customs system gave the ${v} lane` });
}

export interface InspectionIn { type?: string | null; at?: string | null; location?: string | null; outcome?: string | null; authorityDelay?: boolean; referralAuthority?: string | null; referralExpectedAt?: string | null; note?: string | null }
export async function recordInspectionDetail(tx: Tx, actor: Actor, jobId: string, a: InspectionIn): Promise<void> {
  const { job } = await inCustoms(tx, actor, jobId);
  const at = a.at ? new Date(a.at) : null, ref = a.referralExpectedAt ? new Date(a.referralExpectedAt) : null;
  if ((at && Number.isNaN(at.getTime())) || (ref && Number.isNaN(ref.getTime()))) throw new WorkflowError('invalid', 'Give the date and time as a date.');
  if (!a.type?.trim() && !a.outcome?.trim() && !a.note?.trim()) throw new WorkflowError('invalid', 'Say what the inspection was or what customs found.');
  await tx.query(
    `UPDATE customs_declaration SET status = CASE WHEN status IN ('submitted', 'inspection') THEN 'inspection' ELSE status END, inspection_type = $2, inspection_at = $3, inspection_location = $4, inspection_outcome = $5, authority_delay = $6,
       referral_authority = $7, referral_expected_at = $8, inspection_note = COALESCE($9, inspection_note), updated_at = now() WHERE job_id = $1`,
    [jobId, one(a.type, 80), at, one(a.location, 200), one(a.outcome, 500), !!a.authorityDelay, one(a.referralAuthority, 120), ref, one(a.note, 1000)]);
  await audit(tx, { actor: actor.label, action: 'customs.inspection_recorded', entity: 'job', entityId: jobId, data: { type: a.type ?? null, outcome: a.outcome ?? null, authority_delay: !!a.authorityDelay, referral: a.referralAuthority ?? null } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `Inspection: ${[a.type, a.location, a.outcome].filter(Boolean).join(', ') || a.note}${a.referralAuthority ? `; referred to ${a.referralAuthority}${a.referralExpectedAt ? ` (expected ${String(a.referralExpectedAt).slice(0, 10)})` : ''}` : ''}` });
  if (a.authorityDelay) await raiseTask(tx, await escalationPeople(tx, { assignee_user_id: job.assignee_user_id ?? null, handed_to_user_id: job.handed_to_user_id ?? null }), `${job.reference}: check demurrage exemption eligibility`, 'The cargo was held by an authority. Check whether the delay qualifies for an exemption from demurrage or storage charges, and ask the line or terminal before the free time runs out.', `/jobs/${jobId}`, 'service:customs');
}

export interface Reassessment { id: string; kind: string; before_text: string; after_text: string; noted_by: string; noted_at: string; decision: 'accept' | 'object' | null; decision_reason: string | null; decided_by: string | null }
export async function listReassessments(tx: Tx, jobId: string): Promise<Reassessment[]> {
  return (await tx.query(`SELECT id, kind, before_text, after_text, noted_by, noted_at, decision, decision_reason, decided_by FROM declaration_reassessment WHERE job_id = $1 ORDER BY noted_at`, [jobId])).rows.map((r) => ({ ...r, noted_at: new Date(r.noted_at).toISOString() }));
}
export async function noteReassessment(tx: Tx, actor: Actor, jobId: string, a: { kind: string; before: string; after: string }): Promise<string> {
  const { job } = await inCustoms(tx, actor, jobId);
  if (!['value', 'code', 'duty', 'other'].includes(a.kind)) throw new WorkflowError('invalid', 'Say what customs changed: the value, the code or the duty.');
  if (!a.before.trim() || !a.after.trim()) throw new WorkflowError('invalid', 'Say what it was and what customs made it.');
  const id = (await tx.query(`INSERT INTO declaration_reassessment (tenant_id, job_id, kind, before_text, after_text, noted_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`, [jobId, a.kind, a.before.trim().slice(0, 300), a.after.trim().slice(0, 300), actor.label])).rows[0].id as string;
  await audit(tx, { actor: actor.label, action: 'customs.reassessment_noted', entity: 'job', entityId: jobId, data: { kind: a.kind, before: a.before, after: a.after } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `Customs changed the ${a.kind}: ${a.before.trim()} became ${a.after.trim()}` });
  await raiseTask(tx, await escalationPeople(tx, { assignee_user_id: job.assignee_user_id ?? null, handed_to_user_id: job.handed_to_user_id ?? null }), `${job.reference}: customs changed the ${a.kind}. Tell the customer before paying`, `It was ${a.before.trim()} and customs made it ${a.after.trim()}. Tell the job's owner and the customer BEFORE the duty is paid, then record whether the company accepts or objects.`, `/jobs/${jobId}`, 'service:customs');
  return id;
}
/** A declarant records whether the company accepts or objects to what customs changed, with the reason. The caller has checked that the person is a declarant. */
export async function decideReassessment(tx: Tx, actor: Actor, jobId: string, id: string, decision: 'accept' | 'object', reason: string): Promise<void> {
  await inCustoms(tx, actor, jobId);
  if (reason.trim().length < 3) throw new WorkflowError('invalid', 'Say why.');
  const r = await tx.query(`UPDATE declaration_reassessment SET decision = $3, decision_reason = $4, decided_by = $5, decided_at = now() WHERE id = $1 AND job_id = $2 AND decision IS NULL`, [id, jobId, decision, reason.trim().slice(0, 500), actor.label]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'That change is already decided, or there is no such change.');
  await audit(tx, { actor: actor.label, action: 'customs.reassessment_decided', entity: 'job', entityId: jobId, data: { id, decision, reason } });
}
/** Paying is refused while a change customs made is still undecided. */
export async function assertNoOpenReassessment(tx: Tx, jobId: string): Promise<void> {
  const n = Number((await tx.query(`SELECT count(*) AS n FROM declaration_reassessment WHERE job_id = $1 AND decision IS NULL`, [jobId])).rows[0].n);
  if (n) throw new WorkflowError('conflict', `Customs changed something and ${n === 1 ? 'it has' : `${n} changes have`} not been decided. Tell the customer, then record whether you accept or object, before paying.`);
}
