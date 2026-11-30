import type { Tx } from '@marsa/db';
import { WorkflowError } from '../jobs.ts';
import { etaOf } from '../timeline.ts';
import { companyName } from '../sales/sourcing.ts';

export interface JobFacts { reference: string; customer: string | null; booking: string | null; bl: string | null; company: string; port: string | null; eta: string | null; containers: string | null }

/** What MARSA already holds about the job, nothing more: the merge fields are filled from this and from the sender. */
export async function jobFactsForEmail(tx: Tx, jobId: string): Promise<JobFacts> {
  const j = (await tx.query(`SELECT j.reference, j.customer_name, COALESCE(j.discharge_port, j.destination_port) AS destination_port, j.shipment_id FROM job j WHERE j.id = $1`, [jobId])).rows[0];
  if (!j) throw new WorkflowError('not_found', 'Not found.');
  const s = j.shipment_id ? (await tx.query(`SELECT booking_no, bl_no, (SELECT string_agg(DISTINCT container_no, ', ') FROM leg_container c WHERE c.shipment_id = shipment.id) AS containers FROM shipment WHERE id = $1`, [j.shipment_id])).rows[0] : null;
  const eta = await etaOf(tx, jobId).catch(() => null);
  return { reference: j.reference, customer: j.customer_name, booking: s?.booking_no ?? null, bl: s?.bl_no ?? null, company: await companyName(tx), port: j.destination_port ?? null, eta: eta ? eta.toISOString().slice(0, 10) : null, containers: s?.containers ?? null };
}

const refLine = (f: JobFacts, l: 'en' | 'ar') => [f.reference, f.booking ? (l === 'en' ? `booking ${f.booking}` : `الحجز ${f.booking}`) : null, f.bl ? (l === 'en' ? `B/L ${f.bl}` : `بوليصة الشحن ${f.bl}`) : null].filter(Boolean).join(l === 'en' ? ', ' : '، ');

/** The merge fields of an email type for one job and one language, filled from the job and the sender. */
export function fieldValues(f: JobFacts, sender: { sender_name: string | null; sender_role: string | null }, extra: Record<string, string | null> = {}) {
  return (l: 'en' | 'ar'): Record<string, string | null> => ({
    customer_name: f.customer ?? (l === 'en' ? 'Sir/Madam' : 'الفاضل'), job_number: f.reference, job_reference_line: refLine(f, l), bl_number: f.bl, booking_number: f.booking, container_numbers: f.containers,
    eta: f.eta, port_of_discharge: f.port, company_name: f.company, ...sender, ...extra,
  });
}

