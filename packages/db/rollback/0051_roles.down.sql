-- Restores the 0007 visibility function (policies keep pointing at it), drops the coordinator table, moves people back.
-- Run as marsa_owner, then: DELETE FROM schema_migration WHERE name = '0051_roles.sql';
CREATE OR REPLACE FUNCTION app_shipment_visible(sid uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT app_scope_all()
        OR (current_setting('app.shipment_scope', true) = 'assigned' AND EXISTS (
              SELECT 1 FROM shipment_participant p
              WHERE p.shipment_id = sid AND p.user_id = app_current_user() AND p.removed_at IS NULL))
  $$;
DROP TABLE IF EXISTS sales_coordinator_assignment;
ALTER TABLE company_setting DROP COLUMN IF EXISTS coordinator_sees_margins;
ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
ALTER TABLE shipment NO FORCE ROW LEVEL SECURITY;
UPDATE app_user SET role = 'documentation' WHERE role = 'operations';
UPDATE app_user SET role = 'sales_manager' WHERE role = 'sales_coordinator';
UPDATE auth_token SET role = 'documentation' WHERE role = 'operations';
UPDATE auth_token SET role = 'sales_manager' WHERE role = 'sales_coordinator';
UPDATE shipment SET deleted_by_role = 'documentation' WHERE deleted_by_role = 'operations';
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
ALTER TABLE shipment FORCE ROW LEVEL SECURITY;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check
  CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer', 'staff'));
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check
  CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer', 'staff'));
