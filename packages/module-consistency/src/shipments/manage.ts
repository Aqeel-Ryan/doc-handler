import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '../deps.ts';

/** Shipment edit / archive / delete. Every change is audited; nothing here touches documents. */

export class ShipmentError extends Error {
  constructor(readonly code: 'not_found' | 'conflict' | 'not_empty', message: string) {
    super(message);
  }
}

export interface ShipmentPatch {
  reference?: string;
  direction?: 'import' | 'export' | 'transit' | null;
  mode?: 'LCL' | 'FCL' | null;
  origin_country?: string | null;
  destination_country?: string | null;
  booking_no?: string | null;
  bl_no?: string | null;
  is_free_zone?: boolean;
  is_retrospective?: boolean;
}

const EDITABLE = ['reference', 'direction', 'mode', 'origin_country', 'destination_country', 'booking_no', 'bl_no', 'is_free_zone', 'is_retrospective'] as const;
// Changing these changes which documents are required, so the shipment is re-checked.
const RECHECK = new Set(['direction', 'mode', 'origin_country', 'destination_country', 'is_free_zone', 'is_retrospective']);

/**
 * A new shipment, unique by reference across the whole company (run it outside the viewer scope).
 * Null when the reference is taken. The person who creates it is put on it.
 */
export async function createShipment(deps: Deps, tenantId: string, input: {
  reference: string; is_retrospective?: boolean; direction?: string | null; mode?: string | null; origin_country?: string | null;
  destination_country?: string | null; booking_no?: string | null; bl_no?: string | null; is_free_zone?: boolean;
}, actor: string, creatorUserId: string | null) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const r = await tx.query(
      `INSERT INTO shipment (tenant_id, reference, is_retrospective, direction, mode, origin_country, destination_country, booking_no, bl_no, is_free_zone)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (tenant_id, reference) DO NOTHING RETURNING *`,
      [input.reference, input.is_retrospective ?? false, input.direction ?? null, input.mode ?? null, input.origin_country ?? null, input.destination_country ?? null,
        input.booking_no || null, input.bl_no || null, input.is_free_zone ?? false]);
    if (!r.rows[0]) return null;
    await audit(tx, { actor, action: 'shipment.created', entity: 'shipment', entityId: r.rows[0].id, data: input });
    if (creatorUserId) {
      await tx.query(
        `INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) VALUES (app_current_tenant(), $1, $2, 'creator', $3)`,
        [r.rows[0].id, creatorUserId, actor]);
      await audit(tx, { actor, action: 'shipment.participant_added', entity: 'shipment', entityId: r.rows[0].id, data: { user_id: creatorUserId, source: 'creator' } });
    }
    return r.rows[0];
  });
}

export async function updateShipment(deps: Deps, tenantId: string, id: string, patch: ShipmentPatch, actor: string) {
  const r = await withTenant(deps.db, tenantId, async (tx) => {
    const before = (await tx.query(`SELECT * FROM shipment WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!before) throw new ShipmentError('not_found', 'shipment not found');
    const keys = EDITABLE.filter((k) => k in patch && patch[k] !== before[k]);
    if (!keys.length) return { shipment: before, recheck: false };
    if (keys.includes('reference')) {
      const clash = (await tx.query(`SELECT 1 FROM shipment WHERE reference = $1 AND id <> $2`, [patch.reference, id])).rows[0];
      if (clash) throw new ShipmentError('conflict', `shipment ${patch.reference} already exists`);
    }
    const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
    const after = (await tx.query(`UPDATE shipment SET ${sets} WHERE id = $1 RETURNING *`, [id, ...keys.map((k) => patch[k])])).rows[0];
    const changes = Object.fromEntries(keys.map((k) => [k, { from: before[k], to: after[k] }]));
    await audit(tx, { actor, action: 'shipment.updated', entity: 'shipment', entityId: id, data: changes });
    return { shipment: after, recheck: keys.some((k) => RECHECK.has(k)) };
  });
  if (r.recheck) await deps.queue.enqueue({ type: 'reconcile', tenantId, shipmentId: id });
  return r.shipment;
}

export async function setShipmentArchived(deps: Deps, tenantId: string, id: string, archived: boolean, actor: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const s = (await tx.query(
      `UPDATE shipment SET archived_at = CASE WHEN $2 THEN now() END, archived_by = CASE WHEN $2 THEN $3 END
       WHERE id = $1 AND deleted_at IS NULL RETURNING id, reference, archived_at`, [id, archived, actor])).rows[0];
    if (!s) throw new ShipmentError('not_found', 'shipment not found');
    const files = (await tx.query(
      `SELECT count(DISTINCT d.id)::int AS documents, COALESCE(array_agg(v.content_sha256) FILTER (WHERE v.id IS NOT NULL), '{}') AS hashes
       FROM document d LEFT JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1`, [id])).rows[0];
    await audit(tx, {
      actor, action: archived ? 'shipment.archived' : 'shipment.unarchived', entity: 'shipment', entityId: id,
      data: { reference: s.reference, documents: files.documents, file_hashes: files.hashes },
    });
    return s;
  });
}

/** Hard delete, only for a shipment with no documents and no findings (a mistake or a test). */
export async function deleteShipment(deps: Deps, tenantId: string, id: string, actor: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const s = (await tx.query(
      `SELECT reference, (SELECT count(*)::int FROM document WHERE shipment_id = $1) AS docs,
              (SELECT count(*)::int FROM finding WHERE shipment_id = $1) AS findings
       FROM shipment WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!s) throw new ShipmentError('not_found', 'shipment not found');
    if (s.docs || s.findings) {
      throw new ShipmentError('not_empty', `${s.reference} has ${s.docs} document(s) and ${s.findings} finding(s); archive it instead`);
    }
    await tx.query(`DELETE FROM shipment WHERE id = $1`, [id]); // deadlines cascade
    await audit(tx, { actor, action: 'shipment.deleted', entity: 'shipment', entityId: id, data: { reference: s.reference } });
    return { id, deleted: true };
  });
}

/** "Add expected document": a manual entry on the shipment's Documents checklist. Requirements themselves still come only from the rules. */
export async function addExpectedDocument(deps: Deps, tenantId: string, shipmentId: string, docType: string, actor: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO shipment_expected_document (tenant_id, shipment_id, doc_type, added_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (shipment_id, doc_type) DO NOTHING`, [shipmentId, docType, actor]);
    await audit(tx, { actor, action: 'shipment.expected_document_added', entity: 'shipment', entityId: shipmentId, data: { doc_type: docType } });
    return { ok: true };
  });
}

export async function removeExpectedDocument(deps: Deps, tenantId: string, shipmentId: string, docType: string, actor: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(`DELETE FROM shipment_expected_document WHERE shipment_id = $1 AND doc_type = $2`, [shipmentId, docType]);
    await audit(tx, { actor, action: 'shipment.expected_document_removed', entity: 'shipment', entityId: shipmentId, data: { doc_type: docType } });
    return { ok: true };
  });
}
