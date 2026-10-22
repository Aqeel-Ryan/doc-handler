import { withTenant, type Db } from '@marsa/db';
import { DOC_FAMILIES, DOC_FIELDS, fieldLabel, type DocType } from '@marsa/kernel';

/** Review queue, review screen, field provenance and stored files. Run under the tenant's RLS scope. */

export async function reviewQueue(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT t.id, t.kind, t.reason, t.created_at, d.id AS document_id, d.doc_type, d.status, s.id AS shipment_id, s.reference AS shipment_reference,
            v.filename
     FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id
     JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE t.state = 'open' AND s.archived_at IS NULL ORDER BY t.created_at`)).rows);
}

export async function documentForReview(db: Db, tenantId: string, documentId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const doc = (await tx.query(
      `SELECT d.*, v.id AS version_id, v.filename, v.page_count, v.stage_timings, s.reference AS shipment_reference FROM document d
       JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1`, [documentId])).rows[0];
    if (!doc) return null;
    const fields = (await tx.query(
      `SELECT f.id, f.path, f.value_raw, f.value_type, f.confidence, f.confidence_reasons, f.source, f.page, f.bbox, f.is_critical,
              COALESCE(json_agg(json_build_object('verifier', vr.verifier_id, 'status', vr.status, 'detail', vr.detail))
                       FILTER (WHERE vr.id IS NOT NULL), '[]') AS verifications
       FROM extracted_field f LEFT JOIN verification_result vr ON vr.extracted_field_id = f.id
       WHERE f.document_version_id = $1 AND f.superseded_at IS NULL GROUP BY f.id`, [doc.version_id])).rows;
    // Undecided draft/final: the family's shared catalogue (D-25)
    const catalogueType = (doc.doc_type ?? (doc.doc_family ? DOC_FAMILIES[doc.doc_family as keyof typeof DOC_FAMILIES]?.schemaType : null)) as DocType | null;
    const order = catalogueType ? DOC_FIELDS[catalogueType] : [];
    const idx = (p: string) => {
      const i = order.findIndex((o) => p === o || p.startsWith(`${o}[`));
      return i === -1 ? 999 : i;
    };
    fields.sort((a, b) => idx(a.path) - idx(b.path) || a.path.localeCompare(b.path, undefined, { numeric: true }));
    const tasks = (await tx.query(`SELECT id, kind, reason, created_at FROM review_task WHERE document_id = $1 AND state = 'open'`, [documentId])).rows;
    return { document: doc, fields: fields.map((f) => ({ ...f, label: fieldLabel(f.path) })), tasks, expected: order };
  });
}

export async function fieldProvenance(db: Db, tenantId: string, fieldId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const f = (await tx.query(
      `SELECT f.*, v.filename, v.version_no, v.content_sha256, d.id AS document_id, d.doc_type,
              e.provider, e.model, e.prompt_version, e.created_at AS extracted_at
       FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
       LEFT JOIN extraction e ON e.id = f.extraction_id WHERE f.id = $1`, [fieldId])).rows[0];
    if (!f) return null;
    const verifications = (await tx.query(`SELECT verifier_id, status, detail, source, checked_at, evidence FROM verification_result WHERE extracted_field_id = $1`, [fieldId])).rows;
    const history = (await tx.query(
      `SELECT id, value_raw, confidence, source, created_at, superseded_at FROM extracted_field
       WHERE document_version_id = $1 AND path = $2 ORDER BY created_at`, [f.document_version_id, f.path])).rows;
    return { field: { ...f, label: fieldLabel(f.path) }, verifications, history };
  });
}

export async function documentFile(db: Db, tenantId: string, documentId: string) {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT v.object_key, v.object_version_id, v.mime_type, v.filename FROM document_version v
     WHERE v.document_id = $1 ORDER BY version_no DESC LIMIT 1`, [documentId])).rows[0] ?? null);
}
