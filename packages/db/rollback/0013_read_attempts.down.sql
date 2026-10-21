ALTER TABLE document_version DROP COLUMN IF EXISTS last_requeued_at;
ALTER TABLE document_version DROP COLUMN IF EXISTS requeue_count;
