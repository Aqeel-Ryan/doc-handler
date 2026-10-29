REVOKE DELETE ON outbound_message FROM marsa_app;
ALTER TABLE purge_record DROP COLUMN IF EXISTS purge_reason, DROP COLUMN IF EXISTS findings, DROP COLUMN IF EXISTS messages;
