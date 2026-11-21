-- Phase 9: a unique inbound address per company, so a new company can forward its mail instead of connecting a mailbox. Like channel_registry it sits OUTSIDE row-level security (an
-- inbound webhook has no tenant and must find the company from the address): it holds the random local part and the tenant id, nothing else. A hit is looked up by local part only.
-- Rollback: packages/db/rollback/0087_inbound_address.down.sql.
CREATE TABLE inbound_address (
  tenant_id  uuid PRIMARY KEY REFERENCES tenant (id),
  local_part text NOT NULL UNIQUE CHECK (local_part ~ '^in-[a-z2-7]{12}$'),
  enabled    boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE (enabled) ON inbound_address TO marsa_app;
