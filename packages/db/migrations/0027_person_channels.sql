-- 0027: chat channels for the agent prototype (docs/AGENT-PROTOTYPE.md; D-46). Behind the agent_prototype setting.
-- person_channel: a person's chat address. Only verified, opted-in rows are reachable: this table is the allowlist
-- (staff only; no outside parties on WhatsApp in the prototype). 'whatsapp_sim' rows belong to the development simulator.
-- channel_message: every message in and out, so the simulator can show the conversation and a webhook delivered twice
-- is handled once (provider_message_id is unique per channel kind).
-- channel_registry: lets an inbound webhook, which has no tenant, find the company a number belongs to. Like
-- mailbox_registry it sits outside row-level security, so it holds no address: only a hash of it and the tenant id.
-- Renumber after outlook-connector's migrations when the branches merge (its 0026 to 0031 take these numbers).

CREATE TABLE person_channel (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  user_id          uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('whatsapp', 'whatsapp_sim')),
  address          text NOT NULL CHECK (address ~ '^\+[1-9][0-9]{6,14}$' OR (kind = 'whatsapp_sim' AND address ~ '^sim:')),
  verified_at      timestamptz,
  opted_in_at      timestamptz,
  last_inbound_at  timestamptz,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, address),
  UNIQUE (tenant_id, user_id, kind),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('person_channel');

CREATE TABLE channel_message (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  person_channel_id    uuid NOT NULL,
  kind                 text NOT NULL CHECK (kind IN ('whatsapp', 'whatsapp_sim')),
  direction            text NOT NULL CHECK (direction IN ('in', 'out')),
  provider_message_id  text,                    -- Meta's wamid, or sim:<uuid>; NULL when a send failed
  decision_id          uuid,                    -- the card this message carries (out) or answers (in)
  body                 jsonb NOT NULL,
  status               text NOT NULL CHECK (status IN ('received', 'sent', 'failed')),
  error                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, person_channel_id) REFERENCES person_channel (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, decision_id) REFERENCES agent_decision (tenant_id, id)
);
SELECT app_enable_tenant_rls('channel_message');
CREATE UNIQUE INDEX channel_message_provider_id ON channel_message (tenant_id, kind, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX channel_message_conversation ON channel_message (tenant_id, person_channel_id, created_at);

CREATE TABLE channel_registry (
  kind          text NOT NULL CHECK (kind IN ('whatsapp', 'whatsapp_sim')),
  address_hash  text NOT NULL,                 -- sha256 of the address; one address belongs to one company
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  PRIMARY KEY (kind, address_hash)
);

GRANT SELECT, INSERT, UPDATE ON person_channel TO marsa_app;
GRANT SELECT, INSERT, UPDATE ON channel_message TO marsa_app;
GRANT SELECT, INSERT, UPDATE ON channel_registry TO marsa_app;
