-- 0065_inbox_summary_chase: additive only (no data is changed or dropped).
-- * inbound_triage: a one-line summary, the facts read from the mail's new text (numbers, vessel, voyage, dates) and the function the item is suggested for.
-- * job_message: a new kind, 'chase', for the reminder drafted when a message we sent has had no answer (a person reviews and sends it; nothing sends itself).
-- Rollback: packages/db/rollback/0065_inbox_summary_chase.down.sql.

ALTER TABLE inbound_triage
  ADD COLUMN summary        text CHECK (summary IS NULL OR length(summary) <= 200),
  ADD COLUMN facts          jsonb,
  ADD COLUMN route_function text CHECK (route_function IS NULL OR route_function IN ('sales', 'operations', 'manager'));

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request',
  'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup', 'chase'));
