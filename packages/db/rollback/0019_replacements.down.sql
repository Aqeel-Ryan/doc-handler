-- Folded documents (merged_into_document_id) lose the pointer; their versions stay where they were moved to.
DROP TABLE IF EXISTS replacement_proposal;
ALTER TABLE document DROP COLUMN IF EXISTS merged_into_document_id;
ALTER TABLE document_version DROP COLUMN IF EXISTS replaced_at, DROP COLUMN IF EXISTS replaced_by_version_id, DROP COLUMN IF EXISTS replaced_by;
