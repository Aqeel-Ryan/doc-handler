-- Undoes 0035. Telegram data is removed first, because the old checks refuse it: the person's Telegram channel, its
-- messages and registry rows go; an envelope that came from Telegram becomes source 'api' (the row is kept, since
-- documents point at it); a card chosen on Telegram loses its chosen_via.
DROP TABLE IF EXISTS channel_link_token;

-- These tables force row-level security, which binds even their owner, so a cross-company cleanup lifts it for the
-- statements below and puts it back (inside this script's transaction).
ALTER TABLE person_channel NO FORCE ROW LEVEL SECURITY;
ALTER TABLE channel_message NO FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_decision NO FORCE ROW LEVEL SECURITY;
ALTER TABLE ingest_envelope NO FORCE ROW LEVEL SECURITY;

DELETE FROM channel_registry WHERE kind = 'telegram';
DELETE FROM channel_message WHERE kind = 'telegram';
DELETE FROM person_channel WHERE kind = 'telegram';
UPDATE agent_decision SET chosen_via = NULL WHERE chosen_via = 'telegram';
UPDATE ingest_envelope SET source = 'api' WHERE source = 'telegram';

ALTER TABLE person_channel FORCE ROW LEVEL SECURITY;
ALTER TABLE channel_message FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_decision FORCE ROW LEVEL SECURITY;
ALTER TABLE ingest_envelope FORCE ROW LEVEL SECURITY;

ALTER TABLE person_channel DROP CONSTRAINT IF EXISTS person_channel_kind_check;
ALTER TABLE person_channel ADD CONSTRAINT person_channel_kind_check CHECK (kind IN ('whatsapp', 'whatsapp_sim'));
ALTER TABLE person_channel DROP CONSTRAINT IF EXISTS person_channel_address_check;
ALTER TABLE person_channel ADD CONSTRAINT person_channel_address_check CHECK (address ~ '^\+[1-9][0-9]{6,14}$' OR (kind = 'whatsapp_sim' AND address ~ '^sim:'));
ALTER TABLE channel_message DROP CONSTRAINT IF EXISTS channel_message_kind_check;
ALTER TABLE channel_message ADD CONSTRAINT channel_message_kind_check CHECK (kind IN ('whatsapp', 'whatsapp_sim'));
ALTER TABLE channel_registry DROP CONSTRAINT IF EXISTS channel_registry_kind_check;
ALTER TABLE channel_registry ADD CONSTRAINT channel_registry_kind_check CHECK (kind IN ('whatsapp', 'whatsapp_sim'));
ALTER TABLE agent_decision DROP CONSTRAINT IF EXISTS agent_decision_chosen_via_check;
ALTER TABLE agent_decision ADD CONSTRAINT agent_decision_chosen_via_check CHECK (chosen_via IN ('cockpit', 'whatsapp_sim', 'whatsapp', 'web'));
ALTER TABLE ingest_envelope DROP CONSTRAINT IF EXISTS ingest_envelope_source_check;
ALTER TABLE ingest_envelope ADD CONSTRAINT ingest_envelope_source_check CHECK (source IN ('manual_upload', 'email', 'whatsapp', 'api'));
