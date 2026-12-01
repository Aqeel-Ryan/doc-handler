ALTER TABLE hub_outbound DROP COLUMN IF EXISTS module;
ALTER TABLE job_handover DROP COLUMN IF EXISTS outside_contact, DROP COLUMN IF EXISTS outside;
DROP TABLE IF EXISTS job_outside_note;
