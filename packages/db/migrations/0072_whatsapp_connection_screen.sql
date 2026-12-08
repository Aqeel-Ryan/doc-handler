-- Round 4.5: the Admin's WhatsApp connection screen (WHATSAPP-RECONCILE 4.5 item 3; decision 67; role definitions: "mail and WhatsApp integration" is the Admin's). New file: 0070 and 0071 are locked.
--  * whatsapp_connection.webhook_key_sealed: the line's webhook address key, SEALED with the WA key ring and bound to its row, so the Admin can read the address again on the screen. The registry keeps only
--    its hash (0070), which is what a webhook is matched by.
--  * what Meta says about the number, read by "Sync with Meta" (GET only): the display name Meta approved, the number's quality rating and its messaging limit tier; and when the templates were last read.
-- The access token and the app secret stay in token_sealed and app_secret_sealed (0070): set on the screen, never shown back. The webhook verify token stays a hash (verify_hash, 0070).
ALTER TABLE whatsapp_connection ADD COLUMN webhook_key_sealed text CHECK (webhook_key_sealed IS NULL OR length(webhook_key_sealed) <= 1000);
ALTER TABLE whatsapp_connection ADD COLUMN verified_name text CHECK (verified_name IS NULL OR length(verified_name) <= 200);
ALTER TABLE whatsapp_connection ADD COLUMN number_quality text CHECK (number_quality IS NULL OR number_quality IN ('green', 'yellow', 'red', 'unknown'));
ALTER TABLE whatsapp_connection ADD COLUMN messaging_limit text CHECK (messaging_limit IS NULL OR messaging_limit ~ '^[A-Z0-9_]{1,40}$');
ALTER TABLE whatsapp_connection ADD COLUMN synced_at timestamptz;

COMMENT ON COLUMN whatsapp_connection.webhook_key_sealed IS 'The key in the line''s webhook address, sealed with the WA key ring so the Admin can read the address again; the registry keeps only its hash.';
COMMENT ON COLUMN whatsapp_connection.verified_name IS 'The display name Meta approved for the number, as Meta reported it at the last sync.';
COMMENT ON COLUMN whatsapp_connection.number_quality IS 'The number''s quality rating as Meta reported it at the last sync: green, yellow, red or unknown.';
COMMENT ON COLUMN whatsapp_connection.messaging_limit IS 'The number''s messaging limit tier as Meta reported it at the last sync (for example TIER_250).';
COMMENT ON COLUMN whatsapp_connection.synced_at IS 'When the Admin last read the line''s templates and number from Meta (UTC).';
