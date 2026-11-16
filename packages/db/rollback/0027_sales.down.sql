-- Rollback of 0027_sales. Deletes partners, lanes, quotes and every Sales message draft and record.
DROP TABLE customer_quote;
DROP TABLE partner_quote;
DROP TABLE job_message;
DROP TABLE partner_lane;
DROP TABLE freight_partner;
ALTER TABLE job DROP COLUMN selected_quote_id, DROP COLUMN rfq_deadline;
ALTER TABLE company_setting DROP COLUMN quote_valid_days, DROP COLUMN quote_currency, DROP COLUMN rfq_wait_hours, DROP COLUMN default_margin_pct;
