import { withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { ShipmentError } from './manage.ts';

/**
 * Purge of archived shipments past the tenant's retention period.
 *
 * Deletes the stored files (every version) and every row derived from the documents: versions,
 * extractions (raw model output), extracted fields, verifications, review tasks, findings (their
 * evidence quotes values), deadlines, suppressed candidates and the shipment itself. What stays is
 * one purge_record row and one audit entry: reference, dates, counts and who purged it.
 *
 * Retention: PURGE_RETENTION_DAYS (default 365), counted from when the shipment was archived.
 *
 * Not touched (owner decision, Oct 2026): the append-only audit trail. Earlier audit entries for
 * the shipment keep whatever they recorded (filenames, comments, approved draft text).
 *
 * Order: database rows first in one transaction, then storage. If a file delete fails the keys are
 * kept on the purge record and retried by the next purge, so nothing is left unreferenced silently.
 */

export function retentionDays(): number {
  const n = Number(process.env.PURGE_RETENTION_DAYS ?? 365);
  if (!Number.isInteger(n) || n < 1) throw new Error(`PURGE_RETENTION_DAYS must be a whole number of days >= 1, got ${process.env.PURGE_RETENTION_DAYS}`);
  return n;
}

export interface PurgeCandidate {
  id: string;
  reference: string;
  created_at: Date;
  archived_at: Date;
  archived_by: string | null;
  documents: number;
  findings: number;
}

export async function purgeCandidates(deps: Deps, tenantId: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const retention_days = retentionDays();
    const rows = (await tx.query<PurgeCandidate>(
      `SELECT s.id, s.reference, s.created_at, s.archived_at, s.archived_by,
              (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id) AS documents,
              (SELECT count(*)::int FROM finding f WHERE f.shipment_id = s.id) AS findings
       FROM shipment s
       WHERE s.archived_at IS NOT NULL AND s.archived_at < now() - make_interval(days => $1)
       ORDER BY s.archived_at`, [retention_days])).rows;
    const archivedNotDue = (await tx.query(
      `SELECT count(*)::int AS n, min(archived_at) AS oldest FROM shipment
       WHERE archived_at IS NOT NULL AND archived_at >= now() - make_interval(days => $1)`, [retention_days])).rows[0];
    const history = (await tx.query(
      `SELECT reference, shipment_created_at, archived_at, archived_by, purged_at, purged_by, retention_days, documents,
              files_deleted, files_failed, cardinality(pending_object_keys) AS pending
       FROM purge_record ORDER BY purged_at DESC LIMIT 50`)).rows;
    return { retentionDays: retention_days, candidates: rows, archivedNotDue: { count: archivedNotDue.n, oldest: archivedNotDue.oldest }, history };
  });
}

export async function purgeShipment(deps: Deps, tenantId: string, shipmentId: string, actor: string) {
  const { record, keys } = await withTenant(deps.db, tenantId, async (tx) => purgeRows(tx, shipmentId, actor));
  const { deleted, failed } = await deleteObjects(deps, keys);
  await withTenant(deps.db, tenantId, (tx) => tx.query(
    `UPDATE purge_record SET files_deleted = $2, files_failed = $3, pending_object_keys = $4 WHERE id = $1`,
    [record.id, deleted, failed.length, failed]));
  await retryPending(deps, tenantId);
  return { reference: record.reference, documents: record.documents, filesDeleted: deleted, filesFailed: failed.length };
}

/** Purges every candidate; one failure does not stop the rest. */
export async function purgeAllDue(deps: Deps, tenantId: string, actor: string) {
  const { candidates } = await purgeCandidates(deps, tenantId);
  const results = [];
  for (const c of candidates) {
    try {
      results.push({ ok: true, ...(await purgeShipment(deps, tenantId, c.id, actor)) });
    } catch (e) {
      results.push({ ok: false, reference: c.reference, error: (e as Error).message });
    }
  }
  return results;
}

async function purgeRows(tx: Tx, shipmentId: string, actor: string) {
  const ship = (await tx.query(`SELECT * FROM shipment WHERE id = $1 FOR UPDATE`, [shipmentId])).rows[0];
  if (!ship) throw new ShipmentError('not_found', 'shipment not found');
  const retention_days = retentionDays();
  const due = ship.archived_at && new Date(ship.archived_at).getTime() < Date.now() - retention_days * 86_400_000;
  if (!due) throw new ShipmentError('conflict', `${ship.reference} is not archived for more than ${retention_days} days`);

  const docIds: string[] = (await tx.query(`SELECT id FROM document WHERE shipment_id = $1`, [shipmentId])).rows.map((r) => r.id);
  const versions = (await tx.query(
    `SELECT v.id, v.object_key, v.content_sha256, v.envelope_id, e.raw_object_key
     FROM document_version v JOIN ingest_envelope e ON e.id = v.envelope_id WHERE v.document_id = ANY($1)`, [docIds])).rows;
  const versionIds = versions.map((v) => v.id);
  const findingIds: string[] = (await tx.query(`SELECT id FROM finding WHERE shipment_id = $1`, [shipmentId])).rows.map((r) => r.id);

  await tx.query(`DELETE FROM verification_result WHERE extracted_field_id IN (SELECT id FROM extracted_field WHERE document_version_id = ANY($1))`, [versionIds]);
  await tx.query(`DELETE FROM extracted_field WHERE document_version_id = ANY($1)`, [versionIds]);
  await tx.query(`DELETE FROM extraction WHERE content_sha256 = ANY($1)`, [versions.map((v) => v.content_sha256)]);
  await tx.query(`DELETE FROM review_task WHERE document_id = ANY($1)`, [docIds]);
  await tx.query(`DELETE FROM calibration_event WHERE finding_id = ANY($1)`, [findingIds]);
  await tx.query(`DELETE FROM scheduled_action WHERE payload->>'finding_id' = ANY($1) OR payload->>'shipment_id' = $2`, [findingIds, shipmentId]);
  await tx.query(`DELETE FROM finding WHERE shipment_id = $1`, [shipmentId]);
  await tx.query(`DELETE FROM suppressed_candidate WHERE shipment_id = $1`, [shipmentId]);
  await tx.query(`DELETE FROM deadline WHERE shipment_id = $1`, [shipmentId]);
  await tx.query(`DELETE FROM document_version WHERE id = ANY($1)`, [versionIds]);
  await tx.query(`DELETE FROM document WHERE id = ANY($1)`, [docIds]);
  const envelopeIds = [...new Set(versions.map((v) => v.envelope_id))];
  await tx.query(`DELETE FROM ingest_envelope e WHERE e.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM document_version v WHERE v.envelope_id = e.id)`, [envelopeIds]);
  await tx.query(`DELETE FROM shipment WHERE id = $1`, [shipmentId]);

  const keys = [...new Set(versions.flatMap((v) => [v.object_key, v.raw_object_key]))];
  const record = (await tx.query(
    `INSERT INTO purge_record (tenant_id, shipment_id, reference, shipment_created_at, archived_at, archived_by, purged_by,
                               retention_days, documents, files_deleted, pending_object_keys)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, 0, $9) RETURNING id, reference, documents`,
    [shipmentId, ship.reference, ship.created_at, ship.archived_at, ship.archived_by, actor, retention_days, docIds.length, keys])).rows[0];
  await audit(tx, {
    actor, action: 'shipment.purged', entity: 'shipment', entityId: shipmentId,
    data: { reference: ship.reference, documents: docIds.length, archived_at: ship.archived_at, retention_days },
  });
  return { record, keys };
}

async function deleteObjects(deps: Deps, keys: string[]) {
  let deleted = 0;
  const failed: string[] = [];
  for (const key of keys) {
    try {
      deleted += (await deps.store.purge(key)) > 0 ? 1 : 0;
    } catch {
      failed.push(key);
    }
  }
  return { deleted, failed };
}

/** Retries storage deletes left over from earlier purges. */
async function retryPending(deps: Deps, tenantId: string) {
  const pending = await withTenant(deps.db, tenantId, async (tx) =>
    (await tx.query(`SELECT id, pending_object_keys FROM purge_record WHERE cardinality(pending_object_keys) > 0`)).rows);
  for (const p of pending) {
    const { deleted, failed } = await deleteObjects(deps, p.pending_object_keys);
    await withTenant(deps.db, tenantId, (tx) => tx.query(
      `UPDATE purge_record SET files_deleted = files_deleted + $2, files_failed = $3, pending_object_keys = $4 WHERE id = $1`,
      [p.id, deleted, failed.length, failed]));
  }
}
