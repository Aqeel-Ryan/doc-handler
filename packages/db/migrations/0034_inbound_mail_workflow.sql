-- 0034_inbound_mail_workflow: what happens to a customer's mail beyond "a new enquiry".
--
-- * job_mail: every inbound mail the Sales flow has linked to a job (the enquiry itself, follow-ups, amendments, questions),
--   by message-id hash. Later mails in the same thread are linked to the job through it, one mail is processed once, and the
--   shipment-file ingest uses it too (so a customer's documents sent on that thread reach the shipment).
-- * job_message kinds 'enquiry_clarification' (the one-click follow-up asking the customer for what is missing or ambiguous) and
--   'status_update' (the drafted answer to "where is my shipment?"). One open draft of each per job.
-- What was understood from a mail lives in job.details (open_questions, pending_amendment, ids): no new columns.
-- Rollback: packages/db/rollback/0034_inbound_mail_workflow.down.sql.

CREATE TABLE job_mail (
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  message_id_hash  char(64) NOT NULL,
  job_id           uuid NOT NULL,
  role             text NOT NULL CHECK (role IN ('enquiry', 'reply', 'follow_up')),
  classified_as    text NOT NULL,
  from_addr        text,
  linked_by        text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, message_id_hash),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_mail');
CREATE INDEX job_mail_job_idx ON job_mail (tenant_id, job_id);
GRANT SELECT, INSERT ON job_mail TO marsa_app;

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update'));
DROP INDEX job_message_one_open_uq;
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update') AND status IN ('draft', 'sending');

-- Jobs created from mail can be linked by the customer's own container, booking and B/L numbers.
CREATE INDEX job_details_ids_idx ON job USING gin ((details -> 'ids'));
