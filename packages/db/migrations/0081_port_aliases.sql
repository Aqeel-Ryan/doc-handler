-- 0081_port_aliases: additive. Ports are normalised to UN/LOCODE (ref_unlocode).
-- * port_alias: a company's own names for a port ("Doha port" -> QAHMD), saved when a person confirms a suggestion. They win over the reference names, so a company can say
--   what it means by a name.
-- * rate_line.origin_code / destination_code, rate_surcharge.origin_code / destination_code: the UN/LOCODE of each port, when known (a person confirms the uncertain ones).
-- Rollback: packages/db/rollback/0081_port_aliases.down.sql.
CREATE TABLE port_alias (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  alias_key  text NOT NULL CHECK (length(alias_key) BETWEEN 2 AND 120),
  alias      text NOT NULL,
  code       text NOT NULL CHECK (code ~ '^[A-Z]{2}[A-Z2-9]{3}$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, alias_key)
);
SELECT app_enable_tenant_rls('port_alias');
GRANT SELECT, INSERT, UPDATE (code, created_by, created_at), DELETE ON port_alias TO marsa_app;

ALTER TABLE rate_line ADD COLUMN origin_code text CHECK (origin_code IS NULL OR origin_code ~ '^[A-Z]{2}[A-Z2-9]{3}$'), ADD COLUMN destination_code text CHECK (destination_code IS NULL OR destination_code ~ '^[A-Z]{2}[A-Z2-9]{3}$');
ALTER TABLE rate_surcharge ADD COLUMN origin_code text CHECK (origin_code IS NULL OR origin_code ~ '^[A-Z]{2}[A-Z2-9]{3}$'), ADD COLUMN destination_code text CHECK (destination_code IS NULL OR destination_code ~ '^[A-Z]{2}[A-Z2-9]{3}$');
CREATE INDEX rate_line_codes_idx ON rate_line (tenant_id, origin_code, destination_code, mode);
