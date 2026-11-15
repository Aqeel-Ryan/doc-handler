-- 0036_triage_and_late_changes.
--
-- * inbound_triage: mail the automation could not safely act on, put in front of a person instead of being dropped. Three kinds:
--   'unreadable' (a mail that may be an enquiry but the rules cannot read it, e.g. Arabic with no language model), 'forwarded' (a staff
--   forward that could not be read as the customer's mail), 'new_or_change' (a mail on a job's thread that could be a new shipment OR a
--   change to the job: a person says which). It holds what was understood (fields), never the text of the mail. One row per mail.
-- * job_message kind 'amendment_request': the drafted message to the carrier / partner asking for a late change. One open draft per job.
-- Rollback: packages/db/rollback/0036_triage_and_late_changes.down.sql.

CREATE TABLE inbound_triage (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenant (id),
  kind              text NOT NULL CHECK (kind IN ('unreadable', 'forwarded', 'new_or_change')),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  mail_hash         char(64) NOT NULL,
  from_addr         text,
  subject           text,
  received_at       timestamptz,
  reason            text NOT NULL,
  job_id            uuid,
  data              jsonb NOT NULL DEFAULT '{}',
  resolved_by       text,
  resolved_at       timestamptz,
  result_job_id     uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, mail_hash),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id),
  FOREIGN KEY (tenant_id, result_job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('inbound_triage');
CREATE INDEX inbound_triage_open_idx ON inbound_triage (tenant_id, status, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON inbound_triage TO marsa_app;

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request'));
DROP INDEX job_message_one_open_uq;
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request') AND status IN ('draft', 'sending');
