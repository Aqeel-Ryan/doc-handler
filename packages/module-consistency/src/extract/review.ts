import { withTenant, type Tx } from '@marsa/db';
import { recordExample } from './evidence.ts';
import { audit, decideSuggestion, DocType, familyOf, fieldTypeOf, GROUPS_V2, inferDateOrder, isCriticalPath, normaliseValue, typeOfPath, type FieldType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { markWrongOnDocument } from '../review/job.ts';
import { applyToShipment } from './apply.ts';
import { currentFields, runVerifiers, shipmentContext } from './run.ts';
import { gate } from './postprocess.ts';

export class ReviewError extends Error {}

export interface FieldDecision {
  path: string;
  /** Omit to confirm the extracted value as-is; provide to correct it. null removes the field. */
  value?: string | null;
  /** "Wrong on document": the value is confirmed as read, the document itself is wrong. It becomes a problem its issuer must fix. */
  wrong?: boolean;
  /** With `path` naming one item of a group (e.g. "cargo.containers[1]"): removes every value of that item at once. */
  removeItem?: boolean;
}

const ITEM_RE = /^([a-z_.]+)\[(\d+)\]$/;
const ITEM_FIELD_RE = /^([a-z_.]+)\[(\d+)\]\.[a-z_]+$/;

/**
 * A reviewer confirms or corrects fields. Each decision writes a new human-sourced row at
 * confidence 1.0 and supersedes the old one (history kept). Then verify, apply, gate and
 * reconcile again — a human-confirmed field is what lets a suppressed rule speak.
 */
export async function submitFieldReview(deps: Deps, tenantId: string, documentId: string, decisions: FieldDecision[], actor: string) {
  const shipmentId = await withTenant(deps.db, tenantId, async (tx) => {
    const doc = (await tx.query(
      `SELECT d.id, d.doc_type, d.shipment_id, v.id AS version_id FROM document d
       JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE d.id = $1 FOR UPDATE OF d`, [documentId])).rows[0];
    if (!doc) throw new ReviewError('document not found');
    if (!doc.doc_type) throw new ReviewError('document type must be set before fields can be reviewed');

    const existing = await currentFields(tx, doc.version_id);
    const dateRaws = existing.filter((f) => f.type === 'date' || f.type === 'datetime').map((f) => f.raw ?? '');

    // A group item that has no value yet (a container the reading missed) starts with its key, e.g. the container number.
    for (const d of decisions) {
      const m = ITEM_FIELD_RE.exec(d.path);
      const g = m && GROUPS_V2[m[1]!];
      if (!g || d.removeItem) continue;
      const item = `${m![1]}[${m![2]}]`;
      if (existing.some((f) => f.path.startsWith(`${item}.`))) continue;
      const keyPath = `${item}.${g.key}`;
      if (!decisions.some((x) => x.path === keyPath && typeof x.value === 'string' && x.value.trim())) {
        throw new ReviewError(`${item}: enter the ${g.fields[g.key]?.label ?? g.key} first`);
      }
    }

    for (const d of decisions) {
      if (d.removeItem) {
        const m = ITEM_RE.exec(d.path);
        if (!m || !GROUPS_V2[m[1]!]) throw new ReviewError(`${d.path}: only an item of a group (e.g. cargo.containers[1]) can be removed`);
        const rows = existing.filter((f) => f.path.startsWith(`${d.path}.`));
        if (!rows.length) throw new ReviewError(`${d.path}: nothing to remove`);
        await tx.query(`UPDATE extracted_field SET superseded_at = now() WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.id)]);
        await audit(tx, { actor, action: 'review.item_removed', entity: 'document', entityId: documentId, data: { item: d.path, removed: rows.map((r) => ({ path: r.path, raw: r.raw })) } });
        continue;
      }
      // A value of an item removed in the same save goes with it (it is not written back).
      if (decisions.some((x) => x.removeItem && d.path.startsWith(`${x.path}.`))) continue;
      const old = existing.find((f) => f.path === d.path);
      // the stored type first (v1 and v2 values both carry it), then the catalogues
      const type = (old?.type as FieldType | undefined) ?? fieldTypeOf(d.path) ?? typeOfPath(d.path);
      if (!type) throw new ReviewError(`unknown field ${d.path}`);
      const raw = d.value === undefined ? old?.raw ?? null : d.value;
      let norm = null;
      if (raw !== null) {
        const order = inferDateOrder([...dateRaws, raw], 'DMY').order;
        let parsed = normaliseValue(type, raw, { dateOrder: order });
        // A bare number confirmed by a person for a field kept in kg or CBM: the unit is often only in the column
        // heading ("Gross kg"), which the person has just looked at. Automatic reads stay strict (a bare "171.000"
        // is ambiguous); a confirmation takes the field's own unit. A different unit written in the value still wins.
        if (!parsed.ok && (type === 'weight_kg' || type === 'volume_cbm') && /^no (weight|volume) unit/.test(parsed.error)) {
          parsed = normaliseValue(type, `${raw} ${type === 'weight_kg' ? 'KG' : 'CBM'}`, { dateOrder: order });
        }
        if (parsed.ok) norm = parsed.value;
        else if (type === 'hs_code' || type === 'container_no') {
          // Confirming records what the document says. Whether an HS code or container number is well-formed is a
          // business check (verifiers, rule R9 / R7): it reports a problem on the shipment, it never blocks a confirmation.
          norm = { t: 'code', v: raw.replace(/\s+/g, '').toUpperCase() };
        } else throw new ReviewError(`${d.path}: ${parsed.error}`);
      }
      const prev = old ? (await tx.query(`SELECT page, bbox, block_ids, snippet FROM extracted_field WHERE id = $1`, [old.id])).rows[0] : null;
      if (old) await tx.query(`UPDATE extracted_field SET superseded_at = now() WHERE id = $1`, [old.id]);
      if (raw === null) {
        await audit(tx, { actor, action: 'field.removed', entity: 'extracted_field', entityId: old?.id ?? null, data: { path: d.path } });
        continue;
      }
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO extracted_field (tenant_id, document_version_id, extraction_id, path, value_raw, value_norm, value_type,
           confidence, confidence_reasons, page, bbox, block_ids, source, is_critical, snippet)
         VALUES (app_current_tenant(), $1, NULL, $2, $3, $4, $5, 1, $6, $7, $8, $9, 'human', $10, $11) RETURNING id`,
        [doc.version_id, d.path, raw, JSON.stringify(norm), type,
          JSON.stringify([d.value === undefined ? `confirmed by ${actor}` : `corrected by ${actor}`]),
          d.value === undefined ? prev?.page ?? null : null,
          d.value === undefined && prev?.bbox ? JSON.stringify(prev.bbox) : null,
          d.value === undefined ? prev?.block_ids ?? [] : [], isCriticalPath(d.path), prev?.snippet ?? null]);
      // What the person decided, with what was read and where, kept for this company's own future readings (never shared across companies).
      await recordExample(tx, { versionId: doc.version_id, docType: doc.doc_type, path: d.path, read: old?.raw ?? null, correct: raw, snippet: prev?.snippet ?? null, page: prev?.page ?? null, bbox: prev?.bbox ?? null, by: actor });
      if (old) await tx.query(`UPDATE extracted_field SET superseded_by = $2 WHERE id = $1`, [old.id, ins.rows[0]!.id]);
      // the AI decision trail: what the model read is confirmed as it stands or corrected by this person
      if (old) await decideSuggestion(tx, { kind: 'extraction_value', subjectType: 'extracted_field', subjectId: old.id, decision: d.value === undefined || raw === old.raw ? 'accepted' : 'edited', by: actor, output: { path: d.path, value: raw } });
      await audit(tx, {
        actor, action: d.value === undefined ? 'field.confirmed' : 'field.corrected', entity: 'extracted_field', entityId: ins.rows[0]!.id,
        data: { path: d.path, from: old?.raw ?? null, to: raw },
      });
    }

    await reapply(tx, deps, tenantId, { id: documentId, docType: doc.doc_type, shipmentId: doc.shipment_id, versionId: doc.version_id }, actor);
    // A value a person has now confirmed or corrected satisfies the "could not be checked" task raised for it.
    for (const d of decisions) {
      await tx.query(
        `UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $3
         WHERE document_id = $1 AND kind = 'manual_verification' AND state = 'open'
           AND reason->>'kind' = 'cannot_verify' AND reason->>'message' LIKE $2`, [documentId, `${d.path.replace(/[%_\\]/g, '\\$&')}:%`, actor]);
    }
    // "Wrong on document": a confirmed value whose document is wrong becomes a problem on that document
    for (const d of decisions) if (d.wrong && d.value === undefined) await markWrongOnDocument(tx, documentId, d.path, actor);
    return doc.shipment_id as string;
  });
  await deps.queue.enqueue({ type: 'reconcile', tenantId, shipmentId });
  const open = await withTenant(deps.db, tenantId, async (tx) => Number((await tx.query(
    `SELECT count(*) FROM review_task WHERE document_id = $1 AND state = 'open'`, [documentId])).rows[0].count));
  // closed: nothing is left open on this document, so it leaves every review list.
  return { shipmentId, closed: open === 0, openTasks: open };
}

/**
 * After a person acts on a document: re-verify, apply to the shipment, and re-gate on the current
 * rows. Applied only when no subtype choice is still open.
 */
async function reapply(tx: Tx, deps: Deps, tenantId: string, doc: { id: string; docType: DocType; shipmentId: string; versionId: string }, actor: string) {
  const ctx = await shipmentContext(tx, tenantId, doc.shipmentId, deps.now());
  await runVerifiers(tx, deps, doc.docType, doc.versionId, ctx);
  const current = await currentFields(tx, doc.versionId);
  await applyToShipment(tx, deps.ref, { shipmentId: doc.shipmentId, docType: doc.docType, documentId: doc.id, fields: current, layout: null });
  const g = gate(current.map((f) => ({ path: f.path, confidence: f.confidence, critical: f.critical, reasons: [] })));
  if (g.autoApply) {
    await tx.query(
      `UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $2
       WHERE document_id = $1 AND kind = 'extraction_review' AND state = 'open'`, [doc.id, actor]);
    await tx.query(
      `UPDATE document SET status = 'applied', status_detail = NULL WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM review_task WHERE document_id = $1 AND kind = 'subtype_choice' AND state = 'open')`, [doc.id]);
  }
}

/**
 * One-click draft vs final (DECISIONS.md D-25). The document was already extracted under its
 * family's shared field catalogue, so nothing is re-read: the type is set, the choice closed, and
 * the document applied to the shipment and reconciled like any other.
 */
export async function chooseDocumentSubtype(deps: Deps, tenantId: string, documentId: string, docType: string, actor: string) {
  const dt = DocType.parse(docType);
  const shipmentId = await withTenant(deps.db, tenantId, async (tx) => {
    const doc = (await tx.query(
      `SELECT d.id, d.doc_type, d.doc_family, d.shipment_id, v.id AS version_id FROM document d
       JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE d.id = $1 FOR UPDATE OF d`, [documentId])).rows[0];
    if (!doc) throw new ReviewError('document not found');
    if (!doc.doc_family || familyOf(dt) !== doc.doc_family) throw new ReviewError(`${dt} is not a choice for this document`);
    await tx.query(`UPDATE document SET doc_type = $2, doc_type_source = 'human_triage', doc_type_confidence = 1 WHERE id = $1`, [documentId, dt]);
    await tx.query(
      `UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $2
       WHERE document_id = $1 AND kind = 'subtype_choice' AND state = 'open'`, [documentId, actor]);
    await audit(tx, { actor, action: 'document.subtype_chosen', entity: 'document', entityId: documentId, data: { family: doc.doc_family, from: doc.doc_type, to: dt } });
    await reapply(tx, deps, tenantId, { id: documentId, docType: dt, shipmentId: doc.shipment_id, versionId: doc.version_id }, actor);
    return doc.shipment_id as string;
  });
  await deps.queue.enqueue({ type: 'reconcile', tenantId, shipmentId });
  return { shipmentId, docType: dt };
}

/** Human triage of the document type; re-runs extraction on the latest version. */
export async function setDocumentType(deps: Deps, tenantId: string, documentId: string, docType: string, actor: string) {
  const dt = DocType.parse(docType);
  const versionId = await withTenant(deps.db, tenantId, async (tx) => {
    const d = (await tx.query(`SELECT id, doc_type FROM document WHERE id = $1 FOR UPDATE`, [documentId])).rows[0];
    if (!d) throw new ReviewError('document not found');
    await tx.query(`UPDATE document SET doc_type = $2, doc_type_source = 'human_triage', doc_type_confidence = 1, status = 'received', status_detail = NULL WHERE id = $1`, [documentId, dt]);
    await tx.query(`UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $2 WHERE document_id = $1 AND kind = 'classification_triage' AND state = 'open'`, [documentId, actor]);
    await audit(tx, { actor, action: 'document.type_set', entity: 'document', entityId: documentId, data: { from: d.doc_type, to: dt } });
    await decideSuggestion(tx, { kind: 'document_classification', subjectType: 'document', subjectId: documentId, decision: d.doc_type === dt ? 'accepted' : 'overridden', by: actor, output: { doc_type: dt } });
    return (await tx.query(`SELECT id FROM document_version WHERE document_id = $1 ORDER BY version_no DESC LIMIT 1`, [documentId])).rows[0].id as string;
  });
  await deps.queue.enqueue({ type: 'extract', tenantId, documentVersionId: versionId });
}

/**
 * An open review task (alias t) that exists because extraction could not run or failed, not because
 * the result needs a person. Re-running can help these; low-confidence reviews would only repeat.
 */
export const RETRYABLE_EXTRACTION_TASK = `t.state = 'open' AND t.kind = 'extraction_review'
  AND (t.reason->>'reason' LIKE 'extraction\\_%' OR t.reason->>'reason' = 'ocr_unavailable')`;

/**
 * Re-runs extraction on the latest version of each document whose extraction could not run or failed
 * (one document, or every such document on a shipment). Values a person already keyed in are kept.
 * Returns the number of documents queued.
 */
export async function retryExtraction(deps: Deps, tenantId: string, target: { documentId: string } | { shipmentId: string }, actor: string): Promise<number> {
  const versionIds = await withTenant(deps.db, tenantId, async (tx) => {
    const byDoc = 'documentId' in target;
    const docs = (await tx.query<{ id: string; version_id: string }>(
      `SELECT d.id, (SELECT v.id FROM document_version v WHERE v.document_id = d.id ORDER BY v.version_no DESC LIMIT 1) AS version_id
       FROM document d
       WHERE ${byDoc ? 'd.id' : 'd.shipment_id'} = $1
         AND EXISTS (SELECT 1 FROM review_task t WHERE t.document_id = d.id AND ${RETRYABLE_EXTRACTION_TASK})
       FOR UPDATE OF d`, [byDoc ? target.documentId : target.shipmentId])).rows;
    if (byDoc && !docs.length) throw new ReviewError('extraction did not fail on this document; review it instead');
    for (const d of docs) {
      await tx.query(`UPDATE review_task t SET state = 'cancelled', completed_at = now(), completed_by = $2 WHERE t.document_id = $1 AND ${RETRYABLE_EXTRACTION_TASK}`, [d.id, actor]);
      await tx.query(`UPDATE document SET status = 'received', status_detail = NULL WHERE id = $1`, [d.id]);
      await audit(tx, { actor, action: 'document.extraction_retried', entity: 'document', entityId: d.id, data: { versionId: d.version_id } });
    }
    return docs.map((d) => d.version_id);
  });
  for (const v of versionIds) await deps.queue.enqueue({ type: 'extract', tenantId, documentVersionId: v });
  return versionIds.length;
}

export async function completeTask(deps: Deps, tenantId: string, taskId: string, actor: string, note?: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const r = await tx.query(`UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $2 WHERE id = $1 AND state = 'open' RETURNING document_id, kind`, [taskId, actor]);
    if (r.rows[0]) await audit(tx, { actor, action: 'review_task.completed', entity: 'review_task', entityId: taskId, data: { note, kind: r.rows[0].kind } });
    return r.rowCount === 1;
  });
}
