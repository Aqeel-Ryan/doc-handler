-- 0045: a ledger of every mail the Sales flow has seen, and what it ended as. The rule it enforces: NO MAIL IS DROPPED. Each mail ends as
--   handled (linked to a job, or a reply that was read), job (a new job was opened), person (it is in front of a person, with the reason),
--   noise (automatic, bulk, or not for this flow), always with a stated reason. A test fails if any mail ends in none.
-- Only the sender, the subject (cut to 300 characters), the time and the outcome are kept: never the body.
-- Rollback: packages/db/rollback/0045_inbound_mail_ledger.down.sql.
CREATE TABLE inbound_mail (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  mail_hash    char(64) NOT NULL,
  from_addr    text,
  subject      text,
  received_at  timestamptz,
  mailbox      text,
  outcome      text NOT NULL CHECK (outcome IN ('handled', 'job', 'person', 'noise')),
  reason       text NOT NULL CHECK (length(btrim(reason)) > 0),
  job_id       uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, mail_hash)
);
SELECT app_enable_tenant_rls('inbound_mail');
CREATE INDEX inbound_mail_outcome_idx ON inbound_mail (tenant_id, outcome, created_at DESC);
GRANT SELECT, INSERT ON inbound_mail TO marsa_app;
