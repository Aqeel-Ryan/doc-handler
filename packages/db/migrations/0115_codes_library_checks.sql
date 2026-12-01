-- B2 part 2: tariff columns, the customer's product library and standing instructions, code confirmation on lines, the extra customs-value inputs, the declaration header, and
-- the result of each customs check (pass / fail / not applicable, with the value seen).
-- Additive only. Rollback: packages/db/rollback/0115_codes_library_checks.down.sql.

ALTER TABLE tariff_line ADD COLUMN unit text, ADD COLUMN permit_authority text, ADD COLUMN notes text;
CREATE INDEX tariff_line_fts ON tariff_line USING gin (to_tsvector('english', coalesce(description_en, '')));

-- A line's code is confirmed by the declarant (never by whoever prepared it); changing the code clears the confirmation.
ALTER TABLE declaration_line ADD COLUMN code_confirmed_by text, ADD COLUMN code_confirmed_at timestamptz, ADD COLUMN code_override_reason text, ADD COLUMN code_suggested text;

ALTER TABLE customs_valuation
  ADD COLUMN origin_charges numeric CHECK (origin_charges IS NULL OR origin_charges >= 0),
  ADD COLUMN inland_place boolean NOT NULL DEFAULT false,
  ADD COLUMN place_beyond_port boolean NOT NULL DEFAULT false,
  ADD COLUMN post_arrival_transport numeric CHECK (post_arrival_transport IS NULL OR post_arrival_transport >= 0),
  ADD COLUMN included_duty_vat numeric CHECK (included_duty_vat IS NULL OR included_duty_vat >= 0),
  ADD COLUMN shown_separately boolean NOT NULL DEFAULT false,
  ADD COLUMN separately_evidence text;

CREATE TABLE declaration_header (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  job_id       uuid NOT NULL,
  manifest_no  text,
  rotation_no  text,
  arrival_date date,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('declaration_header');
GRANT SELECT, INSERT, UPDATE ON declaration_header TO marsa_app;

-- The customer's product library: a product this customer ships, with the code a declarant confirmed for it.
CREATE TABLE customer_product (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  customer_key   text NOT NULL,
  description_key text NOT NULL,
  description_en text,
  description_ar text,
  hs_code        text NOT NULL CHECK (hs_code ~ '^[0-9]{12}$'),
  confirmed_by   text NOT NULL,
  confirmed_at   timestamptz NOT NULL DEFAULT now(),
  last_job_id    uuid,
  uses           integer NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, customer_key, description_key)
);
SELECT app_enable_tenant_rls('customer_product');
GRANT SELECT, INSERT, UPDATE ON customer_product TO marsa_app;

-- Customer standing instructions: free text plus structured rules, one row per version.
CREATE TABLE customer_instruction (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  customer_key text NOT NULL,
  version      integer NOT NULL CHECK (version >= 1),
  text         text NOT NULL DEFAULT '',
  rules        jsonb NOT NULL DEFAULT '[]',
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, customer_key, version)
);
SELECT app_enable_tenant_rls('customer_instruction');
GRANT SELECT, INSERT ON customer_instruction TO marsa_app;

-- One row per check and subject of a job: what was looked at and what it found.
CREATE TABLE customs_check (
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  job_id      uuid NOT NULL,
  rule_id     text NOT NULL,
  subject_key text NOT NULL DEFAULT '',
  status      text NOT NULL CHECK (status IN ('pass', 'fail', 'na')),
  severity    text NOT NULL CHECK (severity IN ('critical', 'high', 'medium')),
  title       text NOT NULL,
  detail      text NOT NULL DEFAULT '',
  seen        jsonb NOT NULL DEFAULT '{}',
  documents   jsonb NOT NULL DEFAULT '[]',
  finding_id  uuid,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id, rule_id, subject_key),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('customs_check');
GRANT SELECT, INSERT, UPDATE, DELETE ON customs_check TO marsa_app;
