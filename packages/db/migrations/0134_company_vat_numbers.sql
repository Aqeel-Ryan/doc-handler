-- The company's OWN VAT / tax registration numbers, one per country entity. An invoice whose seller's number is one of these is the company's own invoice; any other number on the seller's side makes it
-- a supplier's invoice, whatever its title says. Additive. Rollback: packages/db/rollback/0134_company_vat_numbers.down.sql.
CREATE TABLE company_vat_number (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  country    char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  vat_no     text NOT NULL CHECK (vat_no ~ '^[A-Z0-9]{5,20}$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, country)
);
SELECT app_enable_tenant_rls('company_vat_number');
GRANT SELECT, INSERT, UPDATE, DELETE ON company_vat_number TO marsa_app;
