-- Refuses to roll back while any company has entered its own VAT numbers (a person made them). Nothing is deleted then. Run it inside a transaction.
ALTER TABLE company_vat_number NO FORCE ROW LEVEL SECURITY;
DO $$
DECLARE k bigint;
BEGIN
  SELECT count(*) INTO k FROM company_vat_number;
  IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0134: company_vat_number holds % row(s) that people made. Nothing is deleted. Export and remove them deliberately if you really mean to.', k; END IF;
END $$;
DROP TABLE IF EXISTS company_vat_number;
