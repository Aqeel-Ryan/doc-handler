-- 0013: how many times the worker sweep has put a waiting document back in the reading queue, and when it
-- last did. After READ_SWEEP_MAX_ATTEMPTS (default 3) the document goes to a person instead of waiting forever.
-- Counted per version: a new upload starts again at 0. A person's own "Try reading again" is not counted.
ALTER TABLE document_version ADD COLUMN requeue_count integer NOT NULL DEFAULT 0;
ALTER TABLE document_version ADD COLUMN last_requeued_at timestamptz;
