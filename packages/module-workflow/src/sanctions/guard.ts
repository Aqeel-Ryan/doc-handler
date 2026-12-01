import type { Tx } from '@marsa/db';
import { shipmentBlock } from './screen.ts';

/**
 * The ApprovalGate's guard: before any outbound approval is even recorded, is the shipment it concerns blocked by an open sanctions hit?
 * Subjects the gate is asked about are mapped to their shipment here; an unknown subject type is not blocked (nothing to look up), and the structural test lists every
 * place a gate is built so a new outbound path cannot forget the guard.
 */
const SHIPMENT_OF: Record<string, string> = {
  outbound_message: `SELECT shipment_id FROM outbound_message WHERE id = $1`,
  job_message: `SELECT j.shipment_id FROM job_message m JOIN job j ON j.id = m.job_id WHERE m.id = $1`,
  booking: `SELECT shipment_id FROM booking WHERE id = $1`,
  prenotification: `SELECT shipment_id FROM prenotification WHERE id = $1`,
  customs_declaration: `SELECT shipment_id FROM job WHERE id = $1`,
  shipment: `SELECT $1::uuid AS shipment_id`,
  purchase_invoice: `SELECT j.shipment_id FROM purchase_invoice i JOIN job j ON j.id = i.job_id WHERE i.id = $1`,
  hub_outbound: `SELECT j.shipment_id FROM hub_outbound o JOIN job j ON j.id = o.job_id WHERE o.id = $1`,
  config_change: `SELECT NULL::uuid AS shipment_id WHERE $1::text IS NOT NULL`,
};

export function sanctionsGuard(tx: Tx): (a: { kind: string; subjectType: string; subjectId: string }) => Promise<string | null> {
  return async ({ subjectType, subjectId }) => {
    const sql = SHIPMENT_OF[subjectType];
    if (!sql) return null;
    const sid = (await tx.query(sql, [subjectId])).rows[0]?.shipment_id as string | null | undefined;
    return sid ? shipmentBlock(tx, sid) : null;
  };
}
export const GUARDED_SUBJECTS = Object.keys(SHIPMENT_OF);
