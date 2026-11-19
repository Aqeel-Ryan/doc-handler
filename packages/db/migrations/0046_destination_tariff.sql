-- 0046: the company's OWN destination charges per port, mode and container size (THC, delivery order, handling...), so that a quote that leaves out the
-- destination part can still be compared complete under FOB/FCA. The customer quotation's cost follows the compared price when it is complete, and
-- keeps the freight total, saying what is missing, when it is not (cost_basis).
-- Rollback: packages/db/rollback/0046_destination_tariff.down.sql.
CREATE TABLE destination_tariff (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenant (id),
  port            text NOT NULL CHECK (length(btrim(port)) BETWEEN 1 AND 120),
  mode            text CHECK (mode IN ('FCL', 'LCL')),
  container_type  text CHECK (container_type IS NULL OR length(container_type) BETWEEN 2 AND 12),
  label           text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  basis           text NOT NULL CHECK (basis IN ('per_container', 'per_cbm', 'per_bl', 'per_shipment')),
  currency        char(3) NOT NULL,
  amount          numeric NOT NULL CHECK (amount > 0),
  notes           text,
  updated_by      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('destination_tariff');
CREATE UNIQUE INDEX destination_tariff_line_uq ON destination_tariff (tenant_id, lower(btrim(port)), coalesce(mode, ''), coalesce(container_type, ''), lower(btrim(label)));
GRANT SELECT, INSERT, UPDATE, DELETE ON destination_tariff TO marsa_app;
ALTER TABLE customer_quote ADD COLUMN cost_basis text;
