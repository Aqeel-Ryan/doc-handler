-- 0035: Telegram as a second chat channel (docs/TELEGRAM-PLAN.md, T2). Nothing here changes what WhatsApp rows may hold.
-- person_channel.address for kind 'telegram' is the numeric Telegram user id (equal to the private chat id), as digits.
-- channel_link_token: a one-time deep-link token (t.me/<bot>?start=<token>) that links a Telegram account to a MARSA user.
-- Like channel_registry it sits outside row-level security, because the tenant is not known when /start arrives: it
-- holds only a hash of the token, the tenant and the user.

-- Drops the one CHECK on table.column whose definition mentions `needle` (the inline checks of 0001, 0032 and 0033 are
-- unnamed, so they are found by what they say rather than by a guessed name).
CREATE FUNCTION pg_temp.drop_check(tbl regclass, needle text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = tbl AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%' || needle || '%' LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', tbl, r.conname);
    n := n + 1;
  END LOOP;
  IF n <> 1 THEN RAISE EXCEPTION 'expected one check on % mentioning %, found %', tbl, needle, n; END IF;
END $$;

SELECT pg_temp.drop_check('person_channel', 'whatsapp_sim''::text])');
ALTER TABLE person_channel ADD CONSTRAINT person_channel_kind_check CHECK (kind IN ('whatsapp', 'whatsapp_sim', 'telegram'));
SELECT pg_temp.drop_check('person_channel', '^sim:');
ALTER TABLE person_channel ADD CONSTRAINT person_channel_address_check CHECK (
  (kind <> 'telegram' AND address ~ '^\+[1-9][0-9]{6,14}$')
  OR (kind = 'whatsapp_sim' AND address ~ '^sim:')
  OR (kind = 'telegram' AND address ~ '^[1-9][0-9]{0,19}$'));

SELECT pg_temp.drop_check('channel_message', 'whatsapp_sim''::text])');
ALTER TABLE channel_message ADD CONSTRAINT channel_message_kind_check CHECK (kind IN ('whatsapp', 'whatsapp_sim', 'telegram'));

SELECT pg_temp.drop_check('channel_registry', 'whatsapp_sim''::text])');
ALTER TABLE channel_registry ADD CONSTRAINT channel_registry_kind_check CHECK (kind IN ('whatsapp', 'whatsapp_sim', 'telegram'));

SELECT pg_temp.drop_check('agent_decision', 'chosen_via');
ALTER TABLE agent_decision ADD CONSTRAINT agent_decision_chosen_via_check CHECK (chosen_via IN ('cockpit', 'whatsapp_sim', 'whatsapp', 'telegram', 'web'));

SELECT pg_temp.drop_check('ingest_envelope', 'manual_upload');
ALTER TABLE ingest_envelope ADD CONSTRAINT ingest_envelope_source_check CHECK (source IN ('manual_upload', 'email', 'whatsapp', 'telegram', 'api'));

CREATE TABLE channel_link_token (
  token_hash  text PRIMARY KEY,                -- sha256 of the token; the token itself is never stored
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  user_id     uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('telegram')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
CREATE INDEX channel_link_token_user ON channel_link_token (tenant_id, user_id);

GRANT SELECT, INSERT, UPDATE ON channel_link_token TO marsa_app;
