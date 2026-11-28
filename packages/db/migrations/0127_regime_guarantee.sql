-- B5 follow-ups: the regime is only SUGGESTED until a declarant confirms it; a guarantee for the regimes that suspend duty; when the goods left again (the re-export deadline alert stops).
-- Additive. Rollback: packages/db/rollback/0127_regime_guarantee.down.sql.
ALTER TABLE customs_declaration ADD COLUMN regime_confirmed_by text, ADD COLUMN regime_confirmed_at timestamptz;
-- A declaration already filed or approved was acted on by a person: it counts as confirmed.
UPDATE customs_declaration SET regime_confirmed_by = COALESCE(approved_by, submitted_by, 'system:migration'), regime_confirmed_at = COALESCE(approved_at, submitted_at, now()) WHERE status NOT IN ('draft', 'ready') OR approved_by IS NOT NULL OR kind_manual;
ALTER TABLE declaration_header ADD COLUMN reexported_on date;
CREATE TABLE declaration_guarantee (
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  job_id      uuid NOT NULL REFERENCES job (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('bank_guarantee', 'cash_deposit', 'bond', 'other')),
  reference   text NOT NULL,
  issuer      text,
  amount      numeric(14, 2) NOT NULL CHECK (amount >= 0),
  currency    char(3) NOT NULL,
  valid_until date NOT NULL,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id)
);
SELECT app_enable_tenant_rls('declaration_guarantee');
GRANT SELECT, INSERT, UPDATE, DELETE ON declaration_guarantee TO marsa_app;
