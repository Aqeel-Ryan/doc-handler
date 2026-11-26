-- 0111_data_hub: ADDITIVE.
-- The job record is the single shared record for one cargo, fed by three sources: MARSA's own modules, the company's TMS / ERP, and email and documents. A licence decides which
-- screens, actions, tools and jobs a company gets; it never decides which job DATA a licensed module can see.
-- * job_field_source: where each field of the job record last came from (module / tms / document / email / person), with the evidence and when.
-- * hub_source_rule: which source wins per group of fields (cargo, commercial, accounting, customs, status), Owner-editable; defaults in code (documents win for cargo facts,
--   the TMS for commercial and accounting, MARSA for what a licensed module produces).
-- * hub_connection: a TMS / ERP connection (file, rest or cargowise) with its field mapping and the field groups the Owner lets go without a person's approval.
-- * hub_external_ref: the TMS's own id for a job (or booking, invoice...), so a sync is idempotent.
-- * hub_conflict: two sources disagree beyond the rules: nothing is overwritten, a person decides.
-- * hub_outbound: what MARSA wants to write to a TMS, approved through the ApprovalGate, tried three times, then dead-lettered with Retry.
-- * hub_sync_log: every sync, direction, fields before and after, source.
-- Rollback: packages/db/rollback/0111_data_hub.down.sql.
CREATE TABLE job_field_source (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  job_id       uuid NOT NULL,
  field        text NOT NULL,
  source_kind  text NOT NULL CHECK (source_kind IN ('module', 'tms', 'document', 'email', 'person')),
  source_ref   text,
  evidence     jsonb,
  value_hash   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id, field),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_field_source');
GRANT SELECT, INSERT, UPDATE ON job_field_source TO marsa_app;

CREATE TABLE hub_source_rule (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  field_group  text NOT NULL CHECK (field_group IN ('cargo', 'commercial', 'accounting', 'customs', 'status')),
  priority     text[] NOT NULL,
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, field_group)
);
SELECT app_enable_tenant_rls('hub_source_rule');
GRANT SELECT, INSERT, UPDATE ON hub_source_rule TO marsa_app;

CREATE TABLE hub_connection (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  adapter        text NOT NULL CHECK (adapter IN ('file', 'rest', 'cargowise')),
  settings       jsonb NOT NULL DEFAULT '{}',
  mapping        jsonb NOT NULL DEFAULT '{}',
  auto_approve   text[] NOT NULL DEFAULT '{}',
  auto_approve_by text,                 -- the Owner who let a low-risk group go: their standing approval is what the ApprovalGate records for it
  entry_department text NOT NULL DEFAULT 'sales' CHECK (entry_department IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts')),
  enabled        boolean NOT NULL DEFAULT true,
  status         text NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected', 'connected', 'error')),
  last_sync_at   timestamptz,
  last_error     text,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('hub_connection');
GRANT SELECT, INSERT, UPDATE ON hub_connection TO marsa_app;

CREATE TABLE hub_external_ref (
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  connection_id  uuid NOT NULL,
  entity         text NOT NULL,
  external_id    text NOT NULL,
  job_id         uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, connection_id, entity, external_id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES hub_connection (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('hub_external_ref');
CREATE INDEX hub_external_ref_job_idx ON hub_external_ref (tenant_id, job_id);
GRANT SELECT, INSERT ON hub_external_ref TO marsa_app;

CREATE TABLE hub_conflict (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  job_id           uuid NOT NULL,
  field            text NOT NULL,
  current_value    text,
  current_source   text NOT NULL,
  proposed_value   text,
  proposed_source  text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolution       text CHECK (resolution IS NULL OR resolution IN ('kept_current', 'took_proposed')),
  reason           text,
  resolved_by      text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('hub_conflict');
CREATE UNIQUE INDEX hub_conflict_open_uq ON hub_conflict (tenant_id, job_id, field, md5(coalesce(proposed_value, ''))) WHERE status = 'open';
GRANT SELECT, INSERT, UPDATE ON hub_conflict TO marsa_app;

CREATE TABLE hub_outbound (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  connection_id  uuid NOT NULL,
  job_id         uuid NOT NULL,
  field_group    text NOT NULL CHECK (field_group IN ('booking', 'status', 'customs', 'transport', 'charges', 'quote')),
  payload        jsonb NOT NULL,
  content_hash   text NOT NULL,
  status         text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'sent', 'failed', 'dead', 'cancelled')),
  attempts       smallint NOT NULL DEFAULT 0,
  error          text,
  approved_by    text,
  external_ref   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES hub_connection (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('hub_outbound');
CREATE UNIQUE INDEX hub_outbound_once_uq ON hub_outbound (tenant_id, connection_id, job_id, field_group, content_hash) WHERE status IN ('pending_approval', 'sent');
GRANT SELECT, INSERT, UPDATE ON hub_outbound TO marsa_app;

CREATE TABLE hub_sync_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  connection_id  uuid,
  direction      text NOT NULL CHECK (direction IN ('in', 'out')),
  job_id         uuid,
  fields         jsonb NOT NULL DEFAULT '[]',
  result         text NOT NULL,
  error          text,
  at             timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('hub_sync_log');
CREATE INDEX hub_sync_log_idx ON hub_sync_log (tenant_id, at DESC);
GRANT SELECT, INSERT ON hub_sync_log TO marsa_app;
