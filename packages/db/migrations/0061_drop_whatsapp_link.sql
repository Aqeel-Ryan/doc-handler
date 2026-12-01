-- 0061_drop_whatsapp_link: removes the WhatsApp-only link tables of 0048, replaced by person_channel / channel_link_token / channel_seen (0059).
-- The owner pre-approved this drop on 19 Nov 2026. Links in whatsapp_link were carried into person_channel by 0059 (marsa: 0 rows;
-- marsa_test: test data only; doc-handler: 0). Nothing reads these tables any more.
-- Rollback: packages/db/rollback/0061_drop_whatsapp_link.down.sql recreates them empty.
DROP TABLE whatsapp_seen;
DROP TABLE whatsapp_link_code;
DROP TABLE whatsapp_link;
