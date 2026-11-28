import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';

/**
 * Free-time clocks: port storage free time, the line's free days for demurrage, and for detention. Each has a start event, a start date and a number of free days that a document gave or
 * a person entered (never a default). The job shows the days left; at two days left the job's owner and the Owners and Managers get a task; when the days are used up they are told again.
 * The empty container's return is recorded with its interchange receipt and any deposit.
 */
export const CLOCKS = ['port_storage', 'demurrage', 'detention'] as const;
export type Clock = (typeof CLOCKS)[number];
export interface ClockRow { id: string; kind: Clock; start_event: string; start_date: string; free_days: number; source: 'document' | 'entered'; source_ref: string | null; last_free_day: string; days_left: number; state: 'running' | 'last_days' | 'exceeded' }
const ymd = (d: unknown) => { const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

export async function clocksOf(tx: Tx, jobId: string, now = new Date()): Promise<ClockRow[]> {
  const today = now.toISOString().slice(0, 10);
  return (await tx.query(`SELECT id, kind, start_event, start_date, free_days, source, source_ref FROM job_free_time WHERE job_id = $1 ORDER BY kind`, [jobId])).rows.map((r) => {
    const start = ymd(r.start_date), last = addDays(start, r.free_days - 1), left = daysBetween(today, last);
    return { id: r.id, kind: r.kind, start_event: r.start_event, start_date: start, free_days: r.free_days, source: r.source, source_ref: r.source_ref, last_free_day: last, days_left: left, state: left < 0 ? 'exceeded' : left <= 2 ? 'last_days' : 'running' } as ClockRow;
  });
}

export async function setClock(tx: Tx, actor: Actor, jobId: string, a: { kind: string; startEvent: string; startDate: string; freeDays: number; source: 'document' | 'entered'; sourceRef?: string | null }): Promise<void> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  if (!(CLOCKS as readonly string[]).includes(a.kind)) throw new WorkflowError('invalid', 'Choose port storage, demurrage or detention.');
  if (!a.startEvent.trim()) throw new WorkflowError('invalid', 'Say what starts the clock (for example the discharge of the vessel).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.startDate)) throw new WorkflowError('invalid', 'Give the date the clock starts.');
  if (!Number.isInteger(a.freeDays) || a.freeDays < 1 || a.freeDays > 365) throw new WorkflowError('invalid', 'Give the number of free days, from the document or as agreed: MARSA assumes none.');
  if (a.source === 'document' && !a.sourceRef?.trim()) throw new WorkflowError('invalid', 'Say which document gave the free days.');
  await tx.query(
    `INSERT INTO job_free_time (tenant_id, job_id, kind, start_event, start_date, free_days, source, source_ref, set_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id, job_id, kind) DO UPDATE SET start_event = EXCLUDED.start_event, start_date = EXCLUDED.start_date, free_days = EXCLUDED.free_days, source = EXCLUDED.source, source_ref = EXCLUDED.source_ref, set_by = EXCLUDED.set_by, set_at = now(), alerted_at = NULL, escalated_at = NULL`,
    [jobId, a.kind, a.startEvent.trim().slice(0, 120), a.startDate, a.freeDays, a.source, a.sourceRef?.trim() || null, actor.label]);
  await audit(tx, { actor: actor.label, action: 'freetime.set', entity: 'job', entityId: jobId, data: { kind: a.kind, start: a.startDate, days: a.freeDays, source: a.source } });
  await addEvent(tx, jobId, { department: null, kind: 'note', actor: actor.label, summary: `Free time (${a.kind.replace('_', ' ')}): ${a.freeDays} days from ${a.startEvent.trim()} on ${a.startDate}${a.source === 'document' ? ` (${a.sourceRef})` : ' (entered)'}` });
}
export async function clearClock(tx: Tx, actor: Actor, jobId: string, kind: string): Promise<void> {
  jobRow(await lockJob(tx, actor, jobId));
  await tx.query(`DELETE FROM job_free_time WHERE job_id = $1 AND kind = $2`, [jobId, kind]);
  await audit(tx, { actor: actor.label, action: 'freetime.cleared', entity: 'job', entityId: jobId, data: { kind } });
}

/** One look at a job's clocks: two days left or fewer is a task (once), used up is a second one (once). Returns what it did. */
export async function freeTimeTick(tx: Tx, jobId: string, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const job = (await tx.query(`SELECT id, reference, assignee_user_id, handed_to_user_id, status FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!job || job.status !== 'open') return did;
  const done = (await tx.query(`SELECT 1 FROM container_return WHERE job_id = $1 LIMIT 1`, [jobId])).rows[0];
  for (const c of await clocksOf(tx, jobId, now)) {
    if (c.kind === 'detention' && done) continue; // the empty is back: detention stops running
    const label = c.kind.replace('_', ' ');
    const stored = (await tx.query(`SELECT alerted_at, escalated_at FROM job_free_time WHERE id = $1`, [c.id])).rows[0];
    const people = await escalationPeople(tx, { assignee_user_id: job.assignee_user_id ?? null, handed_to_user_id: job.handed_to_user_id ?? null });
    if (c.state === 'last_days' && !stored.alerted_at) {
      await raiseTask(tx, people, `${job.reference}: ${c.days_left} day${c.days_left === 1 ? '' : 's'} of ${label} free time left`, `The free time ends on ${c.last_free_day}. Get the cargo out or the container back before then, or ask for more time.`, `/jobs/${jobId}`, 'service:freetime');
      await tx.query(`UPDATE job_free_time SET alerted_at = now() WHERE id = $1`, [c.id]);
      did.push(`alerted: ${label}, ${c.days_left} left`);
    } else if (c.state === 'exceeded' && !stored.escalated_at) {
      await raiseTask(tx, people, `${job.reference}: the ${label} free time is used up`, `It ended on ${c.last_free_day}. Charges are running: find out the amount and act today.`, `/jobs/${jobId}`, 'service:freetime');
      await tx.query(`UPDATE job_free_time SET escalated_at = now(), alerted_at = COALESCE(alerted_at, now()) WHERE id = $1`, [c.id]);
      did.push(`escalated: ${label}`);
    }
  }
  return did;
}

export interface ReturnRow { id: string; container_no: string | null; returned_on: string; interchange_ref: string; deposit_amount: number | null; deposit_currency: string | null; deposit_refunded_on: string | null }
export async function returnsOf(tx: Tx, jobId: string): Promise<ReturnRow[]> {
  return (await tx.query(`SELECT id, container_no, returned_on, interchange_ref, deposit_amount, deposit_currency, deposit_refunded_on FROM container_return WHERE job_id = $1 ORDER BY recorded_at`, [jobId])).rows
    .map((r) => ({ id: r.id, container_no: r.container_no, returned_on: ymd(r.returned_on), interchange_ref: r.interchange_ref, deposit_amount: r.deposit_amount == null ? null : Number(r.deposit_amount), deposit_currency: r.deposit_currency?.trim() ?? null, deposit_refunded_on: r.deposit_refunded_on ? ymd(r.deposit_refunded_on) : null }));
}
export async function recordReturn(tx: Tx, actor: Actor, jobId: string, a: { containerNo?: string | null; returnedOn: string; interchangeRef: string; depositAmount?: number | null; depositCurrency?: string | null }): Promise<void> {
  jobRow(await lockJob(tx, actor, jobId));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.returnedOn)) throw new WorkflowError('invalid', 'Give the date the empty container went back.');
  if (!a.interchangeRef.trim()) throw new WorkflowError('invalid', 'Give the interchange receipt reference: the return is not recorded without it.');
  if (a.depositAmount != null && (!(a.depositAmount >= 0) || !/^[A-Za-z]{3}$/.test(a.depositCurrency ?? ''))) throw new WorkflowError('invalid', 'A deposit needs an amount and a three-letter currency.');
  await tx.query(`INSERT INTO container_return (tenant_id, job_id, container_no, returned_on, interchange_ref, deposit_amount, deposit_currency, recorded_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)`, [jobId, a.containerNo?.trim().toUpperCase() || null, a.returnedOn, a.interchangeRef.trim(), a.depositAmount ?? null, a.depositAmount != null ? a.depositCurrency!.toUpperCase() : null, actor.label]);
  await audit(tx, { actor: actor.label, action: 'freetime.returned', entity: 'job', entityId: jobId, data: { container: a.containerNo ?? null, interchange: a.interchangeRef } });
  await addEvent(tx, jobId, { department: null, kind: 'note', actor: actor.label, summary: `Empty container returned on ${a.returnedOn}, interchange receipt ${a.interchangeRef.trim()}${a.depositAmount != null ? `, deposit ${a.depositCurrency!.toUpperCase()} ${a.depositAmount} to be refunded` : ''}` });
}
export async function recordDepositRefund(tx: Tx, actor: Actor, jobId: string, id: string, on: string): Promise<void> {
  jobRow(await lockJob(tx, actor, jobId));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new WorkflowError('invalid', 'Give the date the deposit came back.');
  const r = await tx.query(`UPDATE container_return SET deposit_refunded_on = $3 WHERE id = $1 AND job_id = $2 AND deposit_amount IS NOT NULL AND deposit_refunded_on IS NULL`, [id, jobId, on]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'There is no deposit waiting to be refunded on that return.');
  await audit(tx, { actor: actor.label, action: 'freetime.deposit_refunded', entity: 'job', entityId: jobId, data: { id, on } });
}
