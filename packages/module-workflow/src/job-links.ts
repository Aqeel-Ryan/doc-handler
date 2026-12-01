import { mayWorkIn } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { defaultEntryDepartment } from './hub/entry.ts';
import { addEvent, createJob, getJob, WorkflowError, type Actor } from './jobs.ts';

const asActorOf = (a: Actor) => ({ role: a.role, functions: a.functions });

/**
 * The job a shipment file belongs to, for the person asking: only if they may see that job (a job in another department is "not found", the same rule as the job page). Null when the file has no
 * job (a plain upload) or the job is not theirs to see.
 */
export async function jobOfShipment(tx: Tx, actor: Actor, shipmentId: string): Promise<{ id: string; reference: string } | null> {
  const row = (await tx.query(`SELECT id FROM job WHERE shipment_id = $1 ORDER BY created_at LIMIT 1`, [shipmentId])).rows[0] as { id: string } | undefined;
  if (!row) return null;
  const j = await getJob(tx, actor, row.id);
  return j ? { id: j.id, reference: j.reference } : null;
}

export interface JobReferences {
  /** The shipment file's own reference, its booking and B/L numbers as typed, the bookings made for it, and the containers seen on its legs and milestones. */
  shipment: { id: string; reference: string } | null;
  bookings: Array<{ id: string; reference: string }>;
  bookingNo: string | null;
  blNo: string | null;
  containers: string[];
}

/** The other references of one job (only for someone who may see the job; null otherwise). */
export async function jobReferences(tx: Tx, actor: Actor, jobId: string): Promise<JobReferences | null> {
  const j = await getJob(tx, actor, jobId);
  if (!j) return null;
  const sid = (j as unknown as { shipment_id: string | null }).shipment_id;
  const shipment = sid ? (await tx.query(`SELECT id, reference, booking_no, bl_no FROM shipment WHERE id = $1`, [sid])).rows[0] : null;
  const bookings = (await tx.query(`SELECT id, reference FROM booking WHERE job_id = $1 OR ($2::uuid IS NOT NULL AND shipment_id = $2) ORDER BY created_at`, [jobId, sid])).rows;
  const containers = sid ? (await tx.query(
    `SELECT container_no FROM leg_container WHERE shipment_id = $1 UNION SELECT container_no FROM shipment_milestone WHERE shipment_id = $1 AND container_no IS NOT NULL ORDER BY 1`, [sid])).rows.map((r) => r.container_no as string) : [];
  return { shipment: shipment ? { id: shipment.id, reference: shipment.reference } : null, bookings, bookingNo: shipment?.booking_no ?? null, blNo: shipment?.bl_no ?? null, containers };
}

/** The file must be a plain upload: no job yet. */
async function looseShipment(tx: Tx, shipmentId: string) {
  const s = (await tx.query(`SELECT id, reference, direction, mode, origin_country, destination_country FROM shipment WHERE id = $1 AND archived_at IS NULL`, [shipmentId])).rows[0];
  if (!s) throw new WorkflowError('not_found', 'Not found.');
  if ((await tx.query(`SELECT 1 FROM job WHERE shipment_id = $1`, [shipmentId])).rows[0]) throw new WorkflowError('conflict', 'This file already belongs to a job.');
  return s as { id: string; reference: string; direction: string | null; mode: string | null; origin_country: string | null; destination_country: string | null };
}

/** Link a plain upload to a job the person may see that has no file yet. Recorded on the job and in the audit log. */
export async function linkShipmentToJob(tx: Tx, actor: Actor, shipmentId: string, jobId: string): Promise<void> {
  const s = await looseShipment(tx, shipmentId);
  const j = await getJob(tx, actor, jobId);
  if (!j) throw new WorkflowError('not_found', 'Not found.');
  if ((j as unknown as { shipment_id: string | null }).shipment_id) throw new WorkflowError('conflict', 'That job already has a shipment file.');
  if (!mayWorkIn(asActorOf(actor), j.current_department)) throw new WorkflowError('forbidden', 'You cannot work on that job.');
  await tx.query(`UPDATE job SET shipment_id = $2, updated_at = now() WHERE id = $1 AND shipment_id IS NULL`, [jobId, shipmentId]);
  await addEvent(tx, jobId, { department: j.current_department, kind: 'file_linked', summary: `Shipment file ${s.reference} was linked to this job.`, actor: actor.label });
  await audit(tx, { actor: actor.label, action: 'job.file_linked', entity: 'job', entityId: jobId, data: { shipmentId, reference: s.reference } });
}

/** Make a job for a plain upload (it starts in Sales, as every job does) and link the file to it. */
export async function createJobForShipment(tx: Tx, actor: Actor, shipmentId: string): Promise<{ id: string; reference: string }> {
  const s = await looseShipment(tx, shipmentId);
  const job = await createJob(tx, actor, { direction: (s.direction as 'import' | 'export' | 'transit' | null) ?? null, mode: (s.mode as never) ?? null, origin_country: s.origin_country, destination_country: s.destination_country }, { department: await defaultEntryDepartment(tx) });
  await tx.query(`UPDATE job SET shipment_id = $2, updated_at = now() WHERE id = $1`, [job.id, shipmentId]);
  await addEvent(tx, job.id, { department: 'sales', kind: 'file_linked', summary: `Created for shipment file ${s.reference}.`, actor: actor.label });
  await audit(tx, { actor: actor.label, action: 'job.created_for_file', entity: 'job', entityId: job.id, data: { shipmentId, reference: s.reference } });
  return { id: job.id, reference: job.reference };
}
