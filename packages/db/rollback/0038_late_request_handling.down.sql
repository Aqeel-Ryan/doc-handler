DELETE FROM job_message WHERE kind = 'late_fee_notice';
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request'));
ALTER TABLE late_request DROP COLUMN issuer, DROP COLUMN carrier_state, DROP COLUMN fee_amount, DROP COLUMN fee_currency, DROP COLUMN fee_payer, DROP COLUMN reason, DROP COLUMN reason_rank;
