-- 0037_late_requests: a customer's change request on a job that has left Sales is ROUTED to the people who hold the job, tracked, and escalated.
--
-- * late_request: one row per customer mail asking to change (or cancel) a job past Sales. It carries the job, who asked, when, what they wrote (the
--   customer's NEW words only: quoted history and signature cut, capped; this is the one place a mail's text is kept, because the request has to reach
--   the people who do not have the Sales mailbox), what was read from it, how far the job had gone, and the next cut-off as a UTC instant.
--   status: open -> acknowledged (someone is on it) -> resolved | dismissed. `escalation` is the highest step already taken (0 none, 1 reminder,
--   2 Owners and Managers told, 3 a cut-off passed with nobody on it): each step happens once.
-- * user_alert gains job_id and the kinds 'late_change' and 'late_change_escalated' (in-app alerts: MARSA sends no mail on its own).
-- Rollback: packages/db/rollback/0037_late_requests.down.sql.

CREATE TABLE late_request (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  job_id           uuid NOT NULL,
  mail_hash        char(64) NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('change', 'cancellation')),
  from_addr        text,
  subject          text,
  received_at      timestamptz,
  verified         boolean NOT NULL DEFAULT true,
  verify_note      text,
  department       text NOT NULL,
  level            text NOT NULL,
  request_text     text NOT NULL DEFAULT '',
  parsed           jsonb NOT NULL DEFAULT '{}',
  next_cutoff_at   timestamptz,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved', 'dismissed')),
  acknowledged_by  text,
  acknowledged_at  timestamptz,
  resolved_by      text,
  resolved_at      timestamptz,
  resolution       text,
  escalation       int NOT NULL DEFAULT 0 CHECK (escalation BETWEEN 0 AND 3),
  escalated_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, mail_hash),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('late_request');
CREATE INDEX late_request_open_idx ON late_request (tenant_id, status, created_at) WHERE status IN ('open', 'acknowledged');
CREATE INDEX late_request_job_idx ON late_request (tenant_id, job_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON late_request TO marsa_app;

ALTER TABLE user_alert ADD COLUMN job_id uuid;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_job_fk FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id);
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated'));
