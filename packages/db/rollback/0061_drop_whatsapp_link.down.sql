-- Recreates what 0061 dropped, empty. (Rows are not restored.)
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
