-- 0011_outbound: messages sent through MARSA. A person prepares a message, sees exactly what will be sent,
-- and presses Send; the server sends exactly that (content hash), once (idempotency key), and records it.
-- MARSA never sends by itself: nothing schedules into this table.
-- Rollback: packages/db/rollback/0011_outbound.down.sql (deletes the record of sent messages).
CREATE TABLE outbound_message (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenant (id),
  shipment_id           uuid NOT NULL,
  finding_id            uuid,
  mailbox_id            uuid NOT NULL,
  created_by            text NOT NULL,              -- user:<id>; services can never send
  idempotency_key       text NOT NULL,
  status                text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'sending', 'sent', 'failed')),
  from_addr             text NOT NULL,
  to_addrs              text[] NOT NULL,
  cc_addrs              text[] NOT NULL DEFAULT '{}',
  subject               text NOT NULL,
  body                  text NOT NULL,
  content_hash          char(64) NOT NULL,          -- of exactly what the person saw on the confirm screen
  new_recipients        text[] NOT NULL DEFAULT '{}',
  sandbox               boolean NOT NULL,
  delivered_to          text[] NOT NULL,            -- after Sandbox redirection
  delivered_subject     text NOT NULL,
  prepared_at           timestamptz NOT NULL DEFAULT now(),
  sent_at               timestamptz,
  provider_message_id   text,
  thread_id             text,
  rfc_message_id        text,
  rfc_message_id_hash   char(64),
  error                 text,
  replied_at            timestamptz,
  reply_message_id_hash char(64),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id),
  FOREIGN KEY (tenant_id, mailbox_id) REFERENCES mailbox (tenant_id, id)
);
SELECT app_enable_tenant_rls('outbound_message');
SELECT app_enable_visibility('outbound_message', 'app_shipment_visible(shipment_id)');
CREATE INDEX outbound_message_reply_idx ON outbound_message (tenant_id, rfc_message_id_hash);
CREATE INDEX outbound_message_thread_idx ON outbound_message (tenant_id, thread_id);
CREATE INDEX outbound_message_rate_idx ON outbound_message (mailbox_id, sent_at) WHERE status = 'sent';
GRANT SELECT, INSERT, UPDATE ON outbound_message TO marsa_app;
