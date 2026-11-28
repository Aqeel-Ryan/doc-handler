-- B6: the post-filing audit. Owners and Managers set how much is audited (a sample, plus always-audit conditions); a filed declaration is chosen or not, once; the audit re-checks it
-- against the documents, the customer's standing instructions and the tariff used, and each finding goes to the declarant who filed it, who confirms it or overrides it with a reason.
-- Additive only. Rollback: packages/db/rollback/0124_customs_audit.down.sql.
CREATE TABLE customs_audit_settings (
  tenant_id            uuid PRIMARY KEY REFERENCES tenant (id),
  sample_percent       integer CHECK (sample_percent IS NULL OR sample_percent BETWEEN 2 AND 100),
  always_customers     text[] NOT NULL DEFAULT '{}',
  always_origins       text[] NOT NULL DEFAULT '{}',
  value_above          numeric CHECK (value_above IS NULL OR value_above >= 0),
  value_currency       char(3),
  always_codes         text[] NOT NULL DEFAULT '{}',
  new_declarant_filings integer CHECK (new_declarant_filings IS NULL OR new_declarant_filings >= 1),
  updated_by           text NOT NULL,
  updated_at           timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('customs_audit_settings');
GRANT SELECT, INSERT, UPDATE ON customs_audit_settings TO marsa_app;

CREATE TABLE declaration_audit (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  job_id           uuid NOT NULL,
  declaration_no   text,
  customer_key     text,
  customer_name    text,
  declarant        text,
  selected         boolean NOT NULL,
  selected_because text[] NOT NULL DEFAULT '{}',
  audited_at       timestamptz,
  decided_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('declaration_audit');
GRANT SELECT, INSERT, UPDATE ON declaration_audit TO marsa_app;

CREATE TABLE declaration_audit_check (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  audit_id      uuid NOT NULL REFERENCES declaration_audit (id) ON DELETE CASCADE,
  rule_id       text NOT NULL,
  subject_key   text NOT NULL DEFAULT '',
  status        text NOT NULL CHECK (status IN ('pass', 'fail', 'na')),
  severity      text NOT NULL CHECK (severity IN ('critical', 'high', 'medium')),
  title         text NOT NULL,
  detail        text NOT NULL DEFAULT '',
  seen          jsonb NOT NULL DEFAULT '{}',
  documents     jsonb NOT NULL DEFAULT '[]',
  routed_to     text,
  decision      text CHECK (decision IS NULL OR decision IN ('confirmed', 'overridden')),
  decision_reason text,
  decided_by    text,
  decided_at    timestamptz,
  UNIQUE (audit_id, rule_id, subject_key)
);
SELECT app_enable_tenant_rls('declaration_audit_check');
GRANT SELECT, INSERT, UPDATE, DELETE ON declaration_audit_check TO marsa_app;
