-- Supplier invoice checks: arithmetic and VAT per line, the QR of a Saudi e-invoice, the VAT number's format, the supplier's bank details (stored once, never updated by an invoice), a cost that was
-- not billed, the supplier's own job number stored on our job, and a request to the supplier when an invoice matches no job. Additive. Rollback: packages/db/rollback/0131_supplier_invoice_checks.down.sql.
ALTER TABLE purchase_invoice
  ADD COLUMN seller_vat_no text, ADD COLUMN seller_country char(2), ADD COLUMN stated_total numeric, ADD COLUMN stated_vat numeric, ADD COLUMN qr_payload text, ADD COLUMN bank jsonb, ADD COLUMN supplier_key text;
-- supplier_key is the supplier's name in the same normal form as a customer's (customerKey); older rows are read through the name until they are checked again
ALTER TABLE purchase_invoice_line
  ADD COLUMN qty numeric, ADD COLUMN unit_price numeric, ADD COLUMN basis text, ADD COLUMN vat_percent numeric, ADD COLUMN government_fee boolean NOT NULL DEFAULT false;

CREATE TABLE purchase_invoice_finding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  invoice_id uuid NOT NULL REFERENCES purchase_invoice (id) ON DELETE CASCADE,
  rule_id text NOT NULL,
  subject_key text NOT NULL DEFAULT '',
  severity text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'info')),
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  seen jsonb NOT NULL DEFAULT '{}',
  decision text CHECK (decision IN ('accepted', 'overridden')),
  decision_reason text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, rule_id, subject_key),
  CONSTRAINT purchase_invoice_finding_decided CHECK ((decision IS NULL) = (decided_by IS NULL))
);
SELECT app_enable_tenant_rls('purchase_invoice_finding');
GRANT SELECT, INSERT, UPDATE, DELETE ON purchase_invoice_finding TO marsa_app;

CREATE TABLE job_supplier_ref (
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  supplier_key text NOT NULL,
  ref_norm text NOT NULL,
  ref text NOT NULL,
  job_id uuid NOT NULL,
  source_invoice_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, supplier_key, ref_norm),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('job_supplier_ref');
GRANT SELECT, INSERT, UPDATE ON job_supplier_ref TO marsa_app;

CREATE TABLE supplier_bank (
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  supplier_key text NOT NULL,
  supplier_name text NOT NULL,
  holder text, iban text, account text, bank text, swift text,
  confirmed_by text NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, supplier_key)
);
SELECT app_enable_tenant_rls('supplier_bank');
GRANT SELECT, INSERT, UPDATE ON supplier_bank TO marsa_app;

CREATE TABLE supplier_request_draft (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  invoice_id uuid NOT NULL REFERENCES purchase_invoice (id) ON DELETE CASCADE,
  to_addrs text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'cancelled')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_by text,
  sent_at timestamptz
);
CREATE UNIQUE INDEX supplier_request_draft_open_uq ON supplier_request_draft (tenant_id, invoice_id) WHERE status = 'draft';
SELECT app_enable_tenant_rls('supplier_request_draft');
GRANT SELECT, INSERT, UPDATE ON supplier_request_draft TO marsa_app;

-- a supplementary invoice (a cost found after the customer was invoiced) sits beside the job's one live invoice
ALTER TABLE customer_invoice ADD COLUMN supplementary boolean NOT NULL DEFAULT false, ADD COLUMN source_purchase_invoice uuid;
DROP INDEX customer_invoice_live_uq;
CREATE UNIQUE INDEX customer_invoice_live_uq ON customer_invoice (tenant_id, job_id) WHERE status IN ('draft', 'issued') AND NOT supplementary;

-- the VAT number format of a country is a field of its profile; the Saudi one (15 digits, starting and ending with 3) goes into each company's latest Saudi profile as a new version
INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by)
SELECT l.tenant_id, l.country, l.region, l.version + 1,
       l.fields || jsonb_build_object('vat_number_pattern', jsonb_build_object('value', '^3[0-9]{13}3$', 'source', 'ZATCA VAT registration number format: 15 digits, starting and ending with 3; to be confirmed with the authority', 'as_of', '2026-11-29')),
       'VAT number format (migration 0131)', 'system:migration'
  FROM country_profile_version l
 WHERE l.country = 'SA' AND l.region = ''
   AND l.version = (SELECT max(v.version) FROM country_profile_version v WHERE v.tenant_id = l.tenant_id AND v.country = l.country AND v.region = l.region)
   AND NOT (l.fields ? 'vat_number_pattern');
