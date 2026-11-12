-- 0029: the customs declaration worksheet of a job, and the job's charges ledger.
--
-- MARSA never files a declaration (SPEC C1): the worksheet is assembled from the shipment file and the HS code, checked for what is
-- still missing, and a person files it in the customs system and records the declaration number, inspections, duty paid and release here.
-- job_charge is the money of a job, in and out: Sales' freight, Customs' duty, Transport's haulage, and (migration 0031) what Accounts invoices.
-- Rollback: packages/db/rollback/0029_customs_declaration.down.sql.

CREATE TABLE customs_declaration (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  job_id           uuid NOT NULL,
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'submitted', 'inspection', 'duty_paid', 'released')),
  data             jsonb NOT NULL DEFAULT '{}',
  missing          text[] NOT NULL DEFAULT '{}',
  warnings         text[] NOT NULL DEFAULT '{}',
  declaration_no   text,
  submitted_at     timestamptz,
  submitted_by     text,
  inspection_note  text,
  duty_amount      numeric CHECK (duty_amount IS NULL OR duty_amount >= 0),
  duty_currency    char(3),
  receipt_ref      text,
  duty_paid_at     timestamptz,
  released_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('customs_declaration');
GRANT SELECT, INSERT, UPDATE ON customs_declaration TO marsa_app;

CREATE TABLE job_charge (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  job_id        uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('freight', 'duty', 'transport', 'handling', 'other')),
  direction     text NOT NULL CHECK (direction IN ('receivable', 'payable')),
  description   text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 300),
  counterparty  text,
  amount        numeric NOT NULL CHECK (amount > 0),
  currency      char(3) NOT NULL,
  source_dept   text NOT NULL CHECK (source_dept IN ('sales', 'operations', 'customs', 'transport', 'accounts')),
  -- Makes recording the same thing twice harmless: 'customer_quote:<id>', 'duty:<job>', 'haulage:<order>'.
  source_ref    text,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_charge');
CREATE UNIQUE INDEX job_charge_source_uq ON job_charge (tenant_id, job_id, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX job_charge_job_idx ON job_charge (tenant_id, job_id);
GRANT SELECT, INSERT, UPDATE ON job_charge TO marsa_app;
