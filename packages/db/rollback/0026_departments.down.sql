-- Rollback of 0026_departments. Deletes jobs, hand-offs and the job timeline. People with role 'staff' must be
-- changed to another role first (the narrowed check would refuse them).
DROP TABLE job_event;
DROP TABLE job_handoff;
DROP TABLE job;
DROP TABLE tenant_counter;
ALTER TABLE auth_token DROP COLUMN department;
ALTER TABLE app_user DROP COLUMN department;
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer'));
ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer'));
