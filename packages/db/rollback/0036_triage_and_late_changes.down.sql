-- Rollback of 0036. Triage items and amendment-request messages are deleted.
DELETE FROM job_message WHERE kind = 'amendment_request';
DROP INDEX job_message_one_open_uq;
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update') AND status IN ('draft', 'sending');
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update'));
DROP TABLE inbound_triage;
