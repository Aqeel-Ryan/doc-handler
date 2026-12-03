-- 0039_partner_replies: every partner reply to a rate request is kept (their words, cut to what they wrote new) so Sales can read it in the app,
-- see what was extracted, enter a price by hand when none could be read, and answer from the job. Partner mail only: customer mail is still not
-- stored (the one exception is a late-change request, 0037). New message kind: quote_followup (our reply to a partner, before or instead of a quote).
-- Rollback: packages/db/rollback/0039_partner_replies.down.sql.
CREATE TABLE partner_reply (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  job_id       uuid NOT NULL,
  partner_id   uuid NOT NULL,
  message_id   uuid,
  purpose      text NOT NULL DEFAULT 'freight' CHECK (purpose IN ('freight', 'haulage')),
  mail_hash    char(64) NOT NULL,
  from_addr    text,
  subject      text,
  received_at  timestamptz,
  body         text NOT NULL DEFAULT '',
  attachments  text[] NOT NULL DEFAULT '{}',
  outcome      text NOT NULL CHECK (outcome IN ('quote', 'declined', 'unread')),
  quote_id     uuid,
  entered_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id, mail_hash),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id)
);
SELECT app_enable_tenant_rls('partner_reply');
CREATE INDEX partner_reply_job_idx ON partner_reply (tenant_id, job_id, received_at DESC);
GRANT SELECT, INSERT, UPDATE ON partner_reply TO marsa_app;

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup'));
