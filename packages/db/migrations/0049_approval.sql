-- 0049_approval: the ApprovalGate's record. One row per outbound action a person approves; an adapter cannot run without a
-- consumed row (packages/kernel/src/approval.ts). Rows are never deleted by the app; status moves pending -> approved -> consumed.
-- Rollback: packages/db/rollback/0049_approval.down.sql.

CREATE TABLE approval (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  kind          text NOT NULL CHECK (kind IN ('email','job_message','whatsapp_external','telegram_external','customer_notification','tms_push','customs_filing','port_prenotification')),
  subject_type  text NOT NULL,
  subject_id    text NOT NULL,
  content_hash  char(64) NOT NULL,
  requested_by  text NOT NULL,
  approved_by   text CHECK (approved_by IS NULL OR approved_by ~ '^user:'),   -- a person, never a service or system actor
  approved_at   timestamptz,
  consumed_at   timestamptz,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','consumed','rejected','expired')),
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('approved','consumed') OR approved_by IS NOT NULL),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('approval');
CREATE INDEX approval_subject_idx ON approval (tenant_id, subject_type, subject_id);
GRANT SELECT, INSERT, UPDATE ON approval TO marsa_app;
