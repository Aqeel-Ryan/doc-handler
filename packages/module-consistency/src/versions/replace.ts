import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit, DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';

/**
 * Document versions and one-click replacement.
 * A document is a slot; its versions are document_version rows (v1, v2…). Nothing is deleted or overwritten. A newer document
 * of the same type is only ever PROPOSED as a replacement; a person confirms with one click (Replace / Keep both / Not
 * related). "Replace" moves the incoming file in as the next version of the slot and marks the version it replaces.
 */
export type ProposalReason = 'chase_thread' | 'same_number' | 'same_type';
export type ReplacementDecision = 'replace' | 'keep_both' | 'not_related';
export class ReplacementError extends Error {}

/** The paths that carry a document's own number, in order. */
const NUMBER_PATHS: Partial<Record<DocType, string[]>> = {
  commercial_invoice: ['refs.invoice_no', 'refs.document_no'],
  packing_list: ['refs.document_no'],
  draft_bill_of_lading: ['refs.bl_no'], final_bill_of_lading: ['refs.bl_no'],
  booking_confirmation: ['refs.booking_no'],
  certificate_of_origin: ['refs.document_no'], cfs_cargo_receipt: ['refs.document_no'], delivery_order: ['refs.document_no'],
  customs_declaration: ['refs.document_no'], forwarder_invoice: ['refs.document_no'], proof_of_delivery: ['refs.document_no'], quotation: ['refs.document_no'],
  vgm_declaration: ['refs.booking_no'],
  cmr: ['refs.document_no'], air_waybill: ['refs.document_no'], sea_waybill: ['refs.bl_no'], dg_declaration: ['refs.document_no'],
  phytosanitary_certificate: ['refs.document_no'], saber_shipment_certificate: ['refs.document_no'], saber_product_certificate: ['refs.document_no'], health_certificate: ['refs.document_no'], supplier_invoice: ['refs.document_no'],
};
const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The number a document carries, from its newest version's values (null when none was read). */
export function documentNumberOf(docType: string | null, fields: Array<{ path: string; raw: string | null }>): string | null {
  for (const p of NUMBER_PATHS[docType as DocType] ?? []) {
    const v = squash(fields.find((f) => f.path === p)?.raw);
    if (v) return v;
  }
  return null;
}

async function numberOfDocument(tx: Tx, documentId: string, docType: string | null): Promise<string | null> {
  const rows = (await tx.query<{ path: string; value_raw: string | null }>(
    `SELECT f.path, f.value_raw FROM extracted_field f
     WHERE f.superseded_at IS NULL AND f.document_version_id = (SELECT id FROM document_version WHERE document_id = $1 ORDER BY version_no DESC LIMIT 1)`, [documentId])).rows;
  return documentNumberOf(docType, rows.map((r) => ({ path: r.path, raw: r.value_raw })));
}

/**
 * Works out whether a document should be offered as the replacement of another of the same type on its shipment, and records
 * the proposal. Safe to call again (after upload, after reading): it only ever updates a proposal nobody has answered yet.
 */
export async function refreshReplacementProposal(tx: Tx, documentId: string): Promise<void> {
  const inc = (await tx.query(`SELECT id, shipment_id, doc_type FROM document WHERE id = $1 AND merged_into_document_id IS NULL AND status <> 'rejected'`, [documentId])).rows[0];
  if (!inc?.doc_type) return;
  const decided = (await tx.query(`SELECT 1 FROM replacement_proposal WHERE incoming_document_id = $1 AND state <> 'proposed'`, [documentId])).rowCount;
  if (decided) return;
  const cands = (await tx.query<{ id: string; created_at: Date }>(
    `SELECT d.id, d.created_at FROM document d
     WHERE d.shipment_id = $1 AND d.doc_type = $2 AND d.id <> $3 AND d.merged_into_document_id IS NULL AND d.status <> 'rejected'
       AND EXISTS (SELECT 1 FROM document_version v WHERE v.document_id = d.id)
       AND d.created_at < (SELECT created_at FROM document WHERE id = $3)
     ORDER BY d.created_at DESC`, [inc.shipment_id, inc.doc_type, documentId])).rows;
  if (!cands.length) {
    await tx.query(`DELETE FROM replacement_proposal WHERE incoming_document_id = $1 AND state = 'proposed'`, [documentId]);
    return;
  }
  const ids = cands.map((c) => c.id);
  let target = cands[0]!.id, reason: ProposalReason = 'same_type', findingId: string | null = null;

  // 1. it arrived as the answer to a chase about a document of this type
  const chase = (await tx.query<{ finding_id: string; subject_document_id: string }>(
    `SELECT o.finding_id, f.subject_document_id
     FROM document_version v JOIN ingest_envelope e ON e.id = v.envelope_id
     JOIN outbound_message o ON o.shipment_id = $2 AND o.reply_message_id_hash = split_part(e.provider_message_id, ':', 2)
     JOIN finding f ON f.id = o.finding_id
     WHERE v.document_id = $1 AND e.provider_message_id LIKE 'mail:%' AND f.subject_document_id = ANY($3) LIMIT 1`, [documentId, inc.shipment_id, ids])).rows[0];
  if (chase) { target = chase.subject_document_id; reason = 'chase_thread'; findingId = chase.finding_id; }
  else {
    // 2. the same document number
    const mine = await numberOfDocument(tx, documentId, inc.doc_type);
    if (mine) for (const c of cands) if ((await numberOfDocument(tx, c.id, inc.doc_type)) === mine) { target = c.id; reason = 'same_number'; break; }
  }
  await tx.query(
    `INSERT INTO replacement_proposal (tenant_id, shipment_id, incoming_document_id, target_document_id, reason, finding_id)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
     ON CONFLICT (incoming_document_id) WHERE state = 'proposed' DO UPDATE SET target_document_id = EXCLUDED.target_document_id, reason = EXCLUDED.reason, finding_id = EXCLUDED.finding_id`,
    [inc.shipment_id, documentId, target, reason, findingId]);
}

/** The incoming document a proposal is about, or null when there is no such proposal. */
export async function replacementIncomingDocument(db: Db, tenantId: string, proposalId: string): Promise<string | null> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT incoming_document_id FROM replacement_proposal WHERE id = $1`, [proposalId])).rows[0]?.incoming_document_id ?? null);
}

/** A person's answer to a proposal. Replace moves the file in as the next version; nothing is deleted. */
export async function decideReplacement(deps: Deps, tenantId: string, proposalId: string, decision: ReplacementDecision, actor: string) {
  const out = await withTenant(deps.db, tenantId, async (tx) => {
    const p = (await tx.query(`SELECT * FROM replacement_proposal WHERE id = $1 FOR UPDATE`, [proposalId])).rows[0];
    if (!p) throw new ReplacementError('no such proposal');
    if (p.state !== 'proposed') throw new ReplacementError('this was already answered');
    if (decision !== 'replace') {
      await tx.query(`UPDATE replacement_proposal SET state = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [proposalId, decision === 'keep_both' ? 'kept_both' : 'not_related', actor]);
      await audit(tx, { actor, action: `document.replacement_${decision}`, entity: 'document', entityId: p.incoming_document_id, data: { target: p.target_document_id } });
      return { shipmentId: p.shipment_id as string, replaced: false };
    }
    const inc = (await tx.query(`SELECT * FROM document WHERE id = $1 FOR UPDATE`, [p.incoming_document_id])).rows[0];
    const tgt = (await tx.query(`SELECT * FROM document WHERE id = $1 FOR UPDATE`, [p.target_document_id])).rows[0];
    if (!inc || !tgt || inc.shipment_id !== tgt.shipment_id || inc.merged_into_document_id || tgt.merged_into_document_id) throw new ReplacementError('these documents can no longer be replaced');
    const moving = (await tx.query<{ id: string; filename: string }>(`SELECT id, filename FROM document_version WHERE document_id = $1 ORDER BY version_no`, [inc.id])).rows;
    if (!moving.length) throw new ReplacementError('the new document has no file yet');
    const before = (await tx.query<{ id: string; version_no: number }>(`SELECT id, version_no FROM document_version WHERE document_id = $1 ORDER BY version_no DESC LIMIT 1`, [tgt.id])).rows[0]!;
    let last = before.version_no, newest = '';
    for (const v of moving) {
      last += 1; newest = v.id;
      await tx.query(`UPDATE document_version SET document_id = $2, version_no = $3 WHERE id = $1`, [v.id, tgt.id, last]);
    }
    await tx.query(`UPDATE document_version SET replaced_at = now(), replaced_by_version_id = $2, replaced_by = $3 WHERE id = $1`, [before.id, newest, actor]);
    // what was open about the old version is about the old version; what is open about the new file now belongs to the slot
    await tx.query(`UPDATE review_task SET state = 'cancelled', completed_at = now() WHERE document_id = $1 AND state = 'open'`, [tgt.id]);
    await tx.query(`UPDATE review_task SET document_id = $2 WHERE document_id = $1 AND state = 'open'`, [inc.id, tgt.id]);
    await tx.query(`DELETE FROM pairing_decision WHERE document_id = $1`, [tgt.id]);
    await tx.query(`UPDATE document SET status = $2, status_detail = $3, doc_type_confidence = $4, doc_type_source = $5, doc_family = $6 WHERE id = $1`,
      [tgt.id, inc.status, inc.status_detail, inc.doc_type_confidence, inc.doc_type_source, inc.doc_family]);
    await tx.query(`UPDATE document SET status = 'rejected', status_detail = $2, merged_into_document_id = $3 WHERE id = $1`, [inc.id, `Added as v${last} of the ${DOC_TYPE_LABEL[tgt.doc_type as DocType] ?? 'document'}`, tgt.id]);
    await tx.query(`DELETE FROM replacement_proposal WHERE state = 'proposed' AND id <> $1 AND (incoming_document_id = $2 OR incoming_document_id = $3)`, [proposalId, inc.id, tgt.id]);
    await tx.query(`UPDATE replacement_proposal SET state = 'replaced', decided_by = $2, decided_at = now() WHERE id = $1`, [proposalId, actor]);
    await audit(tx, { actor, action: 'document.replaced', entity: 'document', entityId: tgt.id, data: { incoming: inc.id, filename: moving.at(-1)!.filename, from_version: before.version_no, to_version: last, reason: p.reason } });
    return { shipmentId: p.shipment_id as string, replaced: true, version: last, documentId: tgt.id as string };
  });
  // the checks run again on the new version
  if (out.replaced) await deps.queue.enqueue({ type: 'reconcile', tenantId, shipmentId: out.shipmentId });
  return out;
}

export interface VersionRow { version_no: number; filename: string; created_at: Date; source: string | null; replaced_at: Date | null; replaced_by: string | null; replaced_by_version_no: number | null }

/** Versions of each document, newest first, and the unanswered proposals of a shipment. Read-only history. */
export async function versionsAndProposals(tx: Tx, shipmentId: string, documentIds: string[]) {
  const versions = documentIds.length ? (await tx.query<VersionRow & { document_id: string }>(
    `SELECT v.document_id, v.version_no, v.filename, v.created_at, e.source, v.replaced_at, v.replaced_by,
            (SELECT n.version_no FROM document_version n WHERE n.id = v.replaced_by_version_id) AS replaced_by_version_no
     FROM document_version v LEFT JOIN ingest_envelope e ON e.id = v.envelope_id
     WHERE v.document_id = ANY($1) ORDER BY v.document_id, v.version_no DESC`, [documentIds])).rows : [];
  const proposals = (await tx.query(
    `SELECT p.id, p.reason, p.finding_id, p.created_at, p.incoming_document_id, p.target_document_id,
            i.doc_type, iv.filename AS incoming_filename, tv.filename AS target_filename, tv.version_no AS target_version
     FROM replacement_proposal p
     JOIN document i ON i.id = p.incoming_document_id
     JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = i.id ORDER BY version_no DESC LIMIT 1) iv ON true
     JOIN LATERAL (SELECT filename, version_no FROM document_version WHERE document_id = p.target_document_id ORDER BY version_no DESC LIMIT 1) tv ON true
     WHERE p.shipment_id = $1 AND p.state = 'proposed' ORDER BY p.created_at`, [shipmentId])).rows;
  for (const p of proposals) {
    p.incoming_number = await numberOfDocument(tx, p.incoming_document_id, p.doc_type);
    p.target_number = await numberOfDocument(tx, p.target_document_id, p.doc_type);
  }
  return { versions, proposals };
}
