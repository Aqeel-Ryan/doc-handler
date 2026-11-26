-- 0109_document_followups: ADDITIVE.
-- * followup_setting: one row per company: when to chase (first after N working days, then every N, at most N, then escalate), the weekend, the customer's
--   business hours window and the company time zone. Defaults: 2 / 2 / 3, Friday + Saturday, 09:00-17:00, Asia/Qatar.
-- * public_holiday: dates the Owner enters (name + day). Starts empty; no external feed.
-- * client.timezone: the customer's time zone (empty = the company's).
-- * doc_checklist_template: which documents a job of a mode / direction / service starts with. Owner-editable; with none, the company's enabled "expected document" rules
--   decide, and with none of those the checklist starts empty. Nothing is invented.
-- * job_document_item: the job's checklist (status, who and when it was requested, the promise and the words it came from, the document that arrived, the next reminder).
-- * job_followup: the job-level state of chasing (a hold, stopped, cut-off task raised).
-- * document_also: "this file also holds a <type>" (one PDF holding several documents).
-- * job_message.kind gains 'doc_followup' (a reminder listing only the documents still missing).
-- Rollback: packages/db/rollback/0109_document_followups.down.sql.
CREATE TABLE followup_setting (
  tenant_id         uuid PRIMARY KEY REFERENCES tenant (id),
  first_after_days  smallint NOT NULL DEFAULT 2 CHECK (first_after_days BETWEEN 1 AND 30),
  repeat_every_days smallint NOT NULL DEFAULT 2 CHECK (repeat_every_days BETWEEN 1 AND 30),
  max_followups     smallint NOT NULL DEFAULT 3 CHECK (max_followups BETWEEN 1 AND 10),
  weekend_days      smallint[] NOT NULL DEFAULT '{5,6}',
  business_start    smallint NOT NULL DEFAULT 9 CHECK (business_start BETWEEN 0 AND 23),
  business_end      smallint NOT NULL DEFAULT 17 CHECK (business_end BETWEEN 1 AND 24),
  timezone          text NOT NULL DEFAULT 'Asia/Qatar',
  updated_by        text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (business_end > business_start)
);
SELECT app_enable_tenant_rls('followup_setting');
GRANT SELECT, INSERT, UPDATE ON followup_setting TO marsa_app;

CREATE TABLE public_holiday (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  day        date NOT NULL,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  PRIMARY KEY (tenant_id, day)
);
SELECT app_enable_tenant_rls('public_holiday');
GRANT SELECT, INSERT, UPDATE, DELETE ON public_holiday TO marsa_app;

ALTER TABLE client ADD COLUMN timezone text;
GRANT UPDATE (timezone) ON client TO marsa_app;

CREATE TABLE doc_checklist_template (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  mode       text,
  direction  text CHECK (direction IS NULL OR direction IN ('import', 'export')),
  service    text,
  doc_types  text[] NOT NULL DEFAULT '{}',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('doc_checklist_template');
GRANT SELECT, INSERT, UPDATE, DELETE ON doc_checklist_template TO marsa_app;

CREATE TABLE job_document_item (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenant (id),
  job_id              uuid NOT NULL,
  doc_type            text NOT NULL,
  status              text NOT NULL DEFAULT 'not_requested' CHECK (status IN ('not_requested', 'requested', 'promised', 'received', 'received_problem', 'not_needed')),
  requested_at        timestamptz,
  requested_to        text[] NOT NULL DEFAULT '{}',
  request_message_id  uuid,
  promised_by         date,
  promise_quote       text,
  promised_noted_at   timestamptz,
  document_id         uuid,
  received_at         timestamptz,
  received_via        text,
  next_followup_at    timestamptz,
  followup_count      smallint NOT NULL DEFAULT 0,
  last_followup_at    timestamptz,
  paused_until        timestamptz,
  paused_reason       text,
  escalated_at        timestamptz,
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id, doc_type),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_document_item');
CREATE INDEX job_document_item_job_idx ON job_document_item (tenant_id, job_id);
CREATE INDEX job_document_item_due_idx ON job_document_item (tenant_id, next_followup_at) WHERE status IN ('requested', 'promised', 'received_problem');
GRANT SELECT, INSERT, UPDATE, DELETE ON job_document_item TO marsa_app;

CREATE TABLE job_followup (
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  job_id           uuid NOT NULL,
  hold_reason      text,
  hold_until       timestamptz,
  hold_by          text,
  stopped_reason   text,
  cutoff_task_for  timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_followup');
GRANT SELECT, INSERT, UPDATE ON job_followup TO marsa_app;

CREATE TABLE document_also (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  document_id  uuid NOT NULL,
  doc_type     text NOT NULL,
  added_by     text NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, document_id, doc_type)
);
SELECT app_enable_tenant_rls('document_also');
GRANT SELECT, INSERT, DELETE ON document_also TO marsa_app;

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request',
  'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup', 'chase', 'handover_intro', 'doc_followup'));
CREATE UNIQUE INDEX job_message_one_followup_uq ON job_message (tenant_id, job_id) WHERE kind = 'doc_followup' AND status IN ('draft', 'sending');
