-- Refuses to roll back when anything a person made or confirmed would be lost: findings and their decisions, confirmed bank details, supplementary invoices, supplier job numbers,
-- drafted requests, details read from invoices, or a profile version built on / used by a declaration. Nothing is deleted then. Run it inside a transaction.
ALTER TABLE country_profile_version NO FORCE ROW LEVEL SECURITY; -- so the checks see every company's rows, not none
ALTER TABLE customer_invoice NO FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_invoice NO FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_invoice_line NO FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_invoice_finding NO FORCE ROW LEVEL SECURITY;
ALTER TABLE job_supplier_ref NO FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_bank NO FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_request_draft NO FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM customer_invoice WHERE supplementary)
     OR EXISTS (SELECT 1 FROM purchase_invoice_finding) OR EXISTS (SELECT 1 FROM job_supplier_ref) OR EXISTS (SELECT 1 FROM supplier_bank) OR EXISTS (SELECT 1 FROM supplier_request_draft)
     OR EXISTS (SELECT 1 FROM purchase_invoice WHERE seller_vat_no IS NOT NULL OR seller_country IS NOT NULL OR stated_total IS NOT NULL OR stated_vat IS NOT NULL OR qr_payload IS NOT NULL OR bank IS NOT NULL OR supplier_key IS NOT NULL)
     OR EXISTS (SELECT 1 FROM purchase_invoice_line WHERE qty IS NOT NULL OR unit_price IS NOT NULL OR basis IS NOT NULL OR vat_percent IS NOT NULL OR government_fee) THEN
    RAISE EXCEPTION 'Cannot roll back 0131: the supplier invoice checks hold data people made or confirmed (findings and their decisions, confirmed bank details, supplementary invoices, supplier job numbers, drafted requests, or details read from invoices). Nothing is deleted.';
  END IF;
  IF EXISTS (SELECT 1 FROM country_profile_version s JOIN country_profile_version later
               ON later.tenant_id = s.tenant_id AND later.country = s.country AND later.region = s.region AND later.version > s.version AND later.created_by <> 'system:migration'
              WHERE s.created_by = 'system:migration' AND s.note = 'VAT number format (migration 0131)') THEN
    RAISE EXCEPTION 'Cannot roll back 0131: a person has edited a country profile after this migration changed it. Nothing is deleted.';
  END IF;
  IF EXISTS (SELECT 1 FROM customs_declaration d JOIN country_profile_version s ON s.id = d.profile_version_id
              WHERE s.created_by = 'system:migration' AND s.note = 'VAT number format (migration 0131)') THEN
    RAISE EXCEPTION 'Cannot roll back 0131: a customs declaration was prepared under the profile version this migration made. Nothing is deleted.';
  END IF;
END $$;
DELETE FROM country_profile_version WHERE created_by = 'system:migration' AND note = 'VAT number format (migration 0131)';
DROP INDEX IF EXISTS customer_invoice_live_uq;
CREATE UNIQUE INDEX customer_invoice_live_uq ON customer_invoice (tenant_id, job_id) WHERE status IN ('draft', 'issued');
ALTER TABLE customer_invoice DROP COLUMN IF EXISTS source_purchase_invoice, DROP COLUMN IF EXISTS supplementary;
DROP TABLE IF EXISTS supplier_request_draft;
DROP TABLE IF EXISTS supplier_bank;
DROP TABLE IF EXISTS job_supplier_ref;
DROP TABLE IF EXISTS purchase_invoice_finding;
ALTER TABLE purchase_invoice_line DROP COLUMN IF EXISTS government_fee, DROP COLUMN IF EXISTS vat_percent, DROP COLUMN IF EXISTS basis, DROP COLUMN IF EXISTS unit_price, DROP COLUMN IF EXISTS qty;
ALTER TABLE purchase_invoice DROP COLUMN IF EXISTS supplier_key, DROP COLUMN IF EXISTS bank, DROP COLUMN IF EXISTS qr_payload, DROP COLUMN IF EXISTS stated_vat, DROP COLUMN IF EXISTS stated_total, DROP COLUMN IF EXISTS seller_country, DROP COLUMN IF EXISTS seller_vat_no;
ALTER TABLE customer_invoice FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_invoice FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_invoice_line FORCE ROW LEVEL SECURITY;
ALTER TABLE country_profile_version FORCE ROW LEVEL SECURITY;
