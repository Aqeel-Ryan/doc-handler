-- Alert delivery (Pre-Phase 9), INTERNAL ONLY: approved alert rules, scheduled reports, task assignments, customs holds, ETA changes, sanctions hits and drafts waiting can go to a PERSON'S OWN
-- linked Telegram chat and/or their own verified email address, by that person's own preference (opt-in, off by default), plus a daily digest. Never to a customer or any outside party.
-- * notice_pref: per person: channels on, which kinds, language, daily digest and its local hour.
-- * notice_delivery: every message queued to a person's channel, once per alert and channel (dedupe_key), with its outcome.
-- * draft_approval_step: step one of the two-step approval of a drafted customer message from Telegram (the person was SHOWN exactly this text); step two sends it through the normal Send route and ApprovalGate.
-- * user_alert gains 'task_assigned' and 'draft_ready'.
-- Additive. Rollback: packages/db/rollback/0085_notice_delivery.down.sql.

ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due', 'rate_expiring', 'rule_alert', 'report_ready', 'task_assigned', 'draft_ready'));

CREATE TABLE notice_pref (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  user_id      uuid NOT NULL,
  telegram     boolean NOT NULL DEFAULT false,
  email        boolean NOT NULL DEFAULT false,
  kinds        text[] NOT NULL DEFAULT '{}',
  lang         text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'ar')),
  digest       boolean NOT NULL DEFAULT false,
  digest_hour  smallint NOT NULL DEFAULT 8 CHECK (digest_hour BETWEEN 0 AND 23),
  digest_last_on date,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id),
  CHECK (kinds <@ ARRAY['rule_alert', 'report_ready', 'task_assigned', 'customs_hold', 'arrival_moved', 'sanctions_hit', 'draft_ready']::text[])
);
SELECT app_enable_tenant_rls('notice_pref');
GRANT SELECT, INSERT, UPDATE ON notice_pref TO marsa_app;

CREATE TABLE notice_delivery (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  user_id     uuid NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('telegram', 'email')),
  kind        text NOT NULL,
  dedupe_key  text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  buttons     jsonb,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts    integer NOT NULL DEFAULT 0,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  UNIQUE (tenant_id, user_id, channel, dedupe_key),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('notice_delivery');
CREATE INDEX notice_delivery_pending_idx ON notice_delivery (tenant_id, created_at) WHERE status = 'pending';
GRANT SELECT, INSERT, UPDATE (status, attempts, error, sent_at) ON notice_delivery TO marsa_app;

CREATE TABLE draft_approval_step (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  user_id        uuid NOT NULL,
  job_message_id uuid NOT NULL,
  content_hash   text NOT NULL CHECK (length(content_hash) = 64),
  shown_at       timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  outcome        text CHECK (outcome IN ('sent', 'cancelled', 'refused')),
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('draft_approval_step');
CREATE INDEX draft_approval_step_open_idx ON draft_approval_step (tenant_id, user_id, job_message_id) WHERE finished_at IS NULL;
GRANT SELECT, INSERT, UPDATE (finished_at, outcome) ON draft_approval_step TO marsa_app;
