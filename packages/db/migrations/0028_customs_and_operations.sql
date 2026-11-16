-- 0028: HS code and duty on a job (owned by Customs; Sales may enter a provisional code early, Operations may flag a doubtful
-- description, Accounts reads the duty), and the two messages the Operations automation drafts (a request for missing
-- documents, an arrival notice). Like every message in the job flow they start as drafts; only a person's Send sends them.
-- Rollback: packages/db/rollback/0028_customs_and_operations.down.sql.

ALTER TABLE job
  ADD COLUMN hs_code         text CHECK (hs_code ~ '^[0-9]{12}$'),
  ADD COLUMN hs_status       text CHECK (hs_status IN ('provisional', 'confirmed')),
  ADD COLUMN hs_set_by       text CHECK (hs_set_by IN ('sales', 'operations', 'customs', 'transport', 'accounts')),
  ADD COLUMN hs_flag         text,
  ADD COLUMN cargo_value     numeric CHECK (cargo_value IS NULL OR cargo_value > 0),
  ADD COLUMN cargo_currency  char(3);

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice'));
-- One open request for documents (and one arrival notice) per job at a time: a tick that runs twice never doubles up.
CREATE UNIQUE INDEX job_message_ops_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('document_request', 'arrival_notice') AND status IN ('draft', 'sending');
