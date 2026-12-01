-- Phase 9: billing and metering, with plans and limits as DATA. No price is invented: every price column is NULL until the owner supplies it (docs/END-CHECKLIST.md F13), and a NULL price
-- shows as "price not on file" on a usage page and on a manual invoice. The only plan seeded is the technical TRIAL (3 days after email confirmation, 25 requests, no card, no price): the
-- numbers are the owner's.
-- * plan / plan_module: what a plan includes (requests, users, mailboxes, modules) and what an extra costs. Global, maintained by the platform operator.
-- * tenant_plan: the company's plan, its billing day, its trial window and any add-on modules. A company with NO row is unmetered (usage is recorded, nothing is limited or billed).
-- * usage_request: one row per inbound email or chat message MARSA was asked to process, once (dedupe_key), counted or not, with the reason. docs/guides/billing.md defines a request.
-- * billing_invoice: MANUAL invoice mode (a draft the operator reviews, issues and marks paid). A payment provider sits behind an interface; none is configured.
-- * trial_erasure: that a trial company's data was erased and the confirmation email sent (no address is kept).
-- Rollback: packages/db/rollback/0086_billing.down.sql.

CREATE TABLE plan (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{1,30}$'),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  kind               text NOT NULL DEFAULT 'paid' CHECK (kind IN ('trial', 'paid', 'internal')),
  currency           char(3),
  base_price         numeric CHECK (base_price IS NULL OR base_price >= 0),
  included_requests  integer NOT NULL CHECK (included_requests >= 0),
  overage_unit_price numeric CHECK (overage_unit_price IS NULL OR overage_unit_price >= 0),
  overage_policy     text NOT NULL DEFAULT 'bill' CHECK (overage_policy IN ('bill', 'block')),
  max_users          integer CHECK (max_users IS NULL OR max_users >= 1),
  max_mailboxes      integer CHECK (max_mailboxes IS NULL OR max_mailboxes >= 0),
  trial_days         integer CHECK (trial_days IS NULL OR trial_days >= 1),
  active             boolean NOT NULL DEFAULT true,
  note               text,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((base_price IS NULL AND overage_unit_price IS NULL) OR currency IS NOT NULL)
);
GRANT SELECT, INSERT, UPDATE ON plan TO marsa_app;

CREATE TABLE plan_module (
  plan_id     uuid NOT NULL REFERENCES plan (id) ON DELETE CASCADE,
  module      text NOT NULL CHECK (module IN ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights')),
  included    boolean NOT NULL DEFAULT true,
  addon_price numeric CHECK (addon_price IS NULL OR addon_price >= 0),
  PRIMARY KEY (plan_id, module)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_module TO marsa_app;

CREATE TABLE tenant_plan (
  tenant_id     uuid PRIMARY KEY REFERENCES tenant (id),
  plan_id       uuid NOT NULL REFERENCES plan (id),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('trial', 'active', 'past_due', 'cancelled')),
  period_anchor date NOT NULL DEFAULT current_date,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  trial_request_limit integer CHECK (trial_request_limit IS NULL OR trial_request_limit >= 0),
  extra_modules text[] NOT NULL DEFAULT '{}',
  note          text,
  changed_by    text NOT NULL DEFAULT 'system',
  changed_at    timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('tenant_plan');
GRANT SELECT, INSERT, UPDATE ON tenant_plan TO marsa_app;

CREATE TABLE usage_request (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  dedupe_key  text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('email', 'chat', 'drop', 'forward')),
  counted     boolean NOT NULL,
  reason      text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, dedupe_key)
);
SELECT app_enable_tenant_rls('usage_request');
CREATE INDEX usage_request_period_idx ON usage_request (tenant_id, at);
-- a request that was HELD (not read) is let through later, when the cap allows: only then may its row change
GRANT SELECT, INSERT, UPDATE (counted, reason) ON usage_request TO marsa_app;

CREATE TABLE billing_invoice (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  number       text NOT NULL,
  period_start date NOT NULL,
  period_end   date NOT NULL,
  currency     char(3),
  lines        jsonb NOT NULL,
  subtotal     numeric,
  incomplete   boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  issued_at    timestamptz,
  paid_at      timestamptz,
  provider     text NOT NULL DEFAULT 'manual',
  provider_ref text,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, period_start, period_end)
);
SELECT app_enable_tenant_rls('billing_invoice');
GRANT SELECT, INSERT, UPDATE (status, issued_at, paid_at, provider_ref, lines, subtotal, incomplete) ON billing_invoice TO marsa_app;

CREATE TABLE trial_erasure (
  tenant_id            uuid PRIMARY KEY,
  erased_at            timestamptz NOT NULL DEFAULT now(),
  confirmation_sent_at timestamptz,
  confirmation_error   text
);
GRANT SELECT, INSERT, UPDATE ON trial_erasure TO marsa_app;

-- The technical trial plan. The numbers (3 days from email confirmation, 25 requests, no card) are the owner's; there is no price. Every module is on during the trial.
INSERT INTO plan (code, name, kind, included_requests, overage_policy, max_users, max_mailboxes, trial_days, created_by, note)
VALUES ('trial', 'Trial', 'trial', 25, 'block', 1, 1, 3, 'system:migration 0086', '3 days after email confirmation, 25 requests, no card (the owner''s numbers). One user and one mailbox, so the trial data is visible to the trial user alone (assumption, to be confirmed).');
-- And the INTERNAL plan, for the owner's own and demo companies: every module, no limits, never held, never invoiced. No numbers, no price.
INSERT INTO plan (code, name, kind, included_requests, overage_policy, created_by, note)
VALUES ('internal', 'Internal', 'internal', 0, 'bill', 'system:migration 0086', 'For the platform owner''s own companies and demos: all modules, no limits, not metered against a cap, not invoiced.');
INSERT INTO plan_module (plan_id, module) SELECT p.id, m FROM plan p, unnest(ARRAY['inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights']) AS m WHERE p.code IN ('trial', 'internal');
