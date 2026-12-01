-- B4 (first part): four-eyes on a declaration, the national status of a declaration, broker authorisation per customer, and sub-profiles per region (the emirates).
-- Additive only (one unique key is widened to include the region). Rollback: packages/db/rollback/0118_filing_controls.down.sql.

-- Company setting: the person who prepared a declaration cannot approve or file it. On by default.
CREATE TABLE customs_settings (
  tenant_id  uuid PRIMARY KEY REFERENCES tenant (id),
  four_eyes  boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('customs_settings');
GRANT SELECT, INSERT, UPDATE ON customs_settings TO marsa_app;

ALTER TABLE customs_declaration
  ADD COLUMN prepared_by text[] NOT NULL DEFAULT '{}',
  ADD COLUMN approved_by text,
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN national_status text,
  ADD COLUMN national_status_at timestamptz;

-- Every status the national system showed, in order, with who set it and from what.
CREATE TABLE declaration_status_event (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  job_id     uuid NOT NULL,
  status     text NOT NULL,
  set_by     text NOT NULL,
  source     text NOT NULL CHECK (source IN ('person', 'notification', 'screenshot')),
  evidence   text,
  at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('declaration_status_event');
GRANT SELECT, INSERT ON declaration_status_event TO marsa_app;

-- The company's authorisation to clear for a customer (a power of attorney, a broker licence), per country or port, with its expiry.
CREATE TABLE broker_authorisation (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  customer_key  text NOT NULL,
  country       char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  port          text,
  reference     text NOT NULL CHECK (length(btrim(reference)) >= 1),
  valid_from    date,
  expires_on    date NOT NULL,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz
);
SELECT app_enable_tenant_rls('broker_authorisation');
GRANT SELECT, INSERT, UPDATE ON broker_authorisation TO marsa_app;

-- Sub-profiles: a country's profile can have a region (an emirate); the region's fields overlay the country's. '' is the country itself.
ALTER TABLE country_profile_version ADD COLUMN region text NOT NULL DEFAULT '';
ALTER TABLE country_profile_version DROP CONSTRAINT country_profile_version_tenant_id_country_version_key;
ALTER TABLE country_profile_version ADD CONSTRAINT country_profile_version_region_key UNIQUE (tenant_id, country, region, version);
ALTER TABLE job ADD COLUMN clearance_region text, ADD COLUMN clearance_region_source text CHECK (clearance_region_source IS NULL OR clearance_region_source IN ('port', 'override')), ADD COLUMN clearance_region_reason text;
ALTER TABLE customs_declaration ADD COLUMN region text;
