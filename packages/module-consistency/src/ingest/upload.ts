import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { withTenant } from '@marsa/db';
import { audit, type DocType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { refreshReplacementProposal } from '../versions/replace.ts';

/**
 * Manual upload (SPEC §5.1, build first). Order matters:
 *   allowlist + MIME sniff -> persist raw bytes to object storage -> malware scan -> page guard
 *   -> DB rows -> enqueue extraction.
 *
 * Same bytes again (migration 0008):
 *   - already on THIS shipment: nothing new is created; the existing document is returned (duplicate).
 *   - on another shipment: attached to this shipment as a new document that points at the stored object
 *     already held (bytes stored once). Extraction then reuses the cached result for that content.
 *   The caller decides what to tell the person about the earlier upload (only if they can see it).
 * source 'email' marks attachments that arrived by email; skipIfOnShipment makes identical bytes on the
 * same shipment a silent no-op (email ingestion).
 */

const ALLOWED: Record<string, { mime: string; magic: (b: Uint8Array) => boolean }> = {
  '.pdf': { mime: 'application/pdf', magic: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  '.png': { mime: 'image/png', magic: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  '.jpg': { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.jpeg': { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.tif': { mime: 'image/tiff', magic: (b) => (b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d) },
  '.tiff': { mime: 'image/tiff', magic: (b) => (b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d) },
};
const MAX_BYTES = 25 * 1024 * 1024;
/** Shown to the person as is when a file passes the type check but cannot be opened (corrupt or cut short). */
export const UNREADABLE_MESSAGE = 'This file could not be opened. Try uploading it again or take a new photo.';

export class UploadRejected extends Error {
  constructor(readonly code: 'extension' | 'mime_mismatch' | 'too_large' | 'malware' | 'page_limit' | 'unreadable' | 'not_found', message: string) {
    super(message);
  }
}

export interface UploadInput {
  tenantId: string;
  shipmentId: string;
  filename: string;
  bytes: Uint8Array;
  docType?: DocType | null;
  actor: string;
  confirmLargeDocument?: boolean;
  idempotencyKey?: string | null;
  skipIfOnShipment?: boolean;
  source?: 'manual_upload' | 'email' | 'whatsapp' | 'telegram';
  /** For email: provider message id of the envelope (dedupes re-deliveries). */
  envelopeMessageId?: string | null;
  /**
   * An envelope already written for these bytes (a file forwarded to the chat, held before it had a shipment): it is
   * reused, so no manifest and no second envelope are written. Absent: a new envelope, exactly as before.
   */
  envelopeId?: string | null;
}

export interface UploadResult {
  documentId: string;
  documentVersionId: string;
  duplicate: boolean;
  /** The same bytes were already on this shipment: nothing new was created. */
  sameShipment?: boolean;
  /** Where the same bytes were first uploaded, when that was another shipment (the caller checks visibility). */
  earlier?: { documentId: string; shipmentId: string } | null;
}

export async function ingestUpload(deps: Deps, input: UploadInput): Promise<UploadResult> {
  const ext = path.extname(input.filename).toLowerCase();
  const kind = ALLOWED[ext];
  if (!kind) throw new UploadRejected('extension', `file type ${ext || '(none)'} is not accepted`);
  if (!kind.magic(input.bytes)) throw new UploadRejected('mime_mismatch', `content is not a ${ext} file`);
  if (input.bytes.length > MAX_BYTES) throw new UploadRejected('too_large', 'file exceeds 25 MB');

  const sha = createHash('sha256').update(input.bytes).digest('hex');
  const reuseEnvelope = input.envelopeId ?? null;
  const envelopeId = reuseEnvelope ?? randomUUID();
  const source = input.source ?? 'manual_upload';
  // Bytes already held by this tenant: reuse that stored object instead of storing them again.
  const held = await withTenant(deps.db, input.tenantId, async (tx) => (await tx.query<{ object_key: string; object_version_id: string | null }>(
    `SELECT object_key, object_version_id FROM document_version WHERE content_sha256 = $1 ORDER BY created_at LIMIT 1`, [sha])).rows[0]);
  // Raw first: nothing is processed that is not already persisted.
  const objectKey = held?.object_key ?? `tenants/${input.tenantId}/raw/${sha}${ext}`;
  const { versionId } = held ? { versionId: held.object_version_id } : await deps.store.put(objectKey, input.bytes, kind.mime);
  const envelopeKey = `tenants/${input.tenantId}/envelopes/${envelopeId}.json`;
  if (!reuseEnvelope) {
    await deps.store.put(envelopeKey, new TextEncoder().encode(JSON.stringify({
      source, filename: input.filename, shipmentId: input.shipmentId, docType: input.docType ?? null,
      actor: input.actor, receivedAt: deps.now().toISOString(), sha256: sha,
    })), 'application/json');
  }

  const scan = await deps.scanner.scan(input.bytes);
  if (!scan.clean) {
    await withTenant(deps.db, input.tenantId, (tx) => audit(tx, {
      actor: input.actor, action: 'document.rejected_malware', entity: 'upload', entityId: sha, data: { signature: scan.signature, filename: input.filename },
    }));
    throw new UploadRejected('malware', 'file failed the malware scan');
  }

  let pages: number;
  try {
    pages = await deps.ocr.pageCount(input.bytes, kind.mime);
  } catch {
    throw new UploadRejected('unreadable', UNREADABLE_MESSAGE);
  }
  if (pages > deps.maxPagesWithoutConfirmation && !input.confirmLargeDocument) {
    throw new UploadRejected('page_limit', `${pages} pages exceeds ${deps.maxPagesWithoutConfirmation}; resubmit with confirmation to process`);
  }

  const result = await withTenant(deps.db, input.tenantId, async (tx) => {
    const ship = await tx.query('SELECT id FROM shipment WHERE id = $1', [input.shipmentId]);
    if (ship.rowCount === 0) throw new UploadRejected('not_found', 'shipment not found');

    // Same bytes already on this shipment -> return that document; nothing new is created.
    const existing = (await tx.query<{ id: string; document_id: string; shipment_id: string }>(
      `SELECT v.id, v.document_id, d.shipment_id FROM document_version v JOIN document d ON d.id = v.document_id
       WHERE v.content_sha256 = $1 ORDER BY (d.shipment_id = $2) DESC, v.created_at LIMIT 1`, [sha, input.shipmentId])).rows[0];
    if (existing && existing.shipment_id === input.shipmentId) {
      if (!input.skipIfOnShipment) {
        await audit(tx, { actor: input.actor, action: 'document.duplicate_upload', entity: 'document', entityId: existing.document_id, data: { filename: input.filename, same_shipment: true } });
      }
      return { documentId: existing.document_id, documentVersionId: existing.id, duplicate: true, sameShipment: true, earlier: null };
    }

    if (reuseEnvelope) {
      const own = await tx.query(`SELECT 1 FROM ingest_envelope WHERE id = $1`, [reuseEnvelope]);
      if (own.rowCount === 0) throw new UploadRejected('not_found', 'envelope not found');
      // The held file was filed already (a retried filing): return that document, as a re-delivered envelope does.
      const prior = (await tx.query<{ id: string; document_id: string; shipment_id: string }>(
        `SELECT dv.id, dv.document_id, d.shipment_id FROM document_version dv JOIN document d ON d.id = dv.document_id
         WHERE dv.envelope_id = $1 ORDER BY dv.created_at LIMIT 1`, [reuseEnvelope])).rows[0];
      if (prior) {
        // Nothing new is created (sameShipment true: no second extraction is queued); earlier says where it went.
        return { documentId: prior.document_id, documentVersionId: prior.id, duplicate: true, sameShipment: true,
          earlier: prior.shipment_id === input.shipmentId ? null : { documentId: prior.document_id, shipmentId: prior.shipment_id } };
      }
    }
    const env = reuseEnvelope ? { rows: [{ id: reuseEnvelope }] } : await tx.query<{ id: string }>(
      `INSERT INTO ingest_envelope (id, tenant_id, source, provider_message_id, raw_object_key, received_by)
       VALUES ($1, app_current_tenant(), $5, $2, $3, $4)
       ON CONFLICT (tenant_id, provider_message_id) DO NOTHING RETURNING id`,
      [envelopeId, input.envelopeMessageId ?? (input.idempotencyKey ? `upload:${input.idempotencyKey}` : `upload:${envelopeId}`), envelopeKey, input.actor, source]);
    if (!env.rows[0]) {
      const prior = await tx.query<{ id: string; document_id: string }>(
        `SELECT dv.id, dv.document_id FROM document_version dv JOIN ingest_envelope e ON e.id = dv.envelope_id
         WHERE e.provider_message_id = $1`, [`upload:${input.idempotencyKey}`]);
      if (prior.rows[0]) return { documentId: prior.rows[0].document_id, documentVersionId: prior.rows[0].id, duplicate: true, sameShipment: true, earlier: null };
      throw new Error('idempotency key reused for a different upload');
    }

    // Always a document of its own. If the shipment already has one of this type, the new one is PROPOSED as its replacement
    // (a person confirms with one click); nothing is replaced automatically.
    const d = await tx.query<{ id: string }>(
      `INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_confidence, doc_type_source)
       VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`,
      [input.shipmentId, input.docType ?? null, input.docType ? 1 : null, input.docType ? 'user' : null]);
    const documentId = d.rows[0]!.id;
    const v = await tx.query<{ id: string }>(
      `INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, object_version_id,
         filename, mime_type, size_bytes, page_count, envelope_id, malware_scan)
       VALUES (app_current_tenant(), $1,
         (SELECT COALESCE(MAX(version_no), 0) + 1 FROM document_version WHERE document_id = $1),
         $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [documentId, sha, objectKey, versionId, input.filename, kind.mime, input.bytes.length, pages, envelopeId, scan.result]);
    await audit(tx, {
      actor: input.actor, action: 'document.received', entity: 'document', entityId: documentId,
      data: { filename: input.filename, sha256: sha, versionId: v.rows[0]!.id, declaredType: input.docType ?? null, source,
        ...(existing ? { duplicate_of: existing.document_id } : {}) },
    });
    await refreshReplacementProposal(tx, documentId);
    if (existing) {
      await audit(tx, { actor: input.actor, action: 'document.duplicate_upload', entity: 'document', entityId: documentId, data: { filename: input.filename, earlier_document: existing.document_id } });
    }
    return {
      documentId, documentVersionId: v.rows[0]!.id, duplicate: !!existing, sameShipment: false,
      earlier: existing ? { documentId: existing.document_id, shipmentId: existing.shipment_id } : null,
    };
  });

  if (!result.sameShipment) await deps.queue.enqueue({ type: 'extract', tenantId: input.tenantId, documentVersionId: result.documentVersionId });
  return result;
}
