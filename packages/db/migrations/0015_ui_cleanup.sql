-- 0015: UI clean-up. Everything here is additive.
--  * app_user.timezone: the person's own time zone (from their browser), so "today" and the greeting follow it.
--  * app_user.tour_hidden_at: the "New here?" box was closed (saved per person on the server).
--  * shipment.deleted_*: a deleted shipment waits 30 days in "Recently deleted" (still in the database, hidden
--    everywhere: archived_at is set at the same time), then the existing purge removes it.
--  * purge_record.deleted_*: who deleted it, when and why survives the purge, with the summary record.
--  * user_notice: in-app notices (a senior is told that a shipment was deleted), kept until dismissed.
--  * message_draft: a draft saved from the compose form (one per finding and person).
--  * outbound_message.bcc_addrs / attachments: what was shown on the send dialog, recorded with the send.
-- Rollback: packages/db/rollback/0015_ui_cleanup.down.sql
ALTER TABLE app_user ADD COLUMN timezone text;
ALTER TABLE app_user ADD COLUMN tour_hidden_at timestamptz;

ALTER TABLE shipment ADD COLUMN deleted_at timestamptz;
ALTER TABLE shipment ADD COLUMN deleted_by text;
ALTER TABLE shipment ADD COLUMN deleted_by_user uuid;
ALTER TABLE shipment ADD COLUMN deleted_by_role text;
ALTER TABLE shipment ADD COLUMN deletion_reason text;
ALTER TABLE shipment ADD CONSTRAINT shipment_deleted_has_reason CHECK (deleted_at IS NULL OR length(btrim(deletion_reason)) >= 10);

ALTER TABLE purge_record ADD COLUMN deleted_at timestamptz;
ALTER TABLE purge_record ADD COLUMN deleted_by text;
ALTER TABLE purge_record ADD COLUMN deletion_reason text;

CREATE TABLE user_notice (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  user_id      uuid NOT NULL,                      -- who sees it
  kind         text NOT NULL CHECK (kind IN ('shipment_deleted')),
  shipment_id  uuid,                               -- no foreign key: the shipment may be purged later
  data         jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  dismissed_at timestamptz,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
CREATE INDEX user_notice_open ON user_notice (user_id) WHERE dismissed_at IS NULL;
SELECT app_enable_tenant_rls('user_notice');
GRANT SELECT, INSERT, UPDATE ON user_notice TO marsa_app;

CREATE TABLE message_draft (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenant (id),
  finding_id      uuid NOT NULL,
  user_id         uuid NOT NULL,
  mailbox_id      uuid,
  to_addrs        text[] NOT NULL DEFAULT '{}',
  cc_addrs        text[] NOT NULL DEFAULT '{}',
  bcc_addrs       text[] NOT NULL DEFAULT '{}',
  subject         text NOT NULL DEFAULT '',
  body            text NOT NULL DEFAULT '',
  attachment_ids  uuid[] NOT NULL DEFAULT '{}',    -- document ids on the same shipment
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (finding_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('message_draft');
GRANT SELECT, INSERT, UPDATE, DELETE ON message_draft TO marsa_app;

ALTER TABLE outbound_message ADD COLUMN bcc_addrs text[] NOT NULL DEFAULT '{}';
ALTER TABLE outbound_message ADD COLUMN attachments jsonb NOT NULL DEFAULT '[]';   -- [{document_id, filename, size_bytes, sha256}]
