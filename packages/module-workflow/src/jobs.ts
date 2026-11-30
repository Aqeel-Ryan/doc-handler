import { DEPARTMENT_INFO, DEPARTMENTS, mayWorkIn, visibleDepartments, type Department, type Role } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { audit, codify } from '@marsa/kernel';
import { dateOnly } from './sales/text.ts';
import { firstStage, isStageOf, lastStage, stageIndex, stageLabel } from './stages.ts';

/**
 * Jobs and the hand-off between departments.
 *
 * Department visibility is enforced HERE, in every query, from the caller's role and department
 * (@marsa/access visibleDepartments). A job outside the caller's departments is "not found", never "forbidden",
 * so the existence of other departments' work is not revealed. A department sees:
 *   - its queue: jobs currently in it;
 *   - handed on: jobs it passed to another department (read-only, so Sales can follow a job it won).
 */

export class WorkflowError extends Error {
  constructor(readonly code: 'not_found' | 'forbidden' | 'invalid' | 'conflict', message: string) {
    super(message);
  }
}

export interface Actor {
  /** user:<id> or service:<name>, for audit and events. */
  label: string;
  userId: string | null;
  role: Role;
  /** The functions the person's company department covers (empty for a service login). */
  functions: readonly Department[];
}

const asActor = (a: Actor) => ({ role: a.role, functions: a.functions });

/** A job as read from the database: calendar dates as 'YYYY-MM-DD' text (see dateOnly). */
export function jobRow<T extends { ready_date?: unknown; required_by?: unknown }>(r: T): T {
  return { ...r, ready_date: dateOnly(r.ready_date), required_by: dateOnly(r.required_by) };
}

/** One line of the cargo list as the customer states it: a quantity of identical pieces, each length x width x height in cm, optionally each piece's own weight in kg. */
export interface JobPiece { qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg?: number | null }

export interface JobInput {
  customer_name?: string | null;
  customer_email?: string | null;
  direction?: 'import' | 'export' | 'transit' | null;
  mode?: 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL' | null;
  origin_country?: string | null;
  origin_port?: string | null;
  destination_country?: string | null;
  /** The FINAL DESTINATION, what the customer sees (round 2a of docs/plans/DIVERSION-ROAD.md; migration 0139). */
  destination_port?: string | null;
  /** The SEA port the cargo is discharged at: the end of the last sea leg once legs are saved. Drives the arrival, the free-time clocks and the truck's pickup. Empty: the destination. */
  discharge_port?: string | null;
  /** Where customs is cleared, a port or a border post. Drives the customs country. Empty: the destination. */
  customs_entry_point?: string | null;
  commodity?: string | null;
  container_type?: string | null;
  container_count?: number | null;
  /** Pallets (a part-load road rate per pallet is charged on this). */
  pallet_count?: number | null;
  weight_kg?: number | null;
  volume_cbm?: number | null;
  incoterm?: string | null;
  ready_date?: string | null;
  required_by?: string | null;
  /** Per-piece dimensions (air volumetric weight is worked from them when present). Stored as jsonb; not an amendment-tracked field. */
  pieces?: JobPiece[] | null;
  details?: Record<string, unknown>;
}

export interface JobRow extends Required<Omit<JobInput, 'details'>> {
  id: string; reference: string; details: Record<string, unknown>;
  current_department: Department; stage: string; status: 'open' | 'won' | 'lost' | 'cancelled' | 'done';
  assignee_user_id: string | null; source: 'manual' | 'email'; source_mail_id: string | null; shipment_id: string | null;
  rfq_deadline: Date | null; selected_quote_id: string | null;
  /** The margin Sales confirmed for this shipment, and the partner quote it was confirmed for (a different chosen quote means it is confirmed again). */
  margin_pct: string | number | null; margin_quote_id: string | null; margin_set_by: string | null; margin_set_at: Date | null; margin_note: string | null;
  /** Where the duty is paid, recorded by Customs (migration 0138); empty until a person says. */
  duty_paid_at?: 'first_gcc_entry' | 'destination' | null;
  hs_code: string | null; hs_status: 'provisional' | 'confirmed' | null; hs_set_by: Department | null; hs_flag: string | null; cargo_value: number | null; cargo_currency: string | null;
  created_by: string; created_at: Date; updated_at: Date;
  /** The Sales manager an enquiry is allocated to, and a hand-over to one named person (migration 0104). */
  allocated_to_user_id?: string | null; allocated_by?: string | null; allocated_at?: Date | null; handed_to_user_id?: string | null; handed_to_dept?: Department | null; handed_by?: string | null; handed_at?: Date | null;
}

export const JOB_FIELDS = [
  'customer_name', 'customer_email', 'direction', 'mode', 'origin_country', 'origin_port', 'destination_country', 'destination_port',
  'commodity', 'container_type', 'container_count', 'pallet_count', 'weight_kg', 'volume_cbm', 'incoterm', 'ready_date', 'required_by',
] as const;

/** The two ports that follow the destination until somebody says otherwise. destination_port stays the final destination, what the customer sees. */
export const PORT_FIELDS = ['discharge_port', 'customs_entry_point'] as const;
/** The sea discharge port of a job: its own, else the destination. */
export const dischargePortOf = (j: { discharge_port?: string | null; destination_port?: string | null }): string | null => j.discharge_port ?? j.destination_port ?? null;
/** The customs entry point of a job: its own, else the destination. */
export const customsEntryOf = (j: { customs_entry_point?: string | null; destination_port?: string | null }): string | null => j.customs_entry_point ?? j.destination_port ?? null;

export async function nextReference(tx: Tx, now = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const name = `job:${year}`;
  const n = (await tx.query(
    `INSERT INTO tenant_counter (tenant_id, name, value) VALUES (app_current_tenant(), $1, 1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counter.value + 1 RETURNING value`, [name])).rows[0].value as number;
  return `JOB-${year}-${String(n).padStart(4, '0')}`;
}

export async function addEvent(tx: Tx, jobId: string, e: { department?: Department | null; kind: string; summary: string; data?: Record<string, unknown>; actor: string }): Promise<void> {
  await tx.query(
    `INSERT INTO job_event (tenant_id, job_id, department, kind, summary, data, actor) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`,
    [jobId, e.department ?? null, e.kind, e.summary, JSON.stringify(e.data ?? {}), e.actor]);
}

/**
 * A new job always starts in Sales (an enquiry). `source` 'email' jobs are made by the mail automation
 * (actor service:…); only one job can come from one mail (unique index), so re-reading the mailbox is safe.
 */
export async function createJob(tx: Tx, actor: Actor, input: JobInput, opts: { source?: 'manual' | 'email'; sourceMailId?: string | null; now?: Date; /** The department the job starts in (its module's entry point); Sales unless said. */ department?: Department } = {}): Promise<JobRow> {
  const source = opts.source ?? 'manual';
  const dept: Department = opts.department ?? 'sales';
  if (source === 'manual' && !mayWorkIn(asActor(actor), dept)) throw new WorkflowError('forbidden', dept === 'sales' ? 'New jobs are started by Sales.' : 'You cannot start a job in that department.');
  const reference = await nextReference(tx, opts.now);
  const cols = ['reference', 'current_department', 'stage', 'source', 'source_mail_id', 'created_by', 'details', 'assignee_user_id', ...JOB_FIELDS, ...PORT_FIELDS, 'pieces'];
  const vals: unknown[] = [
    reference, dept, firstStage(dept), source, opts.sourceMailId ?? null, actor.label, JSON.stringify(input.details ?? {}),
    source === 'manual' ? actor.userId : null, ...JOB_FIELDS.map((f) => input[f] ?? null), ...PORT_FIELDS.map((f) => input[f] ?? input.destination_port ?? null), input.pieces?.length ? JSON.stringify(input.pieces) : null,
  ];
  const sql = `INSERT INTO job (tenant_id, ${cols.join(', ')}) VALUES (app_current_tenant(), ${vals.map((_, i) => `$${i + 1}`).join(', ')})
    ON CONFLICT (tenant_id, source_mail_id) WHERE source_mail_id IS NOT NULL DO NOTHING RETURNING *`;
  const created = (await tx.query(sql, vals)).rows[0] as JobRow | undefined;
  if (!created) throw new WorkflowError('conflict', 'A job already exists for that email.');
  const row = jobRow(created);
  await addEvent(tx, row.id, {
    // the history says which department the job started in: a customs request is not a sales enquiry
    department: dept, kind: 'job.created', actor: actor.label,
    summary: source === 'email' ? (dept === 'sales' ? 'Enquiry detected in an email and a job was created.' : 'A request arrived by email and a job was created.') : 'Job created.',
    data: { source, source_mail_id: opts.sourceMailId ?? null },
  });
  await audit(tx, { actor: actor.label, action: 'job.created', entity: 'job', entityId: row.id, data: { reference, source } });
  return row;
}

export type QueueScope = 'queue' | 'handed_on';

export interface JobListItem extends JobRow { access: 'work' | 'view'; stage_label: string; handed_to?: Department | null }

/** The caller's jobs: `queue` (in their departments now) or `handed_on` (passed to another department). */
export async function listJobs(tx: Tx, actor: Actor, scope: QueueScope = 'queue', filter: { department?: Department; q?: string; status?: string } = {}): Promise<JobListItem[]> {
  let depts = [...visibleDepartments(asActor(actor))] as Department[];
  if (filter.department) depts = depts.filter((d) => d === filter.department);
  if (!depts.length) return [];
  const params: unknown[] = [depts];
  let where = scope === 'queue'
    ? `j.current_department = ANY($1)`
    : `j.current_department <> ALL($1) AND EXISTS (SELECT 1 FROM job_handoff h WHERE h.job_id = j.id AND h.from_department = ANY($1))`;
  if (filter.status) { params.push(filter.status); where += ` AND j.status = $${params.length}`; }
  if (filter.q?.trim()) {
    params.push(`%${filter.q.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const p = '$' + params.length;
    // one box: the job number, the customer, the cargo, and the other references of the same cargo (the shipment file's, its booking and B/L numbers, a booking request's, a container number)
    where += ` AND (lower(j.reference) LIKE ${p} OR lower(coalesce(j.customer_name, '')) LIKE ${p} OR lower(coalesce(j.commodity, '')) LIKE ${p}
      OR j.shipment_id IN (SELECT s.id FROM shipment s WHERE lower(s.reference) LIKE ${p} OR lower(coalesce(s.bl_no, '')) LIKE ${p} OR lower(coalesce(s.booking_no, '')) LIKE ${p})
      OR j.id IN (SELECT b.job_id FROM booking b WHERE b.job_id IS NOT NULL AND lower(b.reference) LIKE ${p})
      OR j.shipment_id IN (SELECT b.shipment_id FROM booking b WHERE b.shipment_id IS NOT NULL AND lower(b.reference) LIKE ${p})
      OR j.shipment_id IN (SELECT lc.shipment_id FROM leg_container lc WHERE lower(lc.container_no) LIKE ${p})
      OR j.shipment_id IN (SELECT m.shipment_id FROM shipment_milestone m WHERE lower(coalesce(m.container_no, '')) LIKE ${p}))`;
  }
  const rows = (await tx.query(`SELECT j.* FROM job j WHERE ${where} ORDER BY j.updated_at DESC LIMIT 300`, params)).rows.map(jobRow) as JobRow[];
  return rows.map((r) => decorate(actor, r));
}

function decorate(actor: Actor, r: JobRow): JobListItem {
  return { ...r, access: mayWorkIn(asActor(actor), r.current_department) ? 'work' : 'view', stage_label: stageLabel(r.current_department, r.stage) };
}

/** How many jobs wait in the caller's queue, per department they can see (sidebar badge, Today). */
export async function queueCounts(tx: Tx, actor: Actor): Promise<Record<string, number>> {
  const depts = [...visibleDepartments(asActor(actor))] as Department[];
  if (!depts.length) return {};
  const rows = (await tx.query(
    `SELECT current_department AS d, count(*)::int AS n FROM job WHERE current_department = ANY($1) AND status = 'open' GROUP BY 1`, [depts])).rows;
  return Object.fromEntries(rows.map((r) => [r.d as string, r.n as number]));
}

export interface JobDetail extends JobListItem {
  handoffs: Array<{ id: string; from_department: Department; to_department: Department; handed_by: string; note: string | null; created_at: Date }>;
  events: Array<{ id: string; department: Department | null; kind: string; summary: string; /** The template the summary was composed from and its pieces, for showing it in the reader's language (D-63); absent when it matches none. */ code?: string; params?: Record<string, string>; data: Record<string, unknown>; actor: string; created_at: Date }>;
  /** Where the job can be handed on to from here. */
  can_hand_to: Department[];
  /** The Sales manager overseeing this enquiry (allocation), if any. */
  allocation: { user_id: string; name: string; by: string | null; at: string | null } | null;
  /** A hand-over to one named person of the department the job is in now; null when it is in the department's queue. */
  handed_person: { user_id: string; name: string; department: Department; by: string | null; at: string | null } | null;
  /** True when the current stage is the department's last, so a forward hand-off is allowed. */
  ready_to_hand_on: boolean;
}

/** Null when the caller may not see the job (never reveals that it exists). */
export async function getJob(tx: Tx, actor: Actor, id: string): Promise<JobDetail | null> {
  // A person the job was handed to who is no longer active: it is back in the department's queue (and its history says so) before anyone reads it.
  await (await import('./assignment.ts')).fallBackDeactivatedHandovers(tx, { jobId: id }).catch(() => 0);
  const found = (await tx.query(`SELECT * FROM job WHERE id = $1`, [id])).rows[0] as JobRow | undefined;
  if (!found) return null;
  const row = jobRow(found);
  const seen = visibleDepartments(asActor(actor));
  const handoffs = (await tx.query(`SELECT id, from_department, to_department, handed_by, note, created_at FROM job_handoff WHERE job_id = $1 ORDER BY created_at`, [id])).rows as JobDetail['handoffs'];
  const mine = seen.includes(row.current_department) || handoffs.some((h) => seen.includes(h.from_department));
  if (!mine) return null;
  // A department sees the timeline of its own steps only: events tagged with another department stay hidden from it,
  // unless the person sees every department.
  const all = seen.length === DEPARTMENTS.length;
  const events = (await tx.query(
    `SELECT id, department, kind, summary, data, actor, created_at FROM job_event WHERE job_id = $1 AND ($2::boolean OR department IS NULL OR department = ANY($3)) ORDER BY created_at`,
    [id, all, seen])).rows.map((r) => { const c = codify(r.summary); return c ? { ...r, code: c.code, params: c.params } : r; }) as JobDetail['events'];
  const people = new Map((await tx.query(`SELECT id, display_name FROM app_user WHERE id = ANY($1)`, [[found.allocated_to_user_id, found.handed_to_user_id].filter(Boolean)])).rows.map((r) => [r.id as string, r.display_name as string]));
  const f = found as unknown as { allocated_to_user_id: string | null; allocated_by: string | null; allocated_at: Date | null; handed_to_user_id: string | null; handed_to_dept: Department | null; handed_by: string | null; handed_at: Date | null };
  const allocation = f.allocated_to_user_id ? { user_id: f.allocated_to_user_id, name: people.get(f.allocated_to_user_id) ?? '—', by: f.allocated_by, at: f.allocated_at ? new Date(f.allocated_at).toISOString() : null } : null;
  const handed_person = f.handed_to_user_id && f.handed_to_dept ? { user_id: f.handed_to_user_id, name: people.get(f.handed_to_user_id) ?? '—', department: f.handed_to_dept, by: f.handed_by, at: f.handed_at ? new Date(f.handed_at).toISOString() : null } : null;
  return { ...decorate(actor, row), handoffs, events, can_hand_to: handTargets(row.current_department, handoffs), ready_to_hand_on: row.stage === lastStage(row.current_department), allocation, handed_person };
}

/** Forward targets of the department, plus a return to the department that last passed the job here. */
export function handTargets(current: Department, handoffs: Array<{ from_department: Department; to_department: Department }>): Department[] {
  const back = [...handoffs].reverse().find((h) => h.to_department === current)?.from_department;
  return [...new Set<Department>([...DEPARTMENT_INFO[current].next, ...(back ? [back] : [])])];
}

/** Locks the job for this change. Not found when the person cannot see it; forbidden when it is not in their department. */
export async function lockJob(tx: Tx, actor: Actor, id: string): Promise<JobRow> {
  const locked = (await tx.query(`SELECT * FROM job WHERE id = $1 FOR UPDATE`, [id])).rows[0] as JobRow | undefined;
  const row = locked && jobRow(locked);
  if (!row || !visibleDepartments(asActor(actor)).includes(row.current_department)) throw new WorkflowError('not_found', 'Not found.');
  if (!mayWorkIn(asActor(actor), row.current_department)) throw new WorkflowError('forbidden', 'This job is not in your department.');
  return row;
}

export async function updateJobDetails(tx: Tx, actor: Actor, id: string, patch: JobInput): Promise<JobRow> {
  const before = await lockJob(tx, actor, id);
  const sets: string[] = [];
  const vals: unknown[] = [id];
  for (const f of JOB_FIELDS) {
    if (patch[f] !== undefined && patch[f] !== before[f]) { vals.push(patch[f]); sets.push(`${f} = $${vals.length}`); }
  }
  // The discharge port and the customs entry point: what a person says (a value that differs from what the job has), else they follow the destination while they still equal it.
  const destChanged = patch.destination_port !== undefined && patch.destination_port !== before.destination_port;
  for (const f of PORT_FIELDS) {
    if (patch[f] !== undefined && patch[f] !== before[f]) { vals.push(patch[f]); sets.push(`${f} = $${vals.length}`); }
    else if (destChanged && (before[f] ?? null) === (before.destination_port ?? null)) { vals.push(patch.destination_port ?? null); sets.push(`${f} = $${vals.length}`); }
  }
  if (patch.pieces !== undefined && JSON.stringify(patch.pieces ?? null) !== JSON.stringify(before.pieces ?? null)) { vals.push(patch.pieces?.length ? JSON.stringify(patch.pieces) : null); sets.push(`pieces = $${vals.length}`); }
  if (!sets.length) return before;
  const row = jobRow((await tx.query(`UPDATE job SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, vals)).rows[0] as JobRow);
  await addEvent(tx, id, { department: before.current_department, kind: 'job.updated', actor: actor.label, summary: `Details updated: ${sets.map((s) => s.split(' ')[0]).join(', ')}.` });
  return row;
}

/** Moves a job to another stage of the department it is in. Backwards is allowed (a person fixing a mistake). */
export async function setStage(tx: Tx, actor: Actor, id: string, stage: string, note?: string): Promise<JobRow> {
  const row = await lockJob(tx, actor, id);
  if (!isStageOf(row.current_department, stage)) throw new WorkflowError('invalid', 'That step does not belong to this department.');
  if (row.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  if (stage === row.stage) return row;
  const done = row.current_department === 'accounts' && stage === lastStage('accounts');
  const updated = (await tx.query(
    `UPDATE job SET stage = $2, status = CASE WHEN $3 THEN 'done' ELSE status END, updated_at = now() WHERE id = $1 RETURNING *`, [id, stage, done])).rows.map(jobRow)[0] as JobRow;
  await addEvent(tx, id, {
    department: row.current_department, kind: 'job.stage', actor: actor.label,
    summary: `Moved to “${stageLabel(row.current_department, stage)}”${note ? `: ${note}` : '.'}`, data: { from: row.stage, to: stage },
  });
  await audit(tx, { actor: actor.label, action: 'job.stage_changed', entity: 'job', entityId: id, data: { from: row.stage, to: stage } });
  return updated;
}

/**
 * Hand the job to another department. Forward hand-offs need the department's last stage ("my part is done");
 * returning to the department that passed it here is always allowed. Sales -> Operations opens the shipment
 * file (the existing shipment record) from the job and records the win. The job stays open until Accounts closes it.
 */
export async function handOff(tx: Tx, actor: Actor, id: string, to: Department, note?: string, toUserId?: string | null): Promise<{ job: JobRow; shipmentId: string | null; handedTo?: string | null }> {
  const row = await lockJob(tx, actor, id);
  if (row.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  const handoffs = (await tx.query(`SELECT from_department, to_department FROM job_handoff WHERE job_id = $1 ORDER BY created_at`, [id])).rows;
  const targets = handTargets(row.current_department, handoffs);
  if (!targets.includes(to)) throw new WorkflowError('invalid', `${DEPARTMENT_INFO[row.current_department].short} cannot hand a job to ${DEPARTMENT_INFO[to]?.short ?? to}.`);
  const isReturn = [...handoffs].reverse().find((h) => h.to_department === row.current_department)?.from_department === to && !DEPARTMENT_INFO[row.current_department].next.includes(to);
  if (!isReturn && row.stage !== lastStage(row.current_department)) {
    throw new WorkflowError('conflict', `Finish “${stageLabel(row.current_department, lastStage(row.current_department))}” before handing this job on.`);
  }
  let shipmentId = row.shipment_id;
  if (row.current_department === 'sales' && to === 'documentation' && !shipmentId) shipmentId = await openShipmentFile(tx, row, actor);
  // A named person must be able to see the job in the next department: checked BEFORE anything changes.
  if (toUserId && !(await (await import('./assignment.ts')).mayReceive(tx, toUserId, to))) throw new WorkflowError('invalid', 'That person cannot see jobs in that department.');
  await tx.query(`INSERT INTO job_handoff (tenant_id, job_id, from_department, to_department, handed_by, note) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
    [id, row.current_department, to, actor.label, note?.trim() || null]);
  const job = (await tx.query(
    `UPDATE job SET current_department = $2, stage = $3, shipment_id = $4, assignee_user_id = NULL, handed_to_user_id = NULL, handed_to_dept = NULL, handed_by = NULL, handed_at = NULL, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, to, firstStage(to), shipmentId])).rows.map(jobRow)[0] as JobRow;
  if (row.current_department === 'sales' && to === 'documentation') {
    await addEvent(tx, id, { department: 'sales', kind: 'job.won', actor: actor.label, summary: 'Job won: the customer confirmed the booking.' });
  }
  const label = `${DEPARTMENT_INFO[row.current_department].short} → ${DEPARTMENT_INFO[to].short}`;
  await addEvent(tx, id, { department: row.current_department, kind: 'job.handoff', actor: actor.label, summary: `Handed to ${DEPARTMENT_INFO[to].label}${note?.trim() ? `: ${note.trim()}` : '.'}`, data: { from: row.current_department, to } });
  await addEvent(tx, id, { department: to, kind: 'job.received', actor: actor.label, summary: `Received from ${DEPARTMENT_INFO[row.current_department].label}.`, data: { from: row.current_department, shipment_id: shipmentId } });
  await audit(tx, { actor: actor.label, action: 'job.handed_off', entity: 'job', entityId: id, data: { path: label, shipment_id: shipmentId } });
  let handedTo: string | null = null;
  if (toUserId) handedTo = (await (await import('./assignment.ts')).handToPerson(tx, actor, id, to, toUserId)).name;
  return { job, shipmentId, handedTo };
}

/** Opens (or reuses, if the reference is taken) the shipment record the Operations file is built on. */
async function openShipmentFile(tx: Tx, job: JobRow, actor: Actor): Promise<string> {
  const existing = (await tx.query(`SELECT id FROM shipment WHERE reference = $1`, [job.reference])).rows[0];
  if (existing) return existing.id as string;
  const id = (await tx.query(
    `INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`,
    [job.reference, job.direction, job.mode, job.origin_country, job.destination_country])).rows[0].id as string;
  await audit(tx, { actor: actor.label, action: 'shipment.created_from_job', entity: 'shipment', entityId: id, data: { job_id: job.id, reference: job.reference } });
  return id;
}

export { stageIndex };
