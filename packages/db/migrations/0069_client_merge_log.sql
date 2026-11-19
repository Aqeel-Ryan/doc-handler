-- 0069_client_merge_log: additive. Every client merge keeps what it changed, so it can be undone: the loser's own details, what the winner had before, the
-- aliases the merge added, and the bookings it moved. Nothing existing is changed or dropped.
-- Rollback: packages/db/rollback/0069_client_merge_log.down.sql.
CREATE TABLE client_merge (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  winner_id  uuid NOT NULL,
  loser_id   uuid NOT NULL,
  snapshot   jsonb NOT NULL,
  merged_by  text NOT NULL,
  merged_at  timestamptz NOT NULL DEFAULT now(),
  undone_by  text,
  undone_at  timestamptz,
  FOREIGN KEY (tenant_id, winner_id) REFERENCES client (tenant_id, id),
  FOREIGN KEY (tenant_id, loser_id) REFERENCES client (tenant_id, id)
);
SELECT app_enable_tenant_rls('client_merge');
CREATE INDEX client_merge_idx ON client_merge (tenant_id, merged_at DESC);
GRANT SELECT, INSERT, UPDATE ON client_merge TO marsa_app;
GRANT UPDATE (cr_no, tax_no, domains, emails, merged_into) ON client TO marsa_app;
