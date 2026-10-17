-- Per-tenant rule tolerance overrides (Settings page) and the purge record.
-- Phase 1 has no roles: Settings and purge must become admin-only before a second user is added
-- (docs/DECISIONS.md D-24).

-- Overrides only the tolerance of a rule; rules/*.yaml stays the default and the source of the logic.
CREATE TABLE rule_override (
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  rule_id          text NOT NULL,
  tolerance_type   text NOT NULL CHECK (tolerance_type IN ('absolute', 'relative')),
  tolerance_value  numeric NOT NULL CHECK (tolerance_value >= 0),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       text,
  PRIMARY KEY (tenant_id, rule_id),
  CHECK (tolerance_type = 'absolute' OR tolerance_value <= 1)
);
SELECT app_enable_tenant_rls('rule_override');

-- What is left of a purged shipment: no document content, no filenames, no values.
CREATE TABLE purge_record (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  shipment_id          uuid NOT NULL,
  reference            text NOT NULL,
  shipment_created_at  timestamptz NOT NULL,
  archived_at          timestamptz NOT NULL,
  archived_by          text,
  purged_at            timestamptz NOT NULL DEFAULT now(),
  purged_by            text NOT NULL,
  retention_days       int NOT NULL,
  documents            int NOT NULL,
  files_deleted        int NOT NULL,
  files_failed         int NOT NULL DEFAULT 0,
  -- Storage keys (tenant/raw/<sha256>.<ext>, tenant/envelopes/<uuid>.json) not yet deleted; retried by every purge.
  pending_object_keys  text[] NOT NULL DEFAULT '{}'
);
SELECT app_enable_tenant_rls('purge_record');

GRANT SELECT, INSERT, UPDATE, DELETE ON rule_override TO marsa_app;
GRANT SELECT, INSERT, UPDATE ON purge_record TO marsa_app;
