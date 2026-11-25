import { withTenant, type Db } from '@marsa/db';
import { legsOf, type FieldRow, type Leg } from './model.ts';

/**
 * The journey as the shipment's documents describe it: the booking's legs when there is one, else the bill of lading's, else the arrival
 * notice's. With the current extraction (single vessel/port values) that is one leg. Read-only: the tracking module saves legs once a person
 * enters dates.
 */
export async function shipmentDocumentLegs(db: Db, tenantId: string, shipmentId: string): Promise<{ from: string | null; legs: Leg[] }> {
  return withTenant(db, tenantId, async (tx) => {
    for (const type of ['booking_confirmation', 'final_bill_of_lading', 'draft_bill_of_lading', 'arrival_notice', 'air_waybill']) {
      const d = (await tx.query(
        `SELECT d.id, v.id AS version_id FROM document d JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
         WHERE d.shipment_id = $1 AND d.doc_type = $2 AND d.status IN ('applied', 'review') ORDER BY d.created_at DESC LIMIT 1`, [shipmentId, type])).rows[0];
      if (!d) continue;
      const rows = (await tx.query<{ path: string; value_raw: string | null; value_norm: FieldRow['norm'] }>(
        `SELECT path, value_raw, value_norm FROM extracted_field WHERE document_version_id = $1 AND superseded_at IS NULL AND (path LIKE 'routing.%')`, [d.version_id])).rows;
      const legs = legsOf(rows.map((r) => ({ path: r.path, raw: r.value_raw, norm: r.value_norm })));
      if (legs.length) return { from: type, legs };
    }
    return { from: null, legs: [] };
  });
}
