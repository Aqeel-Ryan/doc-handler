-- 0034: files forwarded to the chat bot (docs/WHATSAPP-PLAN.md CH4; docs/WHATSAPP-USE-CASES.md must have 2).
-- chat_intake: one row per forwarded document or photo, from the moment it arrives until it is filed on a shipment
-- (state 'filed'), left for the web's unfiled list ('unfiled'), or refused ('rejected'). 'held' means waiting for
-- the person to say which shipment.
--
-- No file content sits in Postgres. The bytes live in object storage (written first, with an ingest_envelope row,
-- source 'whatsapp'); this row holds only the object key, its version and the SHA-256, plus what WhatsApp said about
-- the file (name, type, caption).
--
-- batch_key groups the files one person forwards close together (within 60 seconds), so the chat acknowledges a
-- batch once and files it on one shipment. provider_message_id is the inbound message (Meta's wamid, or sim:<uuid>):
-- a webhook delivered twice holds the file once.
--
-- Retention: a filed row goes with its shipment and document when they are purged (ON DELETE CASCADE); an envelope
-- that is purged only clears envelope_id.

CREATE TABLE chat_intake (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  person_channel_id    uuid NOT NULL,
  provider_message_id  text NOT NULL,
  envelope_id          uuid,
  object_key           text NOT NULL,
  object_version_id    text,
  filename             text,
  mime_type            text,
  size_bytes           bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  content_sha256       text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  caption              text,
  batch_key            text NOT NULL,
  state                text NOT NULL DEFAULT 'held' CHECK (state IN ('held', 'filed', 'unfiled', 'rejected')),
  reject_reason        text,
  shipment_id          uuid,
  document_id          uuid,
  filed_by             text,
  filed_at             timestamptz,
  received_at          timestamptz NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, person_channel_id, provider_message_id),
  CHECK (state <> 'filed' OR (shipment_id IS NOT NULL AND document_id IS NOT NULL AND filed_at IS NOT NULL)),
  CHECK (state <> 'rejected' OR reject_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, person_channel_id) REFERENCES person_channel (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, envelope_id) REFERENCES ingest_envelope (tenant_id, id) ON DELETE SET NULL (envelope_id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, document_id) REFERENCES document (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('chat_intake');
-- The web's unfiled list, newest first; and one person's current batch.
CREATE INDEX chat_intake_state ON chat_intake (tenant_id, state, received_at DESC);
CREATE INDEX chat_intake_batch ON chat_intake (tenant_id, person_channel_id, batch_key);
CREATE INDEX chat_intake_sha ON chat_intake (tenant_id, person_channel_id, content_sha256);

GRANT SELECT, INSERT, UPDATE ON chat_intake TO marsa_app;
