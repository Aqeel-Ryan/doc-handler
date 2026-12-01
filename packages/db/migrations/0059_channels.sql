-- 0059_channels: the Channels layer (packages/channels) on the tables kept from the old chat work.
--
-- * channel_link_token also serves WhatsApp now: a person makes a one-time code in the signed-in web app, sends it from the phone, and that
--   binds the phone to them. (Telegram already used it for its deep link.) Only the hash of the code is kept.
-- * channel_message.shipment_id: a message that is about a shipment is linked to it, so purging the shipment can blank the text.
-- * channel_seen: the first guard against a webhook delivered twice, for every channel and for senders who are not linked yet (they have
--   no person_channel row to hang a message on). Holds ids only, no text, so it sits outside row-level security like channel_registry.
-- * Carries any link in the older whatsapp_link table over to person_channel (verified, opted in) and registers it. whatsapp_link,
--   whatsapp_link_code and whatsapp_seen are no longer read by anything; they are left in place (dropping them needs the owner's yes).
-- Rollback: packages/db/rollback/0059_channels.down.sql.

ALTER TABLE channel_link_token DROP CONSTRAINT channel_link_token_kind_check;
ALTER TABLE channel_link_token ADD CONSTRAINT channel_link_token_kind_check CHECK (kind IN ('telegram', 'whatsapp'));

ALTER TABLE channel_message ADD COLUMN shipment_id uuid;
ALTER TABLE channel_message ADD FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE SET NULL (shipment_id);
CREATE INDEX channel_message_shipment ON channel_message (tenant_id, shipment_id) WHERE shipment_id IS NOT NULL;

CREATE TABLE channel_seen (
  kind         text NOT NULL CHECK (kind IN ('whatsapp', 'whatsapp_sim', 'telegram')),
  provider_id  text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, provider_id)
);
GRANT SELECT, INSERT, DELETE ON channel_seen TO marsa_app;

-- Carry links over. (The migration runs as the table owner, who is also bound by row-level security, so it is lifted for these inserts only.)
ALTER TABLE person_channel NO FORCE ROW LEVEL SECURITY;
INSERT INTO person_channel (tenant_id, user_id, kind, address, verified_at, opted_in_at, last_inbound_at, created_by)
SELECT l.tenant_id, l.user_id, 'whatsapp', '+' || l.phone, l.linked_at, l.linked_at, l.last_inbound_at, 'system:migration-0059'
FROM whatsapp_link l WHERE l.phone ~ '^[1-9][0-9]{6,14}$'
ON CONFLICT DO NOTHING;
ALTER TABLE person_channel FORCE ROW LEVEL SECURITY;
INSERT INTO channel_registry (kind, address_hash, tenant_id)
SELECT 'whatsapp', encode(sha256(convert_to('+' || l.phone, 'UTF8')), 'hex'), l.tenant_id FROM whatsapp_link l WHERE l.phone ~ '^[1-9][0-9]{6,14}$'
ON CONFLICT DO NOTHING;
