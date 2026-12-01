import { createHash, randomUUID } from 'node:crypto';
import { withTenant, type Db } from '@marsa/db';
import { normaliseValue, type DocType, type FieldType } from '@marsa/kernel';

/** One applied document with extracted fields on a shipment, for API tests that need extraction figures. */
export async function addDocument(db: Db, tenantId: string, shipmentId: string, docType: DocType, fields: Record<string, [string, FieldType]>, status = 'applied') {
  return withTenant(db, tenantId, async (tx) => {
    const sha = createHash('sha256').update(randomUUID()).digest('hex');
    const env = (await tx.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [`t:${sha.slice(0, 12)}`])).rows[0].id;
    const doc = (await tx.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', $3) RETURNING id`, [shipmentId, docType, status])).rows[0].id as string;
    const ver = (await tx.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan) VALUES (app_current_tenant(), $1, 1, $2, 'k', $3, 'application/pdf', 1, $4, 'skipped_dev') RETURNING id`, [doc, sha, `${docType}.pdf`, env])).rows[0].id as string;
    const ids: Record<string, string> = {};
    for (const [path, [raw, type]] of Object.entries(fields)) {
      const n = normaliseValue(type, raw, { dateOrder: 'DMY' });
      if (!n.ok) throw new Error(n.error);
      ids[path] = (await tx.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 0.99, 'llm') RETURNING id`, [ver, path, raw, JSON.stringify(n.value), type])).rows[0].id;
    }
    return { documentId: doc, versionId: ver, fieldIds: ids };
  });
}
