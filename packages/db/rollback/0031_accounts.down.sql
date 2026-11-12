-- Rollback of 0031: deletes invoices and payments, and the settlement fields on charges.
DROP TABLE invoice_payment;
DROP TABLE customer_invoice;
ALTER TABLE job_charge DROP COLUMN settled_ref, DROP COLUMN settled_at, DROP COLUMN supplier_invoice_ref;
ALTER TABLE company_setting DROP COLUMN payment_instructions, DROP COLUMN credit_days;
