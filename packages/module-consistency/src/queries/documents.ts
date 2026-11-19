import { withTenant, type Db } from '@marsa/db';
import type { OtherDetail } from '../extract/postprocess.ts';
import { CATALOGUE, GROUPS_V2, DOC_FAMILIES, DOC_FIELDS, catalogueKey, fieldLabel, isCriticalPath, labelOfPath, missingExpected, presenceOf, reviewOrder, v2Label, wasAsked, type DocType } from '@marsa/kernel';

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
      `SELECT d.*, v.id AS version_id, v.filename, v.mime_type, v.page_count, v.stage_timings, v.other_details, s.reference AS shipment_reference FROM document d
       JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1 AND s.deleted_at IS NULL`, [documentId])).rows[0];
    if (!doc) return null;
    // Everything else printed on the document (display-only, never a field): [] when read before other details existed.
    const { other_details: details, ...document } = doc;
    const fields = (await tx.query(
      `SELECT f.id, f.path, f.value_raw, f.value_type, f.confidence, f.confidence_reasons, f.source, f.page, f.bbox, f.is_critical, f.snippet,
              COALESCE(json_agg(json_build_object('verifier', vr.verifier_id, 'status', vr.status, 'detail', vr.detail))
                       FILTER (WHERE vr.id IS NOT NULL), '[]') AS verifications
       FROM extracted_field f LEFT JOIN verification_result vr ON vr.extracted_field_id = f.id
       WHERE f.document_version_id = $1 AND f.superseded_at IS NULL GROUP BY f.id`, [doc.version_id])).rows;
    // Undecided draft/final: the family's shared catalogue (D-25)
    const catalogueType = (doc.doc_type ?? (doc.doc_family ? DOC_FAMILIES[doc.doc_family as keyof typeof DOC_FAMILIES]?.schemaType : null)) as DocType | null;
    const order = catalogueType ? reviewOrder(catalogueType) : [];
    const idx = (p: string) => {
      const i = order.findIndex((o) => p === o || p.startsWith(`${o}[`));
      return i === -1 ? 999 : i;
    };
    fields.sort((a, b) => idx(a.path) - idx(b.path) || a.path.localeCompare(b.path, undefined, { numeric: true }));
    const tasks = (await tx.query(`SELECT id, kind, reason, created_at FROM review_task WHERE document_id = $1 AND state = 'open'`, [documentId])).rows;
    // Which extraction read this version: v2 asked every catalogue field, v1 only its own list. "Not on document" is only claimed for fields that were asked.
    const schema = (await tx.query(`SELECT e.schema_version FROM extracted_field f JOIN extraction e ON e.id = f.extraction_id WHERE f.document_version_id = $1 AND f.superseded_at IS NULL LIMIT 1`, [doc.version_id])).rows[0]?.schema_version as string | undefined;
    const version: 'v1' | 'v2' = schema?.startsWith('v2') ? 'v2' : 'v1';
    const shown = fields.filter((f) => presenceOf(catalogueType, f.path) !== 'not_on_document');
    const key = catalogueKey(catalogueType);
    const missing = key && CATALOGUE[key].reviewed && fields.length
      ? missingExpected(catalogueType, fields.map((f) => f.path)).filter((p) => wasAsked(catalogueType, p, version))
      : [];
    return {
      document, details: (details ?? []) as OtherDetail[], fields: shown.map((f) => ({ ...f, label: labelOfPath(f.path), presence: presenceOf(catalogueType, f.path) })),
      tasks, expected: order.filter((p) => !key || presenceOf(catalogueType, p) !== 'not_on_document'),
      labels: Object.fromEntries(order.map((p) => [p, labelOfPath(p)])),
      catalogue: { version, missing, labels: Object.fromEntries(missing.map((p) => [p, v2Label(p) ?? labelOfPath(p)])), read: fields.length > 0, groups: Object.fromEntries(Object.entries(GROUPS_V2).map(([k, g]) => [k, { label: g.label, key: g.key, fields: Object.fromEntries(Object.entries(g.fields).map(([n, f]) => [n, f.label])) }])) },
    };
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

// ───────────────────────── guided review ─────────────────────────

export interface ReviewValue { path: string; label: string; page: number | null; value_raw: string | null; confidence: number }
export interface ReviewItem {
  document_id: string; shipment_id: string; shipment_reference: string;
  doc_type: string | null; doc_family: string | null; document_no: string | null; filename: string; since: Date;
  tasks: Array<{ id: string; kind: string; reason: Record<string, unknown> }>;
  /** Values on the document that need a decision (below the certainty threshold). */
  values: ReviewValue[];
  /** Nothing was read from the document: the critical values to type in. */
  to_enter: Array<{ path: string; label: string }>;
  /** The closest document type, when one was recorded (type not identified). */
  closest: string | null;
}

const REVIEW_THRESHOLD = 0.95;
const LIST_PATHS = new Set(['cargo.hs_codes', 'cargo.containers', 'commercial.lines', 'charges.lines']);
const NUMBER_PATHS: Partial<Record<string, string[]>> = {
  final_bill_of_lading: ['refs.bl_no', 'refs.document_no'], draft_bill_of_lading: ['refs.bl_no', 'refs.document_no'],
  commercial_invoice: ['refs.invoice_no', 'refs.document_no'], booking_confirmation: ['refs.booking_no', 'refs.document_no'],
};

/**
 * The documents with something open for a person, one item each, in the order they have waited.
 * `scope`: one shipment, one document, or everything the caller may see. A document that has been
 * saved and has nothing left open is not an item: it never comes back.
 */
export async function reviewItems(db: Db, tenantId: string, scope: { shipmentId?: string; documentId?: string } = {}): Promise<ReviewItem[]> {
  return withTenant(db, tenantId, async (tx) => {
    const docs = (await tx.query(
      `SELECT d.id AS document_id, d.shipment_id, s.reference AS shipment_reference, d.doc_type, d.doc_family, v.id AS version_id, v.filename,
              min(t.created_at) AS since,
              json_agg(json_build_object('id', t.id, 'kind', t.kind, 'reason', t.reason) ORDER BY t.created_at) AS tasks
       FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id
       JOIN LATERAL (SELECT id, filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE t.state = 'open' AND s.archived_at IS NULL
         AND ($1::uuid IS NULL OR d.shipment_id = $1) AND ($2::uuid IS NULL OR d.id = $2)
       GROUP BY d.id, s.reference, v.id, v.filename ORDER BY min(t.created_at), d.id`, [scope.shipmentId ?? null, scope.documentId ?? null])).rows;
    if (!docs.length) return [];
    const fields = (await tx.query(
      `SELECT document_version_id, path, value_raw, confidence, page FROM extracted_field
       WHERE document_version_id = ANY($1) AND superseded_at IS NULL`, [docs.map((d) => d.version_id)])).rows;
    return docs.map((d): ReviewItem => {
      const mine = fields.filter((f) => f.document_version_id === d.version_id);
      const numberPath = (NUMBER_PATHS[d.doc_type as string] ?? ['refs.document_no']).find((p) => mine.some((f) => f.path === p && f.value_raw));
      // A value that could not be checked against a reference is raised as its own task: it is on the list even when certain.
      const forced = new Set<string>(d.tasks.flatMap((t: { kind: string; reason: { kind?: string; message?: string } }) =>
        t.kind === 'manual_verification' && t.reason?.kind === 'cannot_verify' ? [String(t.reason.message ?? '').split(': ')[0]!] : []));
      const values = mine
        .filter((f) => f.value_raw !== null && (f.confidence < REVIEW_THRESHOLD || forced.has(f.path)) && presenceOf(d.doc_type, f.path) !== 'not_on_document')
        .map((f): ReviewValue => ({ path: f.path, label: labelOfPath(f.path), page: f.page, value_raw: f.value_raw, confidence: f.confidence }));
      const order = d.doc_type ? reviewOrder(d.doc_type) : [];
      const idx = (p: string) => { const i = order.findIndex((o) => p === o || p.startsWith(`${o}[`)); return i === -1 ? 999 : i; };
      values.sort((a, b) => idx(a.path) - idx(b.path) || a.path.localeCompare(b.path, undefined, { numeric: true }));
      const needsValues = d.tasks.some((t: { kind: string }) => t.kind === 'extraction_review');
      const to_enter = needsValues && !mine.length && d.doc_type
        ? (DOC_FIELDS[d.doc_type as DocType] ?? []).filter((p) => isCriticalPath(p) && !LIST_PATHS.has(p)).map((p) => ({ path: p, label: fieldLabel(p) }))
        : [];
      const triage = d.tasks.find((t: { kind: string }) => t.kind === 'classification_triage');
      return {
        document_id: d.document_id, shipment_id: d.shipment_id, shipment_reference: d.shipment_reference,
        doc_type: d.doc_type, doc_family: d.doc_family, document_no: numberPath ? mine.find((f) => f.path === numberPath)!.value_raw : null,
        filename: d.filename, since: d.since, tasks: d.tasks, values, to_enter,
        closest: triage ? ((triage.reason?.detected as string | undefined) ?? d.doc_type ?? null) : null,
      };
    });
  });
}
