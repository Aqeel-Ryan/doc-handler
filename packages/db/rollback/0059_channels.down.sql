DROP TABLE IF EXISTS channel_seen;
DROP INDEX IF EXISTS channel_message_shipment;
ALTER TABLE channel_message DROP COLUMN IF EXISTS shipment_id;
DELETE FROM channel_link_token WHERE kind = 'whatsapp';
ALTER TABLE channel_link_token DROP CONSTRAINT channel_link_token_kind_check;
ALTER TABLE channel_link_token ADD CONSTRAINT channel_link_token_kind_check CHECK (kind IN ('telegram'));
-- Links carried over from whatsapp_link stay in person_channel (they are valid there).
