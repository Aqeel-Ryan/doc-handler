-- Rolls back 0096: drops the three language columns (what people chose is lost; the drafts and messages themselves stay as written).
ALTER TABLE job_message DROP COLUMN language;
ALTER TABLE client DROP COLUMN language;
ALTER TABLE app_user DROP COLUMN language;
