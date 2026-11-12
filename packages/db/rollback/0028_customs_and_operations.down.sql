-- Rollback of 0028. Deletes document-request and arrival-notice messages and the HS code / duty fields of jobs.
DROP INDEX job_message_ops_open_uq;
DELETE FROM job_message WHERE kind IN ('document_request', 'arrival_notice');
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation'));
ALTER TABLE job DROP COLUMN cargo_currency, DROP COLUMN cargo_value, DROP COLUMN hs_flag, DROP COLUMN hs_set_by, DROP COLUMN hs_status, DROP COLUMN hs_code;
