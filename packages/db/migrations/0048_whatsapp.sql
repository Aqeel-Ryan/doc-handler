-- 0048_whatsapp: a person's WhatsApp number linked to their MARSA account, one-time link codes, and a seen-message list.
--
-- Looked up by phone number (or by the hash of a code) BEFORE the company is known, so like the sign-in tables these carry no RLS and
-- hold only hashes (codes) or the digits WhatsApp itself sends (wa_id). One number belongs to one person and one person has one number.
-- Rollback: packages/db/rollback/0048_whatsapp.down.sql.

CREATE TABLE whatsapp_link (
  phone            text PRIMARY KEY CHECK (phone ~ '^[0-9]{7,15}$'),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  user_id          uuid NOT NULL REFERENCES app_user (id),
  linked_at        timestamptz NOT NULL DEFAULT now(),
  last_inbound_at  timestamptz,
  UNIQUE (user_id)
);

CREATE TABLE whatsapp_link_code (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash   char(64) NOT NULL UNIQUE,   -- sha256 of the code; the code itself is shown once
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  user_id     uuid NOT NULL REFERENCES app_user (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX whatsapp_link_code_user_idx ON whatsapp_link_code (user_id) WHERE used_at IS NULL;

-- WhatsApp redelivers a webhook until it gets a 200: a message id is handled once.
CREATE TABLE whatsapp_seen (
  wamid        text PRIMARY KEY,
  received_at  timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_link TO marsa_app;
GRANT SELECT, INSERT, UPDATE ON whatsapp_link_code TO marsa_app;
GRANT SELECT, INSERT, DELETE ON whatsapp_seen TO marsa_app;
