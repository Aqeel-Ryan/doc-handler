-- 0026_departments: company self-registration support, departments per person, and the job (the unit of work that
-- moves between departments before and around the shipment file).
--
-- * app_user.department / auth_token.department: sales | operations | customs | transport | accounts. A person in a
--   department sees only that department's jobs (enforced by packages/module-workflow, tested). Owners and Managers
--   (and read-only Viewer / Finance with no department) see every department.
-- * role 'staff': an ordinary department member (new default for invited people). Older roles keep working; their
--   department is backfilled below (sales_manager -> sales, documentation -> operations, finance -> accounts).
-- * job: one customer enquiry / booking. Created from an email or by hand in Sales, handed from department to
--   department. shipment_id is filled when Sales hands the confirmed booking to Operations (the shipment file).
-- * job_handoff: every pass from one department to the next (who, when, why). job_event: the job's timeline,
--   including every automated step (so a person can always see what the automation did and why).
-- Rollback: packages/db/rollback/0026_departments.down.sql.

ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check
  CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer', 'staff'));
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check
  CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer', 'staff'));

ALTER TABLE app_user ADD COLUMN department text
  CHECK (department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE auth_token ADD COLUMN department text
  CHECK (department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));

-- Backfill for existing people. app_user is FORCE row-level secured even for its owner: lift that for this one
-- update (the migration runs in one transaction; FORCE is back before it commits).
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
UPDATE app_user SET department = CASE role WHEN 'sales_manager' THEN 'sales' WHEN 'documentation' THEN 'operations' WHEN 'finance' THEN 'accounts' END
  WHERE department IS NULL AND role IN ('sales_manager', 'documentation', 'finance');
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;

-- Per-company counters (job references: JOB-2026-0001).
CREATE TABLE tenant_counter (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  name       text NOT NULL,
  value      int  NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, name)
);
SELECT app_enable_tenant_rls('tenant_counter');
GRANT SELECT, INSERT, UPDATE ON tenant_counter TO marsa_app;

CREATE TABLE job (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  reference            text NOT NULL,
  customer_name        text,
  customer_email       text,
  direction            text CHECK (direction IN ('import', 'export', 'transit')),
  mode                 text CHECK (mode IN ('FCL', 'LCL')),
  origin_country       char(2),
  origin_port          text,
  destination_country  char(2),
  destination_port     text,
  commodity            text,
  container_type       text,
  container_count      int CHECK (container_count IS NULL OR container_count > 0),
  weight_kg            numeric,
  volume_cbm           numeric,
  incoterm             text,
  ready_date           date,
  required_by          date,
  details              jsonb NOT NULL DEFAULT '{}',
  current_department   text NOT NULL CHECK (current_department IN ('sales', 'operations', 'customs', 'transport', 'accounts')),
  stage                text NOT NULL,
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost', 'cancelled', 'done')),
  assignee_user_id     uuid,
  source               text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'email')),
  source_mail_id       uuid,
  shipment_id          uuid,
  created_by           text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, reference),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('job');
CREATE INDEX job_dept_idx ON job (tenant_id, current_department, status, updated_at DESC);
CREATE UNIQUE INDEX job_source_mail_uq ON job (tenant_id, source_mail_id) WHERE source_mail_id IS NOT NULL;
GRANT SELECT, INSERT, UPDATE ON job TO marsa_app;

CREATE TABLE job_handoff (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  job_id           uuid NOT NULL,
  from_department  text NOT NULL CHECK (from_department IN ('sales', 'operations', 'customs', 'transport', 'accounts')),
  to_department    text NOT NULL CHECK (to_department IN ('sales', 'operations', 'customs', 'transport', 'accounts')),
  handed_by        text NOT NULL,
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_handoff');
CREATE INDEX job_handoff_job_idx ON job_handoff (tenant_id, job_id, created_at);
CREATE INDEX job_handoff_from_idx ON job_handoff (tenant_id, from_department, created_at DESC);
GRANT SELECT, INSERT ON job_handoff TO marsa_app;

CREATE TABLE job_event (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  job_id      uuid NOT NULL,
  department  text,
  kind        text NOT NULL,
  summary     text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  actor       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_event');
CREATE INDEX job_event_job_idx ON job_event (tenant_id, job_id, created_at);
GRANT SELECT, INSERT ON job_event TO marsa_app;
