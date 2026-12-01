-- 0054_customs_declarant: a Customs declarant role. Only this role may record a declaration as filed (permission declaration.file).
-- Rollback: packages/db/rollback/0054_customs_declarant.down.sql (declarants become Operations).
ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check
  CHECK (role IN ('owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'customs_declarant', 'finance', 'viewer', 'staff'));
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check
  CHECK (role IN ('owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'customs_declarant', 'finance', 'viewer', 'staff'));
