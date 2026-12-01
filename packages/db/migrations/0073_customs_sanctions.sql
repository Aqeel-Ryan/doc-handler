-- 0073_customs_sanctions: additive (new tables and columns; one CHECK widened). Nothing dropped or changed.
-- * customs_rule_set / customs_rule: the company's OWN uploaded customs requirements (documents and permits by HS prefix, direction, regime). MARSA ships none and invents none:
--   where no uploaded rule matches, the screen says "No rule configured".
-- * job.customs_regime / bonded_warehouse / bonded_until, customs_declaration.kind: import clearance, bonded, transit, re-export, recorded by a person.
-- * sanction_list / sanction_entry: lists the company imports (MARSA chooses none). A new version of a list supersedes the old one; the old stays for history.
-- * sanction_screening / sanction_hit: every screening keeps the list versions and dates it used; an open hit blocks outbound on the shipment until a named person decides it.
-- * company_setting.sanctions_review_threshold: how close a name must be to be put in front of a person (a matching parameter, not a legal rule).
-- * user_alert gets the kind 'sanctions_hit'.
-- Rollback: packages/db/rollback/0073_customs_sanctions.down.sql.

CREATE TABLE customs_rule_set (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  version     text NOT NULL CHECK (length(btrim(version)) BETWEEN 1 AND 60),
  source_note text CHECK (source_note IS NULL OR length(source_note) <= 300),
  file_sha256 char(64) NOT NULL,
  rows        integer NOT NULL CHECK (rows >= 0),
  active      boolean NOT NULL DEFAULT true,
  uploaded_by text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_sha256)
);
SELECT app_enable_tenant_rls('customs_rule_set');
GRANT SELECT, INSERT, UPDATE ON customs_rule_set TO marsa_app;

CREATE TABLE customs_rule (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  rule_set_id  uuid NOT NULL,
  hs_prefix    text NOT NULL CHECK (hs_prefix ~ '^[0-9]{2,12}$'),
  direction    text NOT NULL DEFAULT 'any' CHECK (direction IN ('import', 'export', 'any')),
  regime       text NOT NULL DEFAULT 'any' CHECK (regime IN ('clearance', 'bonded', 'transit', 're_export', 'any')),
  documents    text[] NOT NULL DEFAULT '{}',
  permits      text[] NOT NULL DEFAULT '{}',
  note         text CHECK (note IS NULL OR length(note) <= 500),
  source_line  integer NOT NULL,
  FOREIGN KEY (tenant_id, rule_set_id) REFERENCES customs_rule_set (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('customs_rule');
CREATE INDEX customs_rule_prefix_idx ON customs_rule (tenant_id, hs_prefix);
GRANT SELECT, INSERT ON customs_rule TO marsa_app;

ALTER TABLE job
  ADD COLUMN customs_regime   text CHECK (customs_regime IN ('clearance', 'bonded', 'transit', 're_export')),
  ADD COLUMN bonded_warehouse text CHECK (bonded_warehouse IS NULL OR length(bonded_warehouse) <= 200),
  ADD COLUMN bonded_until     date;
GRANT UPDATE (customs_regime, bonded_warehouse, bonded_until) ON job TO marsa_app;
ALTER TABLE customs_declaration ADD COLUMN kind text NOT NULL DEFAULT 'import' CHECK (kind IN ('import', 'bonded_entry', 'bonded_release', 'transit', 're_export'));
GRANT UPDATE (kind) ON customs_declaration TO marsa_app;
ALTER TABLE company_setting
  ADD COLUMN sanctions_review_threshold numeric(3, 2) NOT NULL DEFAULT 0.88 CHECK (sanctions_review_threshold BETWEEN 0.50 AND 1.00),
  ADD COLUMN bonded_warn_days integer NOT NULL DEFAULT 7 CHECK (bonded_warn_days BETWEEN 0 AND 365);

CREATE TABLE sanction_list (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  version     text NOT NULL CHECK (length(btrim(version)) BETWEEN 1 AND 60),
  list_date   date NOT NULL,
  source_note text CHECK (source_note IS NULL OR length(source_note) <= 300),
  file_sha256 char(64) NOT NULL,
  entries     integer NOT NULL CHECK (entries >= 0),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
  imported_by text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_sha256)
);
SELECT app_enable_tenant_rls('sanction_list');
CREATE UNIQUE INDEX sanction_list_one_active_uq ON sanction_list (tenant_id, lower(name)) WHERE status = 'active';
GRANT SELECT, INSERT, UPDATE (status) ON sanction_list TO marsa_app;

CREATE TABLE sanction_entry (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  list_id    uuid NOT NULL,
  ref        text NOT NULL,
  kind       text NOT NULL DEFAULT 'other' CHECK (kind IN ('individual', 'entity', 'vessel', 'other')),
  name       text NOT NULL,
  aliases    text[] NOT NULL DEFAULT '{}',
  country    text,
  dob        text,
  id_numbers text[] NOT NULL DEFAULT '{}',
  remarks    text,
  FOREIGN KEY (tenant_id, list_id) REFERENCES sanction_list (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (list_id, ref)
);
SELECT app_enable_tenant_rls('sanction_entry');
CREATE INDEX sanction_entry_list_idx ON sanction_entry (tenant_id, list_id);
GRANT SELECT, INSERT ON sanction_entry TO marsa_app;

CREATE TABLE sanction_screening (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  shipment_id uuid NOT NULL,
  parties_hash char(64) NOT NULL,
  subjects    jsonb NOT NULL,
  lists       jsonb NOT NULL,
  threshold   numeric(3, 2) NOT NULL,
  result      text NOT NULL CHECK (result IN ('clear', 'hit', 'no_lists')),
  screened_at timestamptz NOT NULL DEFAULT now(),
  screened_by text NOT NULL,
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('sanction_screening');
CREATE INDEX sanction_screening_idx ON sanction_screening (tenant_id, shipment_id, screened_at DESC);
SELECT app_enable_visibility('sanction_screening', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT ON sanction_screening TO marsa_app;

CREATE TABLE sanction_hit (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  shipment_id   uuid NOT NULL,
  screening_id  uuid NOT NULL,
  fingerprint   char(64) NOT NULL,
  subject_role  text NOT NULL,
  subject_name  text NOT NULL,
  list_name     text NOT NULL,
  list_version  text NOT NULL,
  list_date     date NOT NULL,
  entry_ref     text NOT NULL,
  entry_name    text NOT NULL,
  matched_on    text NOT NULL CHECK (matched_on IN ('name', 'alias', 'id')),
  matched_text  text NOT NULL,
  score         numeric(4, 3) NOT NULL CHECK (score BETWEEN 0 AND 1),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'false_positive', 'released', 'no_longer_matches')),
  decided_by    text,
  decided_at    timestamptz,
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, screening_id) REFERENCES sanction_screening (tenant_id, id),
  UNIQUE (shipment_id, fingerprint)
);
SELECT app_enable_tenant_rls('sanction_hit');
CREATE INDEX sanction_hit_open_idx ON sanction_hit (tenant_id, shipment_id) WHERE status = 'open';
SELECT app_enable_visibility('sanction_hit', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT, UPDATE (status, decided_by, decided_at, decision_note, screening_id, score) ON sanction_hit TO marsa_app;

ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due'));
