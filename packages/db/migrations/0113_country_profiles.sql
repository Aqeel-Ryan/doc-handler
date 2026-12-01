-- B1: customs country profiles, tariff editions, the clearance country of a job.
--
-- * tenant_customs_country: the countries a company clears in (company setting). Only an enabled country's profile is loaded; no other country's rules are ever applied.
-- * country_profile_version: a country's rules as DATA, one immutable row per version (an edit is a new row), each field with its source and date. A declaration keeps the version
--   it was prepared under.
-- * tariff_edition / tariff_line: official tariffs, one edition per country and effective period (platform data, like plan). The tariff bundled before versioning is registered as
--   one edition of unknown source and kept; nothing is deleted.
-- * job.clearance_country: derived from the port's UN/LOCODE prefix; a person with customs rights can override it, with a reason (audit-logged).
-- Additive only. Rollback: packages/db/rollback/0113_country_profiles.down.sql.

CREATE TABLE tenant_customs_country (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  country    char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  enabled_by text NOT NULL,
  enabled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, country)
);
SELECT app_enable_tenant_rls('tenant_customs_country');
GRANT SELECT, INSERT, DELETE ON tenant_customs_country TO marsa_app;

CREATE TABLE country_profile_version (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  country    char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  version    integer NOT NULL CHECK (version >= 1),
  fields     jsonb NOT NULL DEFAULT '{}',
  note       text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, country, version),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('country_profile_version');
GRANT SELECT, INSERT ON country_profile_version TO marsa_app;

CREATE TABLE tariff_edition (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country        char(2) CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  source         text NOT NULL CHECK (length(btrim(source)) >= 1),
  kind           text NOT NULL CHECK (kind IN ('bundled', 'imported')),
  effective_from date,
  effective_to   date,
  line_count     integer NOT NULL DEFAULT 0,
  file_sha256    text,
  imported_by    text NOT NULL,
  imported_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  CHECK (kind = 'bundled' OR (country IS NOT NULL AND effective_from IS NOT NULL))
);
GRANT SELECT, INSERT, UPDATE (effective_to, line_count) ON tariff_edition TO marsa_app;

CREATE TABLE tariff_line (
  edition_id             uuid NOT NULL REFERENCES tariff_edition (id),
  code12                 text NOT NULL CHECK (code12 ~ '^[0-9]{12}$'),
  description_en         text,
  description_ar         text,
  duty_percent           numeric CHECK (duty_percent IS NULL OR duty_percent >= 0),
  duty_specific_amount   numeric CHECK (duty_specific_amount IS NULL OR duty_specific_amount >= 0),
  duty_specific_currency char(3),
  duty_specific_unit     text,
  duty_printed           text,
  is_prohibited          boolean NOT NULL DEFAULT false,
  is_restricted          boolean NOT NULL DEFAULT false,
  PRIMARY KEY (edition_id, code12)
);
GRANT SELECT, INSERT ON tariff_line TO marsa_app;

INSERT INTO tariff_edition (id, country, name, source, kind, effective_from, effective_to, imported_by)
VALUES ('00000000-0000-4000-8000-000000000b01', NULL, 'GCC – source unknown, imported before versioning', 'unknown: two PDFs headed 2022, edition not confirmed', 'bundled', NULL, NULL, 'migration');

ALTER TABLE job ADD COLUMN clearance_country char(2) CHECK (clearance_country IS NULL OR clearance_country ~ '^[A-Z]{2}$'),
  ADD COLUMN clearance_country_source text CHECK (clearance_country_source IS NULL OR clearance_country_source IN ('port', 'override')),
  ADD COLUMN clearance_country_reason text;
ALTER TABLE customs_declaration ADD COLUMN country char(2), ADD COLUMN profile_version_id uuid, ADD COLUMN tariff_edition_id uuid;
