-- 0031: Accounts. The customer invoice built from a job's receivable charges, the payments received against it, and what has been
-- settled on the payable side (supplier invoice references, supplier payments). Credit terms and payment instructions are company settings.
-- The invoice and every reminder are drafts: a person sends them (job_message kinds 'invoice' and 'payment_reminder', added in 0030).
-- Rollback: packages/db/rollback/0031_accounts.down.sql.

ALTER TABLE company_setting
  ADD COLUMN credit_days           int  NOT NULL DEFAULT 30 CHECK (credit_days BETWEEN 0 AND 365),
  ADD COLUMN payment_instructions  text;

ALTER TABLE job_charge
  ADD COLUMN supplier_invoice_ref  text,
  ADD COLUMN settled_at            timestamptz,
  ADD COLUMN settled_ref           text;

CREATE TABLE customer_invoice (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  job_id        uuid NOT NULL,
  invoice_no    text NOT NULL,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  currency      char(3) NOT NULL,
  lines         jsonb NOT NULL DEFAULT '[]',
  total         numeric NOT NULL CHECK (total > 0),
  issued_at     timestamptz,
  due_date      date,
  paid_amount   numeric NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  paid_at       timestamptz,
  message_id    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, invoice_no),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('customer_invoice');
-- One live invoice per job: a draft or an issued one. Rebuilding replaces the draft.
CREATE UNIQUE INDEX customer_invoice_live_uq ON customer_invoice (tenant_id, job_id) WHERE status IN ('draft', 'issued');
GRANT SELECT, INSERT, UPDATE ON customer_invoice TO marsa_app;

CREATE TABLE invoice_payment (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  invoice_id   uuid NOT NULL REFERENCES customer_invoice (id),
  amount       numeric NOT NULL CHECK (amount > 0),
  received_on  date NOT NULL,
  reference    text,
  recorded_by  text NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('invoice_payment');
GRANT SELECT, INSERT ON invoice_payment TO marsa_app;
