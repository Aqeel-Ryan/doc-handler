import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { withTenant, type Tx } from '@marsa/db';
import { audit, type DocType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';

/**
 * Manual upload (SPEC §5.1, build first). Order matters:
 *   allowlist + MIME sniff -> known bytes? return that document -> persist raw bytes to object storage -> malware scan -> page guard
 *   -> DB rows (dedupe by unique constraint) -> enqueue extraction.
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

export class UploadRejected extends Error {
  constructor(readonly code: 'extension' | 'mime_mismatch' | 'too_large' | 'malware' | 'page_limit' | 'not_found', message: string) {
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
}

export interface UploadResult {
  documentId: string;
  documentVersionId: string;
  duplicate: boolean;
  /** A duplicate whose earlier processing failed, queued again. */
  retried?: boolean;
}

export async function ingestUpload(deps: Deps, input: UploadInput): Promise<UploadResult> {
  const ext = path.extname(input.filename).toLowerCase();
  const kind = ALLOWED[ext];
  if (!kind) throw new UploadRejected('extension', `file type ${ext || '(none)'} is not accepted`);
  if (!kind.magic(input.bytes)) throw new UploadRejected('mime_mismatch', `content is not a ${ext} file`);
  if (input.bytes.length > MAX_BYTES) throw new UploadRejected('too_large', 'file exceeds 25 MB');

  const sha = createHash('sha256').update(input.bytes).digest('hex');
  // Same bytes already held: they are persisted and scanned, so nothing is written again.
  const known = await withTenant(deps.db, input.tenantId, async (tx) => {
    const ship = await tx.query('SELECT id FROM shipment WHERE id = $1', [input.shipmentId]);
    if (ship.rowCount === 0) throw new UploadRejected('not_found', 'shipment not found');
    return existingCopy(tx, sha, input);
  });
  if (known) {
    if (known.retried) await deps.queue.enqueue({ type: 'extract', tenantId: input.tenantId, documentVersionId: known.documentVersionId });
    return known;
  }

  const envelopeId = randomUUID();
  // Raw first: nothing is processed that is not already persisted.
  const objectKey = `tenants/${input.tenantId}/raw/${sha}${ext}`;
  const { versionId } = await deps.store.put(objectKey, input.bytes, kind.mime);
  const envelopeKey = `tenants/${input.tenantId}/envelopes/${envelopeId}.json`;
  await deps.store.put(envelopeKey, new TextEncoder().encode(JSON.stringify({
    source: 'manual_upload', filename: input.filename, shipmentId: input.shipmentId, docType: input.docType ?? null,
    actor: input.actor, receivedAt: deps.now().toISOString(), sha256: sha,
  })), 'application/json');

  const scan = await deps.scanner.scan(input.bytes);
  if (!scan.clean) {
    await withTenant(deps.db, input.tenantId, (tx) => audit(tx, {
      actor: input.actor, action: 'document.rejected_malware', entity: 'upload', entityId: sha, data: { signature: scan.signature, filename: input.filename },
    }));
    throw new UploadRejected('malware', 'file failed the malware scan');
  }

  const pages = await deps.ocr.pageCount(input.bytes, kind.mime);
  if (pages > deps.maxPagesWithoutConfirmation && !input.confirmLargeDocument) {
    throw new UploadRejected('page_limit', `${pages} pages exceeds ${deps.maxPagesWithoutConfirmation}; resubmit with confirmation to process`);
  }

  const result = await withTenant(deps.db, input.tenantId, async (tx) => {
    const ship = await tx.query('SELECT id FROM shipment WHERE id = $1', [input.shipmentId]);
    if (ship.rowCount === 0) throw new UploadRejected('not_found', 'shipment not found');

    // Checked again here: a concurrent upload of the same bytes may have landed since (constraint-enforced).
    const existing = await existingCopy(tx, sha, input);
    if (existing) return existing;

    const env = await tx.query<{ id: string }>(
      `INSERT INTO ingest_envelope (id, tenant_id, source, provider_message_id, raw_object_key, received_by)
       VALUES ($1, app_current_tenant(), 'manual_upload', $2, $3, $4)
       ON CONFLICT (tenant_id, provider_message_id) DO NOTHING RETURNING id`,
      [envelopeId, input.idempotencyKey ? `upload:${input.idempotencyKey}` : `upload:${envelopeId}`, envelopeKey, input.actor]);
    if (!env.rows[0]) {
      const prior = await tx.query<{ id: string; document_id: string }>(
        `SELECT dv.id, dv.document_id FROM document_version dv JOIN ingest_envelope e ON e.id = dv.envelope_id
         WHERE e.provider_message_id = $1`, [`upload:${input.idempotencyKey}`]);
      if (prior.rows[0]) return { documentId: prior.rows[0].document_id, documentVersionId: prior.rows[0].id, duplicate: true };
      throw new Error('idempotency key reused for a different upload');
    }

    // A document of a user-declared type already on the shipment -> this is its next version.
    let documentId: string | null = null;
    if (input.docType) {
      const d = await tx.query<{ id: string }>(
        `SELECT id FROM document WHERE shipment_id = $1 AND doc_type = $2 AND status NOT IN ('rejected')
         ORDER BY created_at DESC LIMIT 1`, [input.shipmentId, input.docType]);
      documentId = d.rows[0]?.id ?? null;
    }
    if (!documentId) {
      const d = await tx.query<{ id: string }>(
        `INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_confidence, doc_type_source)
         VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`,
        [input.shipmentId, input.docType ?? null, input.docType ? 1 : null, input.docType ? 'user' : null]);
      documentId = d.rows[0]!.id;
    } else {
      await tx.query(`UPDATE document SET status = 'received', status_detail = NULL WHERE id = $1`, [documentId]);
    }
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
      data: { filename: input.filename, sha256: sha, versionId: v.rows[0]!.id, declaredType: input.docType ?? null },
    });
    return { documentId, documentVersionId: v.rows[0]!.id, duplicate: false };
  });

  if (!result.duplicate || result.retried) await deps.queue.enqueue({ type: 'extract', tenantId: input.tenantId, documentVersionId: result.documentVersionId });
  return result;
}

/**
 * Same bytes already held by this tenant -> the existing document. If its latest version failed to
 * process, it goes back to 'received' and the caller queues it again: uploading it again is the retry.
 */
async function existingCopy(tx: Tx, sha: string, input: UploadInput): Promise<UploadResult | null> {
  const existing = (await tx.query<{ id: string; document_id: string; status: string; latest: boolean }>(
    `SELECT v.id, v.document_id, d.status,
            v.version_no = (SELECT MAX(version_no) FROM document_version WHERE document_id = d.id) AS latest
     FROM document_version v JOIN document d ON d.id = v.document_id WHERE v.content_sha256 = $1`, [sha])).rows[0];
  if (!existing) return null;
  const retried = existing.status === 'failed' && existing.latest;
  if (retried) await tx.query(`UPDATE document SET status = 'received', status_detail = NULL WHERE id = $1`, [existing.document_id]);
  await audit(tx, {
    actor: input.actor, action: retried ? 'document.retried' : 'document.duplicate_upload', entity: 'document', entityId: existing.document_id,
    data: { filename: input.filename, versionId: existing.id },
  });
  return { documentId: existing.document_id, documentVersionId: existing.id, duplicate: true, retried };
}
