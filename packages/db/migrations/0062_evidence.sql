-- 0062_evidence: where each value was read, and what people corrected.
--
-- * extracted_field.snippet: the text printed around the value (the line before, the cited line(s), the line after), taken from the OCR / text
--   layer at the moment of reading, so a reviewer sees what the document said without opening it. Page and bounding box were already stored.
-- * extraction_example: when a person confirms or corrects a value, the pair (what was read, what is right) with its snippet, kept per company
--   and per document type and field. Company-scoped by row-level security like everything else; removed with the document it came from. Meant to
--   be shown to the reader as examples for THIS company's own documents next time; never read across companies.
-- Rollback: packages/db/rollback/0062_evidence.down.sql.
ALTER TABLE extracted_field ADD COLUMN snippet text CHECK (snippet IS NULL OR length(snippet) <= 600);

CREATE TABLE extraction_example (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  document_version_id  uuid NOT NULL,
  doc_type             text NOT NULL,
  path                 text NOT NULL,
  read_value           text,                       -- what the reader produced (null: nothing was read)
  correct_value        text NOT NULL,              -- what the person says is right
  outcome              text NOT NULL CHECK (outcome IN ('corrected', 'confirmed')),
  snippet              text CHECK (snippet IS NULL OR length(snippet) <= 600),
  page                 int,
  bbox                 jsonb,
  created_by           text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, document_version_id) REFERENCES document_version (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('extraction_example');
SELECT app_enable_visibility('extraction_example', 'app_scope_all() OR document_version_id IN (SELECT id FROM document_version)');
CREATE INDEX extraction_example_lookup ON extraction_example (tenant_id, doc_type, path, created_at DESC);
GRANT SELECT, INSERT ON extraction_example TO marsa_app;
