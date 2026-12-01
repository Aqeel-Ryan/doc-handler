-- 0083_phase8: additive (new tables; two CHECKs widened). Nothing dropped or changed.
-- * purchase_invoice / purchase_invoice_line: suppliers' invoices (carrier, terminal, haulier, warehouse), matched to a job by reference and compared line by line with what was
--   agreed (the job's payable charges and the build of the chosen quote). Differences become problems (tasks). Posting to the job's ledger passes the ApprovalGate.
-- * user_task: a task for a person (made by a person or by Alex on their behalf); shown in Tasks.
-- * alex_message: what was asked of Alex, the fixed tool it used, and the records it cited (no free SQL, run as the person).
-- * custom_field / custom_value, saved_view, scheduled_report, report_snapshot, alert_rule, notification_template: configuration a tenant admin approved (Build with Alex).
-- * config_change: a proposed configuration (plan, preview, price impact) waiting for a tenant admin; change_request: anything that would need code, logged, never executed.
-- * plan_limit: what a plan includes and costs per extra unit (operator-maintained; empty means "no price on file").
-- * approval.kind gains 'purchase_invoice_post' and 'config_change'; user_alert gains 'rule_alert' and 'report_ready'.
-- Rollback: packages/db/rollback/0083_phase8.down.sql.

CREATE TABLE purchase_invoice (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  supplier_kind text NOT NULL CHECK (supplier_kind IN ('carrier', 'terminal', 'haulier', 'warehouse', 'agent', 'other')),
  supplier_name text NOT NULL CHECK (length(btrim(supplier_name)) BETWEEN 2 AND 200),
  partner_id    uuid,
  invoice_no    text NOT NULL CHECK (length(btrim(invoice_no)) BETWEEN 1 AND 80),
  invoice_date  date,
  currency      char(3) NOT NULL,
  total         numeric NOT NULL CHECK (total >= 0),
  refs          jsonb NOT NULL DEFAULT '{}',
  job_id        uuid,
  match_status  text NOT NULL DEFAULT 'unmatched' CHECK (match_status IN ('matched', 'unmatched', 'ambiguous')),
  match_note    text,
  status        text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'checked', 'posted', 'rejected')),
  checked_at    timestamptz,
  posted_at     timestamptz,
  posted_by     text,
  source        text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv', 'document')),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('purchase_invoice');
CREATE UNIQUE INDEX purchase_invoice_supplier_no_uq ON purchase_invoice (tenant_id, lower(btrim(supplier_name)), lower(btrim(invoice_no))) WHERE status <> 'rejected';
GRANT SELECT, INSERT, UPDATE (job_id, match_status, match_note, status, checked_at, posted_at, posted_by) ON purchase_invoice TO marsa_app;

CREATE TABLE purchase_invoice_line (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenant (id),
  invoice_id      uuid NOT NULL,
  line_no         integer NOT NULL,
  description     text NOT NULL,
  category        text NOT NULL CHECK (category IN ('freight', 'origin', 'destination', 'haulage', 'storage', 'demurrage', 'handling', 'duty', 'tax', 'other')),
  amount          numeric NOT NULL,
  currency        char(3) NOT NULL,
  tax_amount      numeric NOT NULL DEFAULT 0,
  expected_amount numeric,
  expected_currency char(3),
  expected_source text,
  charge_id       uuid,
  result          text CHECK (result IN ('ok', 'over', 'under', 'unexpected', 'at_cost', 'not_compared')),
  diff            numeric,
  note            text,
  decision        text CHECK (decision IN ('accept', 'dispute')),
  decided_by      text,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES purchase_invoice (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (invoice_id, line_no)
);
SELECT app_enable_tenant_rls('purchase_invoice_line');
GRANT SELECT, INSERT, UPDATE (expected_amount, expected_currency, expected_source, charge_id, result, diff, note, decision, decided_by) ON purchase_invoice_line TO marsa_app;

CREATE TABLE user_task (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  user_id     uuid NOT NULL,
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 300),
  detail      text CHECK (detail IS NULL OR length(detail) <= 2000),
  due_on      date,
  link        text CHECK (link IS NULL OR link ~ '^/'),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz
);
SELECT app_enable_tenant_rls('user_task');
GRANT SELECT, INSERT, UPDATE (status, done_at) ON user_task TO marsa_app;

CREATE TABLE alex_message (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  user_id     uuid NOT NULL,
  question    text NOT NULL CHECK (length(question) <= 2000),
  tool        text NOT NULL,
  args        jsonb NOT NULL DEFAULT '{}',
  answer      text NOT NULL,
  citations   jsonb NOT NULL DEFAULT '[]',
  created_at  timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('alex_message');
GRANT SELECT, INSERT ON alex_message TO marsa_app;

CREATE TABLE custom_field (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  entity      text NOT NULL CHECK (entity IN ('job', 'shipment', 'booking')),
  key         text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  label_en    text NOT NULL,
  label_ar    text,
  type        text NOT NULL CHECK (type IN ('text', 'number', 'date', 'choice')),
  choices     text[] NOT NULL DEFAULT '{}',
  active      boolean NOT NULL DEFAULT true,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entity, key),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('custom_field');
GRANT SELECT, INSERT, UPDATE (active, label_en, label_ar, choices) ON custom_field TO marsa_app;

CREATE TABLE custom_value (
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  field_id    uuid NOT NULL,
  entity_id   uuid NOT NULL,
  value       text,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, field_id, entity_id),
  FOREIGN KEY (tenant_id, field_id) REFERENCES custom_field (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('custom_value');
GRANT SELECT, INSERT, UPDATE (value, updated_by, updated_at) ON custom_value TO marsa_app;

CREATE TABLE saved_view (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  owner_user_id uuid,
  page        text NOT NULL CHECK (page IN ('jobs', 'shipments', 'bookings', 'quotes_archive', 'tasks')),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  filters     jsonb NOT NULL DEFAULT '{}',
  columns     text[] NOT NULL DEFAULT '{}',
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('saved_view');
GRANT SELECT, INSERT, DELETE ON saved_view TO marsa_app;

CREATE TABLE scheduled_report (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  report      text NOT NULL,
  cadence     text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  recipients  uuid[] NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  last_run_at timestamptz,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('scheduled_report');
GRANT SELECT, INSERT, UPDATE (active, last_run_at) ON scheduled_report TO marsa_app;

CREATE TABLE report_snapshot (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  report      text NOT NULL,
  for_user    uuid NOT NULL,
  data        jsonb NOT NULL,
  made_at     timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('report_snapshot');
GRANT SELECT, INSERT ON report_snapshot TO marsa_app;

CREATE TABLE alert_rule (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  kind        text NOT NULL CHECK (kind IN ('job_idle', 'quote_unanswered', 'receivable_overdue', 'shipment_no_documents')),
  threshold_days integer NOT NULL CHECK (threshold_days BETWEEN 1 AND 365),
  department  text,
  recipients  uuid[] NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('alert_rule');
GRANT SELECT, INSERT, UPDATE (active) ON alert_rule TO marsa_app;

CREATE TABLE notification_template (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  key         text NOT NULL CHECK (key IN ('status_update', 'quote_followup', 'payment_reminder', 'document_request')),
  lang        text NOT NULL CHECK (lang IN ('en', 'ar')),
  subject     text NOT NULL CHECK (length(subject) <= 300),
  body        text NOT NULL CHECK (length(body) <= 5000),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key, lang)
);
SELECT app_enable_tenant_rls('notification_template');
GRANT SELECT, INSERT, UPDATE (subject, body, created_by, created_at) ON notification_template TO marsa_app;

CREATE TABLE config_change (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  kind        text NOT NULL CHECK (kind IN ('custom_field', 'saved_view', 'scheduled_report', 'alert_rule', 'notification_template')),
  request     text NOT NULL CHECK (length(request) <= 2000),
  payload     jsonb NOT NULL,
  preview     jsonb NOT NULL,
  impact      jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'applied', 'rejected')),
  requested_by text NOT NULL,
  decided_by  text,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('config_change');
GRANT SELECT, INSERT, UPDATE (status, decided_by, decided_at) ON config_change TO marsa_app;

CREATE TABLE change_request (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  request     text NOT NULL CHECK (length(request) <= 2000),
  why_code    text NOT NULL,
  status      text NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'reviewed', 'closed')),
  requested_by text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('change_request');
GRANT SELECT, INSERT ON change_request TO marsa_app;

CREATE TABLE plan_limit (
  key         text PRIMARY KEY CHECK (key IN ('custom_field', 'saved_view', 'scheduled_report', 'alert_rule', 'notification_template')),
  included    integer NOT NULL CHECK (included >= 0),
  unit_price  numeric CHECK (unit_price IS NULL OR unit_price >= 0),
  currency    char(3),
  note        text
);
GRANT SELECT ON plan_limit TO marsa_app;

ALTER TABLE approval DROP CONSTRAINT approval_kind_check;
ALTER TABLE approval ADD CONSTRAINT approval_kind_check CHECK (kind IN ('email', 'job_message', 'whatsapp_external', 'telegram_external', 'customer_notification', 'tms_push', 'customs_filing', 'port_prenotification', 'purchase_invoice_post', 'config_change'));
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due', 'rate_expiring', 'rule_alert', 'report_ready'));
