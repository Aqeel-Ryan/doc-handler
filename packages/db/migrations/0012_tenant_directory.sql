-- 0012: lets the worker find companies without a tenant context, so it can pick up documents whose reading
-- job was lost (Redis flushed or reset while a document waited) instead of leaving them "being read" forever.
-- tenant itself is under row-level security; this table holds only the id (no name). Filled from existing
-- companies here and kept in step by a trigger. The worker then opens each company inside its own tenant.
CREATE TABLE tenant_directory (
  tenant_id uuid PRIMARY KEY REFERENCES tenant (id)
);
-- Backfill: tenant is FORCE row-level secured even for its owner, so lift that for this one read. The
-- migration runs in one transaction; FORCE is back before it commits.
ALTER TABLE tenant NO FORCE ROW LEVEL SECURITY;
INSERT INTO tenant_directory (tenant_id) SELECT id FROM tenant;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;
CREATE FUNCTION app_tenant_directory_add() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO tenant_directory (tenant_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_directory_add AFTER INSERT ON tenant FOR EACH ROW EXECUTE FUNCTION app_tenant_directory_add();
GRANT SELECT ON tenant_directory TO marsa_app;
