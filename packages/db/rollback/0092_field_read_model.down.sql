-- Rolls back 0092: the per-field model log and the batch flag are dropped (data loss of those columns only).
ALTER TABLE extracted_field DROP COLUMN read_model, DROP COLUMN escalated_because;
ALTER TABLE llm_usage DROP COLUMN batch;
