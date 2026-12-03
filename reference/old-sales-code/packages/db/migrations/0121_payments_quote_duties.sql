-- B4 (payments and quotes): payment requests with approval limits, the Owner's advance threshold, the disbursements a job must have a receipt for before it is invoiced, and the
-- duties and taxes estimate that was quoted to the customer (to compare with what was paid).
-- Additive only. Rollback: packages/db/rollback/0121_payments_quote_duties.down.sql.

CREATE TABLE payment_limit (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  role       text NOT NULL,
  max_amount numeric NOT NULL CHECK (max_amount >= 0),
  currency   char(3) NOT NULL,
  PRIMARY KEY (tenant_id, role)
);
SELECT app_enable_tenant_rls('payment_limit');
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_limit TO marsa_app;

ALTER TABLE customs_settings ADD COLUMN advance_threshold numeric CHECK (advance_threshold IS NULL OR advance_threshold >= 0), ADD COLUMN advance_currency char(3);

-- A customer's advance on a job: payments above the Owner's threshold wait for it.
CREATE TABLE job_advance (
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  job_id      uuid NOT NULL,
  amount      numeric NOT NULL CHECK (amount > 0),
  currency    char(3) NOT NULL,
  reference   text,
  received_on date NOT NULL,
  recorded_by text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_advance');
GRANT SELECT, INSERT ON job_advance TO marsa_app;

CREATE TABLE payment_request (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  job_id         uuid NOT NULL,
  purpose        text NOT NULL CHECK (purpose IN ('duty', 'vat', 'port', 'terminal', 'line', 'other')),
  declaration_no text,
  bill_no        text,
  payment_ref    text,
  payee          text NOT NULL CHECK (length(btrim(payee)) >= 1),
  amount         numeric NOT NULL CHECK (amount > 0),
  currency       char(3) NOT NULL,
  status         text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'paid', 'cancelled')),
  requested_by   text NOT NULL,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  approved_by    text,
  approved_at    timestamptz,
  paid_by        text,
  paid_at        timestamptz,
  receipt_ref    text,
  charge_id      uuid,
  posted_at      timestamptz,
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('payment_request');
GRANT SELECT, INSERT, UPDATE ON payment_request TO marsa_app;

-- What a job of this country and regime must have paid, with an amount and a receipt, before it is invoiced. Empty by default: nothing is expected until the company says so.
CREATE TABLE expected_disbursement (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  country   char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  regime    text NOT NULL DEFAULT 'import',
  purpose   text NOT NULL CHECK (purpose IN ('duty', 'vat', 'port', 'terminal', 'line', 'other')),
  UNIQUE (tenant_id, country, regime, purpose)
);
SELECT app_enable_tenant_rls('expected_disbursement');
GRANT SELECT, INSERT, DELETE ON expected_disbursement TO marsa_app;

ALTER TABLE customer_quote ADD COLUMN duties_basis text CHECK (duties_basis IS NULL OR duties_basis IN ('estimate', 'at_cost')), ADD COLUMN duty_estimate numeric, ADD COLUMN vat_estimate numeric, ADD COLUMN duties_currency char(3);
