-- Rolls back 0065_inbox_summary_chase. Chase drafts made since are removed (the owner role is subject to FORCE RLS, hence the toggle).
ALTER TABLE job_message NO FORCE ROW LEVEL SECURITY;
DELETE FROM job_message WHERE kind = 'chase';
ALTER TABLE job_message FORCE ROW LEVEL SECURITY;
ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request',
  'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup'));
ALTER TABLE inbound_triage DROP COLUMN route_function, DROP COLUMN facts, DROP COLUMN summary;
