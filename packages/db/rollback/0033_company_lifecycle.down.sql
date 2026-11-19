-- Rollback of 0033_company_lifecycle. Operator accounts, their sessions and their audit trail are deleted; closed companies lose
-- their closed status (they would sign in again), so reopen or purge them first if that matters.
DROP TABLE platform_audit;
DROP FUNCTION platform_audit_immutable();
DROP TABLE platform_session;
DROP TABLE platform_operator;
CREATE OR REPLACE FUNCTION app_user_keep_last_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'owner' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = OLD.tenant_id AND u.id <> OLD.id AND u.role = 'owner' AND u.status = 'active')
  THEN
    RAISE EXCEPTION 'last_owner: the last Owner cannot be removed or changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
ALTER TABLE app_user DROP COLUMN deactivated_reason;
DROP TRIGGER tenant_directory_rename ON tenant;
CREATE OR REPLACE FUNCTION app_tenant_directory_add() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO tenant_directory (tenant_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE UPDATE ON tenant_directory FROM marsa_app;
ALTER TABLE tenant_directory DROP COLUMN created_at, DROP COLUMN purged_at, DROP COLUMN purge_after, DROP COLUMN status_at,
  DROP COLUMN status_by, DROP COLUMN status_reason, DROP COLUMN status, DROP COLUMN name;
