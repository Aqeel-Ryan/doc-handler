-- B2: the lines of a customs declaration and the customs value of a job.
--
-- * declaration_line: one row per goods line (description in English and Arabic, 12-digit code, origin, quantity, value, weights), entered by the declarant or filled from the
--   invoice's extracted lines (source says which). A line with no code is allowed while the worksheet is a draft; the check that every line has one is a worksheet problem.
-- * customs_valuation: what is needed to build the customs value (CIF) from the invoice terms: freight and insurance (in the invoice currency), the exchange rate to the
--   country's customs currency WITH its source and date (never a default), other costs with their note.
-- Additive only. Rollback: packages/db/rollback/0114_declaration_lines.down.sql.

CREATE TABLE declaration_line (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  job_id         uuid NOT NULL,
  line_no        integer NOT NULL CHECK (line_no >= 1),
  description_en text,
  description_ar text,
  hs_code        text CHECK (hs_code IS NULL OR hs_code ~ '^[0-9]{12}$'),
  origin_country char(2) CHECK (origin_country IS NULL OR origin_country ~ '^[A-Z]{2}$'),
  quantity       numeric CHECK (quantity IS NULL OR quantity >= 0),
  unit           text,
  value          numeric CHECK (value IS NULL OR value >= 0),
  net_weight_kg  numeric CHECK (net_weight_kg IS NULL OR net_weight_kg >= 0),
  source         text NOT NULL DEFAULT 'person' CHECK (source IN ('person', 'invoice')),
  updated_by     text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id, line_no),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('declaration_line');
GRANT SELECT, INSERT, UPDATE, DELETE ON declaration_line TO marsa_app;

CREATE TABLE customs_valuation (
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  job_id             uuid NOT NULL,
  incoterm           text CHECK (incoterm IS NULL OR incoterm ~ '^[A-Z]{3}$'),
  currency           char(3),
  freight            numeric CHECK (freight IS NULL OR freight >= 0),
  insurance          numeric CHECK (insurance IS NULL OR insurance >= 0),
  other_costs        numeric CHECK (other_costs IS NULL OR other_costs >= 0),
  other_note         text,
  exchange_rate      numeric CHECK (exchange_rate IS NULL OR exchange_rate > 0),
  rate_source        text,
  rate_date          date,
  updated_by         text NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('customs_valuation');
GRANT SELECT, INSERT, UPDATE ON customs_valuation TO marsa_app;
