-- 0038_late_request_handling: what operations does with a late-change request: who issued the affected document, where the carrier stands,
-- the fee, and (as a job_message kind) the notice to the customer. Rollback: packages/db/rollback/0038_late_request_handling.down.sql.
ALTER TABLE late_request
  ADD COLUMN issuer        text CHECK (issuer IN ('carrier', 'nvocc')),
  ADD COLUMN carrier_state text NOT NULL DEFAULT 'not_asked' CHECK (carrier_state IN ('not_asked', 'asked', 'confirmed', 'refused')),
  ADD COLUMN fee_amount    numeric CHECK (fee_amount > 0),
  ADD COLUMN fee_currency  char(3),
  ADD COLUMN fee_payer     text CHECK (fee_payer IN ('customer', 'us')),
  ADD COLUMN reason        text,
  ADD COLUMN reason_rank   int NOT NULL DEFAULT 9;

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice'));
