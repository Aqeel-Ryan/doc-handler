DROP INDEX IF EXISTS job_message_one_followup_uq;
DELETE FROM job_message WHERE kind = 'doc_followup';
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request',
  'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup', 'chase', 'handover_intro'));
DROP TABLE IF EXISTS document_also;
DROP TABLE IF EXISTS job_followup;
DROP TABLE IF EXISTS job_document_item;
DROP TABLE IF EXISTS doc_checklist_template;
ALTER TABLE client DROP COLUMN IF EXISTS timezone;
DROP TABLE IF EXISTS public_holiday;
DROP TABLE IF EXISTS followup_setting;
