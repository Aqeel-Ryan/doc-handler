-- Reverses 0008. Fails (on purpose) if the same bytes are now on two documents: resolve those first.
ALTER TABLE company_setting DROP COLUMN IF EXISTS purge_retention_days;
DROP INDEX IF EXISTS document_version_tenant_sha_idx;
ALTER TABLE document_version DROP CONSTRAINT IF EXISTS document_version_document_id_content_sha256_key;
ALTER TABLE document_version ADD CONSTRAINT document_version_tenant_id_content_sha256_key UNIQUE (tenant_id, content_sha256);
