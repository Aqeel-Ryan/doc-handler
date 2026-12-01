ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
UPDATE app_user SET role = 'operations' WHERE role = 'customs_declarant';
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
UPDATE auth_token SET role = 'operations' WHERE role = 'customs_declarant';
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check
  CHECK (role IN ('owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'finance', 'viewer', 'staff'));
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check
  CHECK (role IN ('owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'finance', 'viewer', 'staff'));
