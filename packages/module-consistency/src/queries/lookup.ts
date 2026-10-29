import { withTenant, type Db } from '@marsa/db';

/**
 * Single-row lookups under the caller's RLS scope. null means "not visible to this caller" as much as
 * "does not exist": the API answers both with 404, never 403.
 */

export async function shipmentById(db: Db, tenantId: string, id: string) {
  return withTenant(db, tenantId, async (tx) => ((await tx.query(
    `SELECT id, reference, direction, is_retrospective, archived_at FROM shipment WHERE id = $1 AND deleted_at IS NULL`, [id])).rows[0] ?? null) as
    { id: string; reference: string; direction: string | null; is_retrospective: boolean; archived_at: Date | null } | null);
}

export async function documentById(db: Db, tenantId: string, id: string) {
  return withTenant(db, tenantId, async (tx) => ((await tx.query(`SELECT d.id, d.shipment_id FROM document d JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0] ?? null) as
    { id: string; shipment_id: string } | null);
}

export async function findingById(db: Db, tenantId: string, id: string) {
  return withTenant(db, tenantId, async (tx) => ((await tx.query(
    `SELECT f.id, f.shipment_id, f.owner_party_role, f.state, f.mode, s.direction, s.is_retrospective
     FROM finding f JOIN shipment s ON s.id = f.shipment_id WHERE f.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0] ?? null) as
    { id: string; shipment_id: string; owner_party_role: string; state: string; mode: string; direction: string | null; is_retrospective: boolean } | null);
}

export async function taskById(db: Db, tenantId: string, id: string) {
  return withTenant(db, tenantId, async (tx) => ((await tx.query(`SELECT t.id, t.document_id FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id WHERE t.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0] ?? null) as
    { id: string; document_id: string } | null);
}

/** The earliest other upload of the same file that the caller can see, if any ("This file was already uploaded"). */
export async function earlierCopy(db: Db, tenantId: string, documentVersionId: string, documentId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(
      `SELECT s.id, s.reference FROM document_version v JOIN document d ON d.id = v.document_id JOIN shipment s ON s.id = d.shipment_id
       WHERE v.content_sha256 = (SELECT content_sha256 FROM document_version WHERE id = $1) AND d.id <> $2
       ORDER BY v.created_at LIMIT 1`, [documentVersionId, documentId])).rows[0];
    return s ? { shipmentId: s.id as string, reference: s.reference as string } : null;
  });
}
