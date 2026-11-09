import type { Tx } from '@marsa/db';
import { audit, type NormalisedValue } from '@marsa/kernel';
import { CORRECTED_BY_DUAL_READ, DUAL_READ_AGREES, sameValue } from './dual-read.ts';
import { AUTO_APPLY_THRESHOLD, gate } from './postprocess.ts';

/**
 * Fault checking layer 3: a critical field held back only by the model's own rating ("likely" 0.85,
 * "unsure" 0.5) is raised to auto-apply level when independent evidence backs the same value:
 *
 *   - at least CORROBORATING_DOCS other documents on the shipment carry it at auto-apply confidence
 *     (or confirmed by a person), or
 *   - the dual read (scans) agreed with it,
 *
 * and no other document carries a different value at auto-apply confidence. Only high-confidence
 * values count as evidence, so several low-confidence reads of the same mistake (a shipper picked as
 * consignee on three documents) never vouch for each other. Fields capped for any other reason (parse
 * failure, ungrounded, low OCR confidence, ambiguous date, dual-read disagreement) are never raised.
 */
export const CORROBORATING_DOCS = 2;
export const CORROBORATED_CONFIDENCE = 0.99;
const MODEL_RATING = /^model: (likely|unsure)$/;

interface Row {
  id: string;
  documentId: string;
  path: string;
  norm: NormalisedValue;
  confidence: number;
  reasons: string[];
  source: string;
}

/** "cargo.containers[1].number" and "cargo.containers[0].number" are the same list on two documents. */
const listKey = (path: string) => path.replace(/\[\d+\]/g, '[]');
const isListPath = (path: string) => /\[\d+\]/.test(path);

/** Whether a field may be raised: below the gate only because of the model's own rating. */
export function liftable(f: Pick<Row, 'confidence' | 'reasons' | 'source'>): boolean {
  if (f.source === 'human' || f.confidence <= 0 || f.confidence >= AUTO_APPLY_THRESHOLD) return false;
  // an OCR misread the dual read corrected does not stand in the way (it still needs other documents to be raised)
  const neutral = (r: string) => r === DUAL_READ_AGREES || r.includes(CORRECTED_BY_DUAL_READ);
  return f.reasons.some((r) => MODEL_RATING.test(r)) && f.reasons.every((r) => MODEL_RATING.test(r) || neutral(r));
}

/** Pure decision for one field against the other documents' fields. Returns the reason to record, or null. */
export function corroboration(f: Row, others: Row[]): string | null {
  if (!liftable(f)) return null;
  const key = listKey(f.path);
  const strong = others.filter((o) => o.documentId !== f.documentId && listKey(o.path) === key && o.confidence >= AUTO_APPLY_THRESHOLD);
  // A list holds several values, so a different item elsewhere is not a contradiction.
  if (!isListPath(f.path) && strong.some((o) => !sameValue(o.norm, f.norm))) return null;
  const agreeing = new Set(strong.filter((o) => sameValue(o.norm, f.norm)).map((o) => o.documentId));
  if (agreeing.size >= CORROBORATING_DOCS) return `corroborated by ${agreeing.size} other documents on the shipment`;
  if (f.reasons.includes(DUAL_READ_AGREES)) return 'corroborated by the dual read';
  return null;
}

/**
 * Raises corroborated fields on every live document of the shipment (the one just extracted included:
 * pass its id, its status is not applied/review yet). Returns the documents whose fields changed.
 */
export async function corroborateShipment(tx: Tx, shipmentId: string, extractingDocumentId: string | null, actor: string): Promise<Set<string>> {
  const rows: Row[] = (await tx.query(
    `SELECT f.id, d.id AS document_id, f.path, f.value_norm, f.confidence, f.confidence_reasons, f.source
     FROM document d
     JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     JOIN extracted_field f ON f.document_version_id = v.id AND f.superseded_at IS NULL
     WHERE d.shipment_id = $1 AND d.doc_type IS NOT NULL AND (d.status IN ('applied', 'review') OR d.id = $2)
       AND f.is_critical AND f.value_norm IS NOT NULL`, [shipmentId, extractingDocumentId])).rows.map((r) => ({
    id: r.id, documentId: r.document_id, path: r.path, norm: r.value_norm, confidence: Number(r.confidence),
    reasons: Array.isArray(r.confidence_reasons) ? r.confidence_reasons : [], source: r.source,
  }));
  const changed = new Set<string>();
  for (const f of rows) {
    const reason = corroboration(f, rows);
    if (!reason) continue;
    await tx.query(
      `UPDATE extracted_field SET confidence = $2, confidence_reasons = COALESCE(confidence_reasons, '[]'::jsonb) || $3::jsonb WHERE id = $1`,
      [f.id, CORROBORATED_CONFIDENCE, JSON.stringify([reason])]);
    await audit(tx, { actor, action: 'field.corroborated', entity: 'extracted_field', entityId: f.id, data: { path: f.path, from: f.confidence, to: CORROBORATED_CONFIDENCE, reason } });
    // later rows in this pass may lean on this one
    f.confidence = CORROBORATED_CONFIDENCE;
    changed.add(f.documentId);
  }
  return changed;
}

/**
 * A document already in review whose blocking fields are now all at auto-apply confidence is applied,
 * as if it had passed the gate at extraction. Anything else still open keeps it in review: a missing
 * value the dual read reported (not a stored field), a subtype choice, another extraction task.
 */
export async function regateDocument(tx: Tx, documentId: string, actor: string): Promise<boolean> {
  const doc = (await tx.query(
    `SELECT d.status, v.id AS version_id FROM document d
     JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.id = $1 FOR UPDATE OF d`, [documentId])).rows[0];
  if (!doc || doc.status !== 'review') return false;
  const fields = (await tx.query(
    `SELECT path, confidence, is_critical FROM extracted_field WHERE document_version_id = $1 AND superseded_at IS NULL`, [doc.version_id])).rows
    .map((f) => ({ path: f.path as string, confidence: Number(f.confidence), critical: f.is_critical as boolean, reasons: [] as string[] }));
  if (!gate(fields).autoApply) return false;
  const tasks = (await tx.query(
    `SELECT id, kind, reason FROM review_task WHERE document_id = $1 AND state = 'open' AND kind IN ('extraction_review', 'subtype_choice')`, [documentId])).rows;
  const gateTasks = tasks.filter((t) => t.kind === 'extraction_review' && t.reason?.reason === 'critical_fields_below_threshold');
  if (gateTasks.length !== tasks.length) return false;
  const ok = new Set(fields.filter((f) => f.confidence >= AUTO_APPLY_THRESHOLD).map((f) => f.path));
  const blocked = gateTasks.flatMap((t) => (t.reason?.fields ?? []) as Array<{ path: string }>);
  if (!blocked.every((b) => ok.has(b.path))) return false;
  await tx.query(`UPDATE review_task SET state = 'done', completed_at = now(), completed_by = $2 WHERE id = ANY($1)`, [gateTasks.map((t) => t.id), actor]);
  await tx.query(`UPDATE document SET status = 'applied', status_detail = NULL WHERE id = $1`, [documentId]);
  await audit(tx, { actor, action: 'document.auto_applied', entity: 'document', entityId: documentId, data: { reason: 'blocking fields corroborated' } });
  return true;
}
