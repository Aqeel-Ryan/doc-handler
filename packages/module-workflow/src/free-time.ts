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
/** A clock started by an arrival (source 'milestone') has no days until a person or a document gives them: free_days, last_free_day and days_left are empty and the state is 'days_needed'. */
export interface ClockRow { id: string; kind: Clock; start_event: string; start_date: string; start_place: string | null; free_days: number | null; source: 'document' | 'entered' | 'milestone'; source_ref: string | null; last_free_day: string | null; days_left: number | null; state: 'running' | 'last_days' | 'exceeded' | 'days_needed' }
const ymd = (d: unknown) => { const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

export async function clocksOf(tx: Tx, jobId: string, now = new Date()): Promise<ClockRow[]> {
  const today = now.toISOString().slice(0, 10);
  return (await tx.query(`SELECT id, kind, start_event, start_date, start_place, free_days, source, source_ref FROM job_free_time WHERE job_id = $1 ORDER BY kind`, [jobId])).rows.map((r) => {
    const start = ymd(r.start_date);
    if (r.free_days == null) return { id: r.id, kind: r.kind, start_event: r.start_event, start_date: start, start_place: r.start_place ?? null, free_days: null, source: r.source, source_ref: r.source_ref, last_free_day: null, days_left: null, state: 'days_needed' } as ClockRow;
    const last = addDays(start, r.free_days - 1), left = daysBetween(today, last);
    return { id: r.id, kind: r.kind, start_event: r.start_event, start_date: start, start_place: r.start_place ?? null, free_days: r.free_days, source: r.source, source_ref: r.source_ref, last_free_day: last, days_left: left, state: left < 0 ? 'exceeded' : left <= 2 ? 'last_days' : 'running' } as ClockRow;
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
    if (c.state === 'days_needed') continue;       // started by the arrival, the days not entered yet: a task already asks for them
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


/**
 * The cargo arrived at its port of discharge by sea: the free-time clocks start there (port storage, demurrage, detention), dated by the arrival, at that port. The days are never assumed: a last free
 * day read from the arrival notice for that port gives the port-storage days; every other clock waits for a person (or a document) to enter its days, and a task says so, once.
 * It is only a SEA arrival at the PORT OF DISCHARGE: never a transshipment hub (a sea or air leg follows), never an air, road or rail arrival, and never an event that is not known to be at the port (with
 * legs saved, the event must be attached to the sea leg that ends there). A shipment with no legs saved is taken as a sea arrival only for a job that is FCL or LCL.
 * Idempotent: a clock that already exists (entered by a person, or given by a document) is left as it is. Returns the clocks it started.
 */
/** The clocks an arrival starts for a job of this mode: LCL has only the warehouse storage clock; everything else keeps all three. */
export const clocksFor = (mode: string | null | undefined): readonly Clock[] => (mode === 'LCL' ? ['port_storage'] : CLOCKS);

export async function startArrivalClocks(tx: Tx, shipmentId: string, a: { legSequence?: number | null; legMode?: string | null; at: Date; place?: string | null }): Promise<Array<{ jobId: string; kind: Clock }>> {
  if (a.legMode && a.legMode !== 'sea') return [];   // an air, road or rail arrival
  const legs = (await tx.query(`SELECT sequence, mode FROM shipment_leg WHERE shipment_id = $1`, [shipmentId])).rows as Array<{ sequence: number; mode: string }>;
  let seaLeg = false;
  if (legs.length) {
    const mine = legs.find((l) => l.sequence === (a.legSequence ?? -1));
    if (!mine || mine.mode !== 'sea') return [];                                                                       // not known to be the end of a sea leg
    if (legs.some((l) => l.sequence > mine.sequence && (l.mode === 'sea' || l.mode === 'air'))) return [];           // a hub: the journey goes on by vessel or flight
    seaLeg = true;
  }
  const start = a.at.toISOString().slice(0, 10);
  const place = a.place?.trim().slice(0, 120) || null;
  const lfd = (await tx.query(`SELECT due_at FROM deadline WHERE shipment_id = $1 AND kind = 'last_free_day' ORDER BY due_at LIMIT 1`, [shipmentId])).rows[0]?.due_at as Date | undefined;
  const lfdDay = lfd ? new Date(lfd).toISOString().slice(0, 10) : null;
  const started: Array<{ jobId: string; kind: Clock }> = [];
  for (const job of (await tx.query(`SELECT id, reference, mode, assignee_user_id, handed_to_user_id FROM job WHERE shipment_id = $1 AND status = 'open' AND (mode IN ('FCL', 'LCL') OR (mode IS NULL AND $2::boolean))`, [shipmentId, seaLeg])).rows) {
    const need: string[] = [];
    // An LCL consignment shares a container the line does not hand over: no container demurrage or detention, only the storage of the goods at the warehouse (the port_storage clock). FCL and a job with no mode: all three.
    for (const kind of clocksFor(job.mode)) {
      const fromDoc = kind === 'port_storage' && lfdDay && lfdDay >= start ? daysBetween(start, lfdDay) + 1 : null;
      const r = await tx.query(
        `INSERT INTO job_free_time (tenant_id, job_id, kind, start_event, start_date, start_place, free_days, source, source_ref, set_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, 'service:tracking')
         ON CONFLICT (tenant_id, job_id, kind) DO NOTHING`,
        [job.id, kind, `Arrival${place ? ` at ${place}` : ' at the port of discharge'}`, start, place, fromDoc && fromDoc <= 365 ? fromDoc : null, fromDoc && fromDoc <= 365 ? 'document' : 'milestone', fromDoc && fromDoc <= 365 ? 'the arrival notice' : null]);
      if (!r.rowCount) continue;
      started.push({ jobId: job.id, kind });
      if (!(fromDoc && fromDoc <= 365)) need.push(kind.replace('_', ' '));
    }
    if (started.some((x) => x.jobId === job.id)) {
      const where = place ?? 'the port of discharge', still = need.join(', ') || 'none';
      await addEvent(tx, job.id, { department: null, kind: 'freetime.started', actor: 'service:tracking', summary: `Free time started by the arrival at ${where} on ${start}. The days still to be entered: ${still}.` });
      if (need.length) await raiseTask(tx, await escalationPeople(tx, { assignee_user_id: job.assignee_user_id ?? null, handed_to_user_id: job.handed_to_user_id ?? null }), `${job.reference}: enter the free days (${need.join(', ')})`,
        `The cargo arrived${place ? ` at ${place}` : ''} on ${start}. The clocks started that day. Enter the free days from the document: MARSA assumes none.`, `/jobs/${job.id}`, 'service:tracking');
    }
  }
  return started;
}

export interface ArrivedWithoutClocks { job_id: string; reference: string; mode: string | null; clocks_to_add: string; customer: string | null; stage: string; department: string; owner: string | null; port: string | null; arrived_on: string; days_since: number; last_free_day_on_notice: string | null }

/**
 * Jobs that had ALREADY arrived at their port of discharge by sea and have no free-time clock at all: the clocks start by themselves at an arrival from now on, and nothing is back-filled, so
 * these are listed for staff to add the days by hand (Job > Free time). Open jobs only; a job whose empty is back (a container return is recorded) is left out, and so is one that has any clock.
 * Read-only: it changes nothing. `clocks_to_add` is what an arrival would have started for the job's mode (LCL: warehouse storage only; otherwise port storage, demurrage and detention). `lastFreeDayOnNotice` is the last free day a document gave, when there is one, so the days can be worked out.
 */
export async function arrivedWithoutClocks(tx: Tx, now = new Date()): Promise<ArrivedWithoutClocks[]> {
  const rows = (await tx.query(
    `SELECT j.id, j.reference, j.mode, j.customer_name, j.stage, j.current_department, u.display_name AS owner, m.location, m.occurred_at,
            (SELECT min(d.due_at) FROM deadline d WHERE d.shipment_id = j.shipment_id AND d.kind = 'last_free_day') AS lfd
       FROM job j
       JOIN LATERAL (
         SELECT m.location, m.occurred_at FROM shipment_milestone m LEFT JOIN shipment_leg l ON l.id = m.leg_id
          WHERE m.shipment_id = j.shipment_id AND m.kind IN ('arrived', 'discharged')
            AND ((m.leg_id IS NULL AND NOT EXISTS (SELECT 1 FROM shipment_leg x WHERE x.shipment_id = j.shipment_id))
              OR (l.mode = 'sea' AND NOT EXISTS (SELECT 1 FROM shipment_leg x WHERE x.shipment_id = j.shipment_id AND x.mode IN ('sea', 'air') AND x.sequence > l.sequence)))
          ORDER BY m.occurred_at LIMIT 1) m ON true
       LEFT JOIN app_user u ON u.id = j.assignee_user_id
      WHERE j.status = 'open' AND j.shipment_id IS NOT NULL
        AND (j.mode IN ('FCL', 'LCL') OR (j.mode IS NULL AND EXISTS (SELECT 1 FROM shipment_leg x WHERE x.shipment_id = j.shipment_id AND x.mode = 'sea')))
        AND NOT EXISTS (SELECT 1 FROM job_free_time f WHERE f.job_id = j.id)
        AND NOT EXISTS (SELECT 1 FROM container_return r WHERE r.job_id = j.id)
      ORDER BY m.occurred_at, j.reference`)).rows;
  return rows.map((r) => ({
    job_id: r.id, reference: r.reference, mode: r.mode ?? null, clocks_to_add: clocksFor(r.mode).map((k) => k.replace('_', ' ')).join(', '), customer: r.customer_name, stage: r.stage, department: r.current_department, owner: r.owner ?? null, port: r.location ?? null,
    arrived_on: new Date(r.occurred_at).toISOString().slice(0, 10), days_since: Math.floor((now.getTime() - new Date(r.occurred_at).getTime()) / 86_400_000),
    last_free_day_on_notice: r.lfd ? new Date(r.lfd).toISOString().slice(0, 10) : null,
  }));
}
