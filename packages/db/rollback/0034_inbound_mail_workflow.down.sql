-- Rollback of 0034_inbound_mail_workflow. Drafts and sent messages of the two new kinds are deleted.
DROP INDEX job_details_ids_idx;
DELETE FROM job_message WHERE kind IN ('enquiry_clarification', 'status_update');
DROP INDEX job_message_one_open_uq;
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder') AND status IN ('draft', 'sending');
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder'));
DROP TABLE job_mail;
