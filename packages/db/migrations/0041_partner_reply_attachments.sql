-- 0041: the files a partner attaches to a rate reply (a PDF or Excel rate sheet) are KEPT, so a person can check the price read against the
-- partner's own sheet. The file itself goes to object storage under a key that belongs to this company and this reply only (never shared), so it
-- follows the reply: visible to the people who can see the job, and removed by the company purge (which now deletes these objects too).
-- Rollback: packages/db/rollback/0041_partner_reply_attachments.down.sql (rows only; objects are removed by the purge or by hand).
ALTER TABLE partner_reply ADD CONSTRAINT partner_reply_tenant_id_uq UNIQUE (tenant_id, id);
CREATE TABLE partner_reply_attachment (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  reply_id    uuid NOT NULL,
  job_id      uuid NOT NULL,
  filename    text NOT NULL CHECK (length(filename) BETWEEN 1 AND 300),
  mime_type   text NOT NULL,
  size_bytes  bigint NOT NULL CHECK (size_bytes >= 0),
  sha256      char(64) NOT NULL,
  object_key  text NOT NULL,
  scan        text NOT NULL CHECK (scan IN ('clean', 'skipped_dev')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, object_key),
  FOREIGN KEY (tenant_id, reply_id) REFERENCES partner_reply (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('partner_reply_attachment');
CREATE INDEX partner_reply_attachment_reply_idx ON partner_reply_attachment (tenant_id, reply_id);
GRANT SELECT, INSERT ON partner_reply_attachment TO marsa_app;
