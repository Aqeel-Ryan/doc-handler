ALTER TABLE customer_quote DROP COLUMN IF EXISTS duties_currency, DROP COLUMN IF EXISTS vat_estimate, DROP COLUMN IF EXISTS duty_estimate, DROP COLUMN IF EXISTS duties_basis;
DROP TABLE IF EXISTS expected_disbursement;
DROP TABLE IF EXISTS payment_request;
DROP TABLE IF EXISTS job_advance;
ALTER TABLE customs_settings DROP COLUMN IF EXISTS advance_currency, DROP COLUMN IF EXISTS advance_threshold;
DROP TABLE IF EXISTS payment_limit;
