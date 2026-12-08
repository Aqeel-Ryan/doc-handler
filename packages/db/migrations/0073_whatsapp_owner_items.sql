-- 0073: round 5.0, the WhatsApp part of batch 5 (the owner's order of 9 Dec 2026; decisions 33, 42, 51 and 67). New file: 0070 to 0072 are locked.
--  * wa_stop_hash: a customer's STOP kept as a KEYED HASH only (the owner: "A STOP is kept as a keyed hash only, also for a number not yet held and while the line is off"): the number's hash (the same
--    keyed hash wa_party is found by, WA_PHONE_KEY) or the keyed hash of Meta's username id; when, and whether the words were unsure. No number, no name, no text. Kept for good (no DELETE grant): a STOP is
--    final for templates (the owner, round 4.3). A number's row (wa_party) is now deleted 90 days after its last message unless it is linked to a customer contact; its STOP stays here.
--    Existing stops of numbers held now are copied in (the number's hash is already on its row); a stop of a username-only number is written by the purge before its row goes (the hash needs the key).
--  * wa_party.last_message_at: the number's last message, in or out, from which its 90 days run (filled from what is held now).
--  * whatsapp_identity.updates_asked_at: when the update questions were asked for this link (right after linking; a link made before round 5.0 is asked once on its next message: it starts empty).
--  * The WhatsApp updates become ask-once choices (decision 51; the owner: "The per-kind alert switches become per-user switches"): each row of whatsapp_alert_pref is copied into user_choice as
--    wa_alert_<kind> = on/off, with its time (the four approval kinds keyed by what happens, as packages/kernel/src/choices.ts WA_ALERT_KINDS: no choice key names approving). From now on nothing reads or writes whatsapp_alert_pref; it is NOT dropped here (nothing is deleted by this migration: dropping it is listed for later).
--  * Every WhatsApp line is switched OFF (the owner: "Neither line can be switched on until the sign-off fix above has passed"): a line that was on before the gate existed would otherwise stay on. Each
--    line switched off gets an audit entry. The lines shipped off anyway (N3); the Admin switches them on again once the gate passes (apps/api/src/modules/whatsapp/signoff-gate.ts).
-- Rows of EVERY company are touched: company by company (company_directory has no row-level security), as migrations 0038, 0050 and 0062 do.

CREATE TABLE wa_stop_hash (
  tenant_id    uuid NOT NULL REFERENCES company (id),
  key_hash     text NOT NULL CHECK (length(key_hash) = 64),
  stopped_at   timestamptz NOT NULL,
  unsure       boolean NOT NULL DEFAULT false,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key_hash)
);
SELECT app_enable_tenant_rls('wa_stop_hash');
GRANT SELECT, INSERT, UPDATE ON wa_stop_hash TO spot_app;

ALTER TABLE wa_party ADD COLUMN last_message_at timestamptz;
ALTER TABLE whatsapp_identity ADD COLUMN updates_asked_at timestamptz;

DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO user_choice (tenant_id, user_id, key, value, answered_at)
    SELECT p.tenant_id, p.user_id,
           CASE p.kind WHEN 'approval_decided' THEN 'wa_alert_manager_decided' WHEN 'approval_withdrawn' THEN 'wa_alert_request_withdrawn' WHEN 'approval_needed' THEN 'wa_alert_request_to_decide'
                       WHEN 'approval_reminder' THEN 'wa_alert_request_still_waiting' ELSE 'wa_alert_' || p.kind END,
           CASE WHEN p.enabled THEN 'on' ELSE 'off' END, p.updated_at
      FROM whatsapp_alert_pref p
     WHERE p.kind IN ('rfq_new', 'rfq_unclaimed', 'mail_on_rfq', 'partner_replied', 'customer_answered', 'review_open', 'draft_ready', 'chase_exhausted', 'mail_unhandled', 'approval_decided',
                      'approval_withdrawn', 'colleague_answered', 'lcl_digest_ready', 'approval_needed', 'approval_reminder')
    ON CONFLICT (tenant_id, user_id, key) DO NOTHING;
    INSERT INTO wa_stop_hash (tenant_id, key_hash, stopped_at, unsure)
    SELECT p.tenant_id, p.number_hmac, p.stopped_at, p.stop_unsure FROM wa_party p WHERE p.stopped_at IS NOT NULL AND p.number_hmac IS NOT NULL
    ON CONFLICT (tenant_id, key_hash) DO UPDATE SET stopped_at = greatest(wa_stop_hash.stopped_at, EXCLUDED.stopped_at), unsure = wa_stop_hash.unsure AND EXCLUDED.unsure;
    UPDATE wa_party p SET last_message_at = greatest(p.last_inbound_at, (SELECT max(m.at) FROM wa_message m WHERE m.party_id = p.id AND m.tenant_id = p.tenant_id));
    INSERT INTO audit_entry (tenant_id, actor, action, entity, entity_id, data)
    SELECT c.tenant_id, 'system:migration', 'whatsapp.line_changed', 'whatsapp_connection', c.id::text, jsonb_build_object('line', c.purpose, 'enabled', false, 'reason', 'round 5.0: no line is on until the sign-off fix has passed (the owner, 9 Dec 2026)')
      FROM whatsapp_connection c WHERE c.enabled;
    UPDATE whatsapp_connection SET enabled = false, updated_at = now() WHERE enabled;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

COMMENT ON TABLE wa_stop_hash IS 'A customer''s STOP on the WhatsApp customer line, kept as a keyed hash of the number (or of Meta''s username id) only: no number, no name. Kept for good; every template check reads it.';
COMMENT ON COLUMN wa_stop_hash.tenant_id IS 'The company this row belongs to; every query is limited to it (row-level security).';
COMMENT ON COLUMN wa_stop_hash.key_hash IS 'A keyed hash of the number (or of Meta''s username id) that sent STOP; the number itself is not kept here. [personal data]';
COMMENT ON COLUMN wa_stop_hash.stopped_at IS 'When the customer asked to stop (the latest STOP): no template is sent to that number after it (UTC).';
COMMENT ON COLUMN wa_stop_hash.unsure IS 'The stop was applied although the words were not certain.';
COMMENT ON COLUMN wa_stop_hash.recorded_at IS 'When MARSA first recorded a STOP from this number (UTC).';
COMMENT ON COLUMN wa_party.last_message_at IS 'When the last message to or from this number was written: the number is deleted 90 days after it unless a person linked it to a customer contact (UTC).';
COMMENT ON COLUMN whatsapp_identity.updates_asked_at IS 'When the questions about the WhatsApp updates were asked for this link (once; empty for a link made before they existed, which is asked on its next message) (UTC).';
COMMENT ON TABLE whatsapp_alert_pref IS 'Retired in round 5.0 (migration 0073): the WhatsApp updates are ask-once choices in user_choice (keys wa_alert_...). Its rows were copied there; nothing reads or writes it.';
