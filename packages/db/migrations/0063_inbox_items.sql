-- 0063_inbox_items: the Inbox module's items, one owner each, and the sorting record.
--
-- An item is a mail that needs a person (an inbound_triage row). It always has exactly one owner (assignee_user_id) until a person closes it:
-- the owner of the mailbox it arrived in, else the company Owner; "Take it" moves it to you; "Hand over" moves it to a person (or to the member of a
-- team with the fewest open items) with an internal note; "Hand back" returns it to whoever handed it over. Closing needs a reason; "Not something
-- MARSA does" needs a category and feeds the monthly unmet-requests report. Every step is an inbox_item_event (the audit trail of the item).
-- * A person handed an item is told in their Alerts (user_alert, kind mail_handed_over).
-- * inbound_mail gets the rule-based intent and priority of every mail (the ledger already has a row per mail).
-- * mail_sort_shadow: when AI sorting runs in shadow mode (company policy), what it would have chosen beside what the rules chose. Changes nothing.
-- * body_text: the text of an item's mail, kept only as the company policy allows (mail_body_storage, 0053). Mail that is not about a shipment is never kept.
-- Rollback: packages/db/rollback/0063_inbox_items.down.sql.

ALTER TABLE inbound_triage
  ADD COLUMN closed_reason text CHECK (closed_reason IN ('handled', 'not_shipment', 'duplicate', 'not_marsa', 'job_opened')),
  ADD COLUMN closed_category text CHECK (closed_category IN ('quotation_elsewhere', 'accounts_or_payment', 'customs_advice', 'hr_or_admin', 'marketing_or_sales_pitch', 'other')),
  ADD COLUMN closed_note text CHECK (closed_note IS NULL OR length(closed_note) <= 500),
  ADD COLUMN handed_from_user_id uuid,
  ADD COLUMN owner_set_at timestamptz,
  ADD COLUMN intent text,
  ADD COLUMN priority text CHECK (priority IN ('urgent', 'normal', 'low')),
  ADD COLUMN body_text text CHECK (body_text IS NULL OR length(body_text) <= 20000),
  ADD FOREIGN KEY (tenant_id, handed_from_user_id) REFERENCES app_user (tenant_id, id),
  ADD CHECK (closed_reason IS NULL OR status <> 'open'),
  ADD CHECK (closed_reason <> 'not_marsa' OR closed_category IS NOT NULL);

-- Every open item gets its one owner now: the owner of the mailbox it arrived in, else the oldest active company Owner.
ALTER TABLE inbound_triage NO FORCE ROW LEVEL SECURITY;
UPDATE inbound_triage t SET assignee_user_id = COALESCE(
    (SELECT mb.user_id FROM mailbox mb WHERE mb.tenant_id = t.tenant_id AND mb.id::text = t.data->>'mailbox_id'),
    (SELECT u.id FROM app_user u WHERE u.tenant_id = t.tenant_id AND u.role = 'owner' AND u.status = 'active' ORDER BY u.created_at LIMIT 1)),
  owner_set_at = now()
WHERE t.status = 'open' AND t.assignee_user_id IS NULL;
ALTER TABLE inbound_triage FORCE ROW LEVEL SECURITY;

ALTER TABLE inbound_triage ADD UNIQUE (tenant_id, id);

CREATE TABLE inbox_item_event (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  item_id     uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('created', 'taken', 'handed_over', 'handed_back', 'closed')),
  by_actor    text NOT NULL,
  to_user_id  uuid,
  note        text CHECK (note IS NULL OR length(note) <= 500),
  data        jsonb NOT NULL DEFAULT '{}',
  at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, item_id) REFERENCES inbound_triage (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('inbox_item_event');
CREATE INDEX inbox_item_event_item ON inbox_item_event (tenant_id, item_id, at);
GRANT SELECT, INSERT ON inbox_item_event TO marsa_app;
GRANT UPDATE ON inbound_triage TO marsa_app;

ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over'));

ALTER TABLE inbound_mail ADD COLUMN intent text, ADD COLUMN priority text CHECK (priority IN ('urgent', 'normal', 'low'));

CREATE TABLE mail_sort_shadow (
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  mail_hash      char(64) NOT NULL,
  rule_intent    text NOT NULL,
  rule_priority  text NOT NULL,
  ai_intent      text,
  ai_priority    text,
  agree_intent   boolean NOT NULL,
  model          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, mail_hash)
);
SELECT app_enable_tenant_rls('mail_sort_shadow');
CREATE INDEX mail_sort_shadow_when ON mail_sort_shadow (tenant_id, created_at DESC);
GRANT SELECT, INSERT ON mail_sort_shadow TO marsa_app;
