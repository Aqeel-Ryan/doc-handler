-- Rollback of 0032_company_departments. Departments the companies defined are lost; Documentation jobs go back to Operations.
-- Anyone whose only function is 'documentation' is moved to 'operations' first (the narrowed check would refuse them).
ALTER TABLE job NO FORCE ROW LEVEL SECURITY;
ALTER TABLE job_handoff NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
ALTER TABLE job_charge NO FORCE ROW LEVEL SECURITY;
DELETE FROM job_handoff WHERE handed_by = 'system:migration-0032';
UPDATE job_handoff SET to_department = 'operations' WHERE to_department = 'documentation';
UPDATE job_handoff SET from_department = 'operations' WHERE from_department = 'documentation';
UPDATE job SET stage = 'documents' WHERE current_department = 'operations' AND stage = 'awaiting_departure';
UPDATE job SET current_department = 'operations' WHERE current_department = 'documentation';
UPDATE job SET hs_set_by = 'operations' WHERE hs_set_by = 'documentation';
UPDATE job_charge SET source_dept = 'operations' WHERE source_dept = 'documentation';
UPDATE app_user SET department = 'operations' WHERE department = 'documentation';
UPDATE auth_token SET department = 'operations' WHERE department = 'documentation';
ALTER TABLE job FORCE ROW LEVEL SECURITY;
ALTER TABLE job_handoff FORCE ROW LEVEL SECURITY;
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
ALTER TABLE job_charge FORCE ROW LEVEL SECURITY;

ALTER TABLE auth_token DROP CONSTRAINT auth_token_company_department_fk;
ALTER TABLE app_user DROP CONSTRAINT app_user_company_department_fk;
ALTER TABLE auth_token DROP COLUMN company_department_id;
ALTER TABLE app_user DROP COLUMN company_department_id;
ALTER TABLE company_setting DROP COLUMN departments_confirmed_at;
DROP TABLE company_department;

ALTER TABLE job_charge DROP CONSTRAINT job_charge_source_dept_check;
ALTER TABLE job_charge ADD CONSTRAINT job_charge_source_dept_check CHECK (source_dept IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job_handoff DROP CONSTRAINT job_handoff_to_department_check;
ALTER TABLE job_handoff ADD CONSTRAINT job_handoff_to_department_check CHECK (to_department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job_handoff DROP CONSTRAINT job_handoff_from_department_check;
ALTER TABLE job_handoff ADD CONSTRAINT job_handoff_from_department_check CHECK (from_department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job DROP CONSTRAINT job_hs_set_by_check;
ALTER TABLE job ADD CONSTRAINT job_hs_set_by_check CHECK (hs_set_by IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job DROP CONSTRAINT job_current_department_check;
ALTER TABLE job ADD CONSTRAINT job_current_department_check CHECK (current_department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE auth_token DROP CONSTRAINT auth_token_department_check;
ALTER TABLE auth_token ADD CONSTRAINT auth_token_department_check CHECK (department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE app_user DROP CONSTRAINT app_user_department_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_department_check CHECK (department IN ('sales', 'operations', 'customs', 'transport', 'accounts'));
