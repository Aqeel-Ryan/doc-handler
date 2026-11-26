ALTER TABLE job_message DROP COLUMN IF EXISTS thread_note, DROP COLUMN IF EXISTS thread_mode;
DROP TABLE IF EXISTS job_thread;
