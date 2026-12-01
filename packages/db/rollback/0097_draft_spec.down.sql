-- Rolls back 0097: drops job_message.spec (a draft can then no longer be rewritten in another language; the drafts stay as written).
ALTER TABLE job_message DROP COLUMN spec;
