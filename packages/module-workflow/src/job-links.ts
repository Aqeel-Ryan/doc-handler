import type { Tx } from '@marsa/db';
import { getJob, type Actor } from './jobs.ts';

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
