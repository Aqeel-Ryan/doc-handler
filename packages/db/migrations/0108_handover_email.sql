-- 0108_handover_email: ADDITIVE.
-- * job_handover: one row per handover, with who handed over, to whom, the CC list before and after, and whether the introduction email to the customer went
--   (pending_email until it is sent; email_failed with the reason; complete). A handover is never shown as complete while its email has not gone.
-- * job_message.kind gains 'handover_intro' (the short customer-facing introduction; internal handover notes never go in it).
-- * A new email to the CUSTOMER with no CC of its own starts with the job thread's stored CC list, so the people added at a handover stay on later emails.
-- Rollback: packages/db/rollback/0108_handover_email.down.sql.
CREATE TABLE job_handover (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  job_id             uuid NOT NULL,
  from_department    text NOT NULL,
  to_department      text NOT NULL,
  handed_by          text NOT NULL,
  handed_by_user_id  uuid,
  to_user_id         uuid,
  cc_before          text[] NOT NULL DEFAULT '{}',
  cc_after           text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL CHECK (status IN ('pending_email', 'complete', 'email_failed', 'no_email')),
  message_id         uuid,
  error              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_handover');
CREATE INDEX job_handover_job_idx ON job_handover (tenant_id, job_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON job_handover TO marsa_app;

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request',
  'truck_request', 'truck_booking', 'invoice', 'payment_reminder', 'enquiry_clarification', 'status_update', 'amendment_request', 'late_fee_notice', 'quote_followup', 'chase', 'handover_intro'));

CREATE FUNCTION job_message_default_cc() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.partner_id IS NULL AND coalesce(NEW.channel, 'email') = 'email' AND NEW.kind <> 'handover_intro' AND coalesce(array_length(NEW.cc_addrs, 1), 0) = 0 THEN
    SELECT t.cc_addrs INTO NEW.cc_addrs FROM job_thread t WHERE t.job_id = NEW.job_id AND t.tenant_id = NEW.tenant_id;
    IF NEW.cc_addrs IS NULL THEN NEW.cc_addrs := '{}'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER job_message_default_cc_trg BEFORE INSERT ON job_message FOR EACH ROW EXECUTE FUNCTION job_message_default_cc();
