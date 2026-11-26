DROP TRIGGER IF EXISTS job_message_default_cc_trg ON job_message;
DROP FUNCTION IF EXISTS job_message_default_cc();
DELETE FROM job_message WHERE kind = 'handover_intro';
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request',
  'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup', 'chase'));
DROP TABLE IF EXISTS job_handover;
