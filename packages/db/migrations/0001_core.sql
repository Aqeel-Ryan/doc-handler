-- 0001_core: tenancy, shipments, documents, extraction, verification, findings, audit.
--
-- Tenancy model (SPEC C7, §8):
--   * every domain table carries tenant_id UUID NOT NULL
--   * RLS is ENABLEd and FORCEd, so even the table owner is filtered
--   * the policy compares against app_current_tenant(), which is NULL when app.tenant_id
--     is unset or empty -> `tenant_id = NULL` is never true -> zero rows (fails closed)
--   * child tables reference parents with composite (tenant_id, id) foreign keys, because
--     FK checks bypass RLS and would otherwise let tenant A point at tenant B's rows

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

-- Applies the standard tenant policy to a table.
CREATE FUNCTION app_enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant())',
    tbl);
END $$;

-- ───────────────────────── reference data (global, read-only to the app) ─────────────────────────

CREATE TABLE ref_unlocode (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}[A-Z2-9]{3}$'),
  country     char(2) NOT NULL,
  name        text NOT NULL,
  timezone    text,                       -- IANA zone; needed to interpret local cut-off times
  source      text NOT NULL DEFAULT 'seed'
);
CREATE TABLE ref_scac (
  code   text PRIMARY KEY CHECK (code ~ '^[A-Z]{2,4}$'),
  name   text NOT NULL
);
CREATE TABLE ref_currency (
  code         char(3) PRIMARY KEY,
  name         text NOT NULL,
  minor_units  smallint
);
CREATE TABLE ref_fx_rate (
  base        char(3) NOT NULL,
  quote       char(3) NOT NULL,
  rate        numeric(18, 8) NOT NULL CHECK (rate > 0),
  valid_from  date NOT NULL,
  source      text NOT NULL,
  PRIMARY KEY (base, quote, valid_from)
);
-- Records whether a reference table is complete. A lookup miss against an incomplete
-- table is cannot_verify, never failed (SPEC C6).
CREATE TABLE ref_dataset (
  name         text PRIMARY KEY,
  is_complete  boolean NOT NULL,
  version      text NOT NULL,
  loaded_at    timestamptz NOT NULL DEFAULT now()
);

-- ───────────────────────── tenancy & entitlements ─────────────────────────

CREATE TABLE tenant (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid GENERATED ALWAYS AS (id) STORED,   -- lets the standard policy apply
  name        text NOT NULL,
  country     char(2) NOT NULL DEFAULT 'QA',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id)
);
SELECT app_enable_tenant_rls('tenant');

CREATE TABLE tenant_entitlement (
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  module      text NOT NULL CHECK (module IN ('consistency', 'requirements', 'tracking')),
  enabled     boolean NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module)
);
SELECT app_enable_tenant_rls('tenant_entitlement');

-- Fallback when module-requirements is not licensed (SPEC §2).
CREATE TABLE lane_checklist (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  direction            text NOT NULL CHECK (direction IN ('import', 'export', 'transit')),
  origin_country       char(2),            -- NULL = any
  destination_country  char(2),
  mode                 text CHECK (mode IN ('LCL', 'FCL')),
  doc_types            text[] NOT NULL,
  UNIQUE (tenant_id, direction, origin_country, destination_country, mode)
);
SELECT app_enable_tenant_rls('lane_checklist');

-- ───────────────────────── parties ─────────────────────────

CREATE TABLE party (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  name        text NOT NULL,
  country     char(2),
  cr_number   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('party');

CREATE TABLE contact (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  party_id      uuid NOT NULL,
  name          text NOT NULL,
  contact_role  text NOT NULL,           -- docs | commercial | ops ...
  email         text,
  phone_e164    text,
  country       char(2) NOT NULL,        -- send windows resolve from the contact's country (SPEC §5.5)
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, party_id) REFERENCES party (tenant_id, id)
);
SELECT app_enable_tenant_rls('contact');

-- Every observed spelling of a party, either script, confirmable in one click (SPEC §6).
CREATE TABLE entity_alias (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  party_id      uuid NOT NULL,
  alias         text NOT NULL,
  normalised    text NOT NULL,
  script        text NOT NULL CHECK (script IN ('latin', 'arabic', 'mixed')),
  confirmed_by  text,
  confirmed_at  timestamptz,
  UNIQUE (tenant_id, normalised, party_id),
  FOREIGN KEY (tenant_id, party_id) REFERENCES party (tenant_id, id)
);
SELECT app_enable_tenant_rls('entity_alias');

-- ───────────────────────── shipments ─────────────────────────

CREATE TABLE shipment (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES tenant (id),
  reference              text NOT NULL,
  direction              text CHECK (direction IN ('import', 'export', 'transit')),
  mode                   text CHECK (mode IN ('LCL', 'FCL')),
  origin_country         char(2),
  destination_country    char(2),
  is_free_zone           boolean NOT NULL DEFAULT false,
  is_retrospective       boolean NOT NULL DEFAULT false,   -- SPEC §9: never messages anyone
  booking_no             text,
  bl_no                  text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, reference),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('shipment');

CREATE TABLE deadline (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  shipment_id        uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN (
                       'si_cutoff', 'cfs_cutoff', 'vgm_cutoff', 'cy_cutoff', 'doc_cutoff',
                       'etd', 'eta_pod', 'eta_final', 'last_free_day')),
  due_at             timestamptz NOT NULL,
  timezone           text NOT NULL,          -- zone the source document expressed it in
  source_field_id    uuid,
  UNIQUE (shipment_id, kind),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('deadline');

-- ───────────────────────── ingestion ─────────────────────────

-- Raw upload / MIME / webhook envelope, persisted to object storage BEFORE processing (SPEC §5.1).
CREATE TABLE ingest_envelope (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  source               text NOT NULL CHECK (source IN ('manual_upload', 'email', 'whatsapp', 'api')),
  provider_message_id  text NOT NULL,
  raw_object_key       text NOT NULL,
  received_at          timestamptz NOT NULL DEFAULT now(),
  received_by          text,
  UNIQUE (tenant_id, provider_message_id),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('ingest_envelope');

CREATE TABLE document (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL,
  shipment_id            uuid NOT NULL,
  doc_type               text,
  doc_type_confidence    numeric(4, 3),
  doc_type_source        text CHECK (doc_type_source IN ('user', 'heuristic', 'llm', 'human_triage')),
  status                 text NOT NULL DEFAULT 'received' CHECK (status IN (
                           'received', 'triage', 'extracting', 'review', 'applied',
                           'match_conflict', 'rejected', 'failed')),
  status_detail          text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id)
);
SELECT app_enable_tenant_rls('document');
CREATE INDEX document_shipment_idx ON document (shipment_id);

CREATE TABLE document_version (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  document_id         uuid NOT NULL,
  version_no          int NOT NULL,
  content_sha256      char(64) NOT NULL,
  object_key          text NOT NULL,
  object_version_id   text,
  filename            text NOT NULL,
  mime_type           text NOT NULL,
  size_bytes          bigint NOT NULL,
  page_count          int,
  envelope_id         uuid NOT NULL,
  malware_scan        text NOT NULL CHECK (malware_scan IN ('clean', 'skipped_dev')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- Dedupe on (tenant, attachment sha) by constraint, not application check (SPEC §5.1).
  -- Per-tenant rather than global: see docs/DECISIONS.md D-02.
  UNIQUE (tenant_id, content_sha256),
  UNIQUE (document_id, version_no),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES document (tenant_id, id),
  FOREIGN KEY (tenant_id, envelope_id) REFERENCES ingest_envelope (tenant_id, id)
);
SELECT app_enable_tenant_rls('document_version');

-- ───────────────────────── extraction ─────────────────────────

-- Extraction cache: one row per (tenant, content, doc type, schema version). The same
-- booking confirmation forwarded three times is extracted once (SPEC §5.2).
CREATE TABLE extraction (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  content_sha256     char(64) NOT NULL,
  doc_type           text NOT NULL,
  schema_version     text NOT NULL,
  provider           text NOT NULL,
  model              text NOT NULL,
  prompt_version     text NOT NULL,
  status             text NOT NULL CHECK (status IN ('succeeded', 'schema_failed', 'refused', 'error')),
  repair_attempted   boolean NOT NULL DEFAULT false,
  raw_output         jsonb,
  input_tokens       int,
  output_tokens      int,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, content_sha256, doc_type, schema_version),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('extraction');

-- One row per field per document version: what rules compare and what the UI shows as evidence.
CREATE TABLE extracted_field (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  document_version_id  uuid NOT NULL,
  extraction_id        uuid,
  path                 text NOT NULL,           -- e.g. cargo.gross_weight_kg, cargo.containers[0].number
  value_raw            text,                     -- verbatim as printed
  value_norm           jsonb,                    -- deterministic normalisation ({"v": ...})
  value_type           text NOT NULL,
  confidence           numeric(4, 3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  confidence_reasons   jsonb NOT NULL DEFAULT '[]',
  page                 int,
  bbox                 jsonb,                    -- {x0,y0,x1,y1} in page-normalised units, origin top-left
  block_ids            text[] NOT NULL DEFAULT '{}',
  source               text NOT NULL CHECK (source IN ('llm', 'human')),
  is_critical          boolean NOT NULL DEFAULT false,
  superseded_at        timestamptz,
  superseded_by        uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, document_version_id) REFERENCES document_version (tenant_id, id)
);
SELECT app_enable_tenant_rls('extracted_field');
CREATE UNIQUE INDEX extracted_field_current_uq ON extracted_field (document_version_id, path)
  WHERE superseded_at IS NULL;

-- "Why do you think this is valid?" (SPEC §8)
CREATE TABLE verification_result (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  extracted_field_id  uuid NOT NULL,
  verifier_id         text NOT NULL,
  status              text NOT NULL CHECK (status IN ('verified', 'failed', 'cannot_verify')),
  detail              text,
  source              text NOT NULL CHECK (source IN ('offline_algorithm', 'reference_table', 'external_api')),
  checked_at          timestamptz NOT NULL,
  evidence            jsonb,
  UNIQUE (extracted_field_id, verifier_id),
  FOREIGN KEY (tenant_id, extracted_field_id) REFERENCES extracted_field (tenant_id, id)
);
SELECT app_enable_tenant_rls('verification_result');

CREATE TABLE review_task (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL,
  document_id   uuid NOT NULL,
  kind          text NOT NULL CHECK (kind IN (
                  'classification_triage', 'extraction_review', 'manual_verification', 'match_conflict')),
  state         text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'cancelled')),
  reason        jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz,
  completed_by  text,
  FOREIGN KEY (tenant_id, document_id) REFERENCES document (tenant_id, id)
);
SELECT app_enable_tenant_rls('review_task');
CREATE UNIQUE INDEX review_task_open_uq ON review_task (document_id, kind) WHERE state = 'open';

-- ───────────────────────── findings & calibration ─────────────────────────

CREATE TABLE finding (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL,
  shipment_id           uuid NOT NULL,
  rule_id               text NOT NULL,
  rule_version          text NOT NULL,
  fingerprint           char(64) NOT NULL,
  severity              text NOT NULL CHECK (severity IN ('blocking', 'warning', 'info')),
  mode                  text NOT NULL CHECK (mode IN ('live', 'retrospective')),
  -- resolved: discrepancy went away. accepted: system right, human proceeded anyway.
  -- waived: not required here. false_positive: system wrong -> ONLY this feeds calibration.
  state                 text NOT NULL DEFAULT 'open' CHECK (state IN (
                          'open', 'resolved', 'accepted', 'waived', 'false_positive')),
  field_path            text NOT NULL,
  -- What the finding is about within its rule (document type, or requirement key). An open finding
  -- closes only when its rule re-evaluates this subject as satisfied, never because data went missing.
  subject_key           text NOT NULL,
  subject_document_id   uuid,
  title                 text NOT NULL,
  detail                text NOT NULL,
  owner_party_role      text NOT NULL,
  owner_contact_role    text,
  deadline_at           timestamptz,
  deadline_basis        text,
  cost_qar              numeric(12, 2),
  evidence              jsonb NOT NULL,
  opened_at             timestamptz NOT NULL DEFAULT now(),
  closed_at             timestamptz,
  state_note            text,
  state_changed_by      text,
  UNIQUE (shipment_id, fingerprint),     -- re-running produces a delta, never a new batch (SPEC §5.4)
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id),
  FOREIGN KEY (tenant_id, subject_document_id) REFERENCES document (tenant_id, id)
);
SELECT app_enable_tenant_rls('finding');
CREATE INDEX finding_open_deadline_idx ON finding (tenant_id, deadline_at) WHERE state = 'open';

-- Below-threshold candidates: never shown, logged for calibration (SPEC §5.4 / C4).
CREATE TABLE suppressed_candidate (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  shipment_id      uuid NOT NULL,
  rule_id          text NOT NULL,
  fingerprint      char(64) NOT NULL,
  reason           text NOT NULL,
  min_confidence   numeric(4, 3),
  detail           jsonb NOT NULL,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, fingerprint),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id)
);
SELECT app_enable_tenant_rls('suppressed_candidate');

CREATE TABLE calibration_event (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  finding_id  uuid NOT NULL,
  rule_id     text NOT NULL,
  verdict     text NOT NULL CHECK (verdict IN ('false_positive', 'true_positive')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (finding_id),
  FOREIGN KEY (tenant_id, finding_id) REFERENCES finding (tenant_id, id)
);
SELECT app_enable_tenant_rls('calibration_event');

CREATE TABLE rule_tenant_state (
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  rule_id          text NOT NULL,
  disabled         boolean NOT NULL DEFAULT false,
  disabled_reason  text,
  disabled_at      timestamptz,
  fp_rate          numeric(5, 4),
  sample_size      int,
  PRIMARY KEY (tenant_id, rule_id)
);
SELECT app_enable_tenant_rls('rule_tenant_state');

-- ───────────────────────── durable timers (SPEC §4) ─────────────────────────

CREATE TABLE scheduled_action (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  kind             text NOT NULL,
  idempotency_key  text NOT NULL,
  due_at           timestamptz NOT NULL,
  state            text NOT NULL DEFAULT 'scheduled' CHECK (state IN ('scheduled', 'claimed', 'done', 'cancelled', 'failed')),
  payload          jsonb NOT NULL DEFAULT '{}',
  attempts         int NOT NULL DEFAULT 0,
  claimed_at       timestamptz,
  claimed_by       text,
  UNIQUE (tenant_id, idempotency_key)
);
SELECT app_enable_tenant_rls('scheduled_action');
CREATE INDEX scheduled_action_due_idx ON scheduled_action (due_at) WHERE state = 'scheduled';

-- ───────────────────────── audit (append-only) ─────────────────────────

CREATE TABLE audit_entry (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor       text NOT NULL,              -- user:<id> | system:<component>
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  data        jsonb NOT NULL DEFAULT '{}'
);
SELECT app_enable_tenant_rls('audit_entry');
CREATE INDEX audit_entry_entity_idx ON audit_entry (tenant_id, entity, entity_id);

-- Belt and braces: grants (below) deny UPDATE/DELETE to the app; this trigger denies them to everyone.
CREATE FUNCTION audit_entry_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_entry is append-only'; END $$;
CREATE TRIGGER audit_entry_no_update BEFORE UPDATE OR DELETE ON audit_entry
  FOR EACH ROW EXECUTE FUNCTION audit_entry_immutable();
CREATE TRIGGER audit_entry_no_truncate BEFORE TRUNCATE ON audit_entry
  FOR EACH STATEMENT EXECUTE FUNCTION audit_entry_immutable();

-- ───────────────────────── grants ─────────────────────────

GRANT USAGE ON SCHEMA public TO marsa_app;
GRANT SELECT ON ref_unlocode, ref_scac, ref_currency, ref_fx_rate, ref_dataset TO marsa_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenant, tenant_entitlement, lane_checklist, party, contact, entity_alias, shipment, deadline,
  ingest_envelope, document, document_version, extraction, extracted_field, verification_result,
  review_task, finding, suppressed_candidate, calibration_event, rule_tenant_state, scheduled_action
  TO marsa_app;
GRANT SELECT, INSERT ON audit_entry TO marsa_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_entry FROM marsa_app;
GRANT USAGE ON SEQUENCE audit_entry_id_seq TO marsa_app;
GRANT EXECUTE ON FUNCTION app_current_tenant() TO marsa_app;
