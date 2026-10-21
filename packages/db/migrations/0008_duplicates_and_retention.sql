-- 0008: duplicate uploads may be attached to another shipment; purge retention becomes a company setting.
--
-- Duplicates. Before: identical bytes could exist once per tenant (UNIQUE (tenant_id, content_sha256)), so a
-- file uploaded to a second shipment was silently not attached there. Now a manual upload of a known file is
-- attached to the shipment the person chose, as a new document that points at the SAME stored object (bytes
-- stored once) and reuses the extraction cache. The database still refuses the same bytes twice on one
-- document; the upload code refuses them twice on one shipment. No row is changed by this migration.
ALTER TABLE document_version DROP CONSTRAINT document_version_tenant_id_content_sha256_key;
ALTER TABLE document_version ADD CONSTRAINT document_version_document_id_content_sha256_key UNIQUE (document_id, content_sha256);
CREATE INDEX document_version_tenant_sha_idx ON document_version (tenant_id, content_sha256);

-- Retention. Default 5 years (GCC unified customs procedures guide, control 5), counted from the archive
-- date. Only the Owner changes it; shortening is warned about and audited. 365 days (the old default) stays
-- available as an explicit choice. PURGE_RETENTION_DAYS in the environment is no longer read.
ALTER TABLE company_setting ADD COLUMN purge_retention_days int NOT NULL DEFAULT 1825 CHECK (purge_retention_days BETWEEN 1 AND 36500);
