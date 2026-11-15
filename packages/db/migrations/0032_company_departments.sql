-- 0032_company_departments: each company decides how its work is grouped into departments.
--
-- * The unit of work in the job chain is now the FUNCTION (the column is still called `department` on job, job_handoff,
--   app_user, auth_token for compatibility): sales | documentation | operations | customs | transport | accounts.
--   'documentation' is new: it was the first half of Operations (collecting and checking the shipping documents).
--   Chain: sales -> documentation -> operations -> customs / transport -> accounts.
-- * company_department: a department a company defines (name + the functions it covers). A function belongs to exactly one
--   department of a company (the API enforces it). A person belongs to one department (app_user.company_department_id) and
--   sees and works the jobs of every function that department covers. app_user.department stays as the person's primary function.
-- * company_setting.departments_confirmed_at: null for a company still to run the setup wizard. Existing companies are
--   marked confirmed, given today's five departments, and nothing changes for them (Operations and documentation = one department).
-- * Existing jobs: Operations jobs at "Shipment file opened" become Documentation jobs; at "Documents in order" they become
--   Operations jobs at the new first step "Awaiting departure". Hand-off history is rewritten to match.
-- Rollback: packages/db/rollback/0032_company_departments.down.sql.

-- The function list now has six values everywhere it is checked.
ALTER TABLE app_user DROP CONSTRAINT app_user_department_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_department_check CHECK (department IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE auth_token DROP CONSTRAINT auth_token_department_check;
ALTER TABLE auth_token ADD CONSTRAINT auth_token_department_check CHECK (department IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job DROP CONSTRAINT job_current_department_check;
ALTER TABLE job ADD CONSTRAINT job_current_department_check CHECK (current_department IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job DROP CONSTRAINT job_hs_set_by_check;
ALTER TABLE job ADD CONSTRAINT job_hs_set_by_check CHECK (hs_set_by IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job_handoff DROP CONSTRAINT job_handoff_from_department_check;
ALTER TABLE job_handoff ADD CONSTRAINT job_handoff_from_department_check CHECK (from_department IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job_handoff DROP CONSTRAINT job_handoff_to_department_check;
ALTER TABLE job_handoff ADD CONSTRAINT job_handoff_to_department_check CHECK (to_department IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));
ALTER TABLE job_charge DROP CONSTRAINT job_charge_source_dept_check;
ALTER TABLE job_charge ADD CONSTRAINT job_charge_source_dept_check CHECK (source_dept IN ('sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'));

CREATE TABLE company_department (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  functions   text[] NOT NULL CHECK (cardinality(functions) >= 1 AND functions <@ ARRAY['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts']::text[]),
  position    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX company_department_name_uq ON company_department (tenant_id, lower(btrim(name)));

ALTER TABLE company_setting ADD COLUMN departments_confirmed_at timestamptz;
ALTER TABLE app_user ADD COLUMN company_department_id uuid;
ALTER TABLE auth_token ADD COLUMN company_department_id uuid;

-- Existing companies: today's five departments, one-to-one (Operations and documentation stays one department).
INSERT INTO company_department (tenant_id, name, functions, position)
SELECT t.tenant_id, d.name, d.functions, d.position
FROM tenant_directory t
CROSS JOIN (VALUES
  ('Sales and customer service', ARRAY['sales']::text[], 0),
  ('Operations and documentation', ARRAY['documentation', 'operations']::text[], 1),
  ('Customs clearance', ARRAY['customs']::text[], 2),
  ('Transport', ARRAY['transport']::text[], 3),
  ('Accounts', ARRAY['accounts']::text[], 4)
) AS d(name, functions, position);

ALTER TABLE company_setting NO FORCE ROW LEVEL SECURITY;
INSERT INTO company_setting (tenant_id, departments_confirmed_at) SELECT tenant_id, now() FROM tenant_directory ON CONFLICT (tenant_id) DO NOTHING;
UPDATE company_setting SET departments_confirmed_at = now() WHERE departments_confirmed_at IS NULL;
ALTER TABLE company_setting FORCE ROW LEVEL SECURITY;

ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
UPDATE app_user u SET company_department_id = d.id
  FROM company_department d WHERE d.tenant_id = u.tenant_id AND u.department IS NOT NULL AND u.department = ANY (d.functions) AND d.position = CASE u.department
    WHEN 'sales' THEN 0 WHEN 'documentation' THEN 1 WHEN 'operations' THEN 1 WHEN 'customs' THEN 2 WHEN 'transport' THEN 3 ELSE 4 END;
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
UPDATE auth_token u SET company_department_id = d.id
  FROM company_department d WHERE d.tenant_id = u.tenant_id AND u.department IS NOT NULL AND u.department = ANY (d.functions) AND d.position = CASE u.department
    WHEN 'sales' THEN 0 WHEN 'documentation' THEN 1 WHEN 'operations' THEN 1 WHEN 'customs' THEN 2 WHEN 'transport' THEN 3 ELSE 4 END;

ALTER TABLE app_user ADD CONSTRAINT app_user_company_department_fk FOREIGN KEY (tenant_id, company_department_id) REFERENCES company_department (tenant_id, id);
ALTER TABLE auth_token ADD CONSTRAINT auth_token_company_department_fk FOREIGN KEY (tenant_id, company_department_id) REFERENCES company_department (tenant_id, id);
SELECT app_enable_tenant_rls('company_department');
GRANT SELECT, INSERT, UPDATE, DELETE ON company_department TO marsa_app;

-- Existing jobs follow the split of Operations.
ALTER TABLE job NO FORCE ROW LEVEL SECURITY;
ALTER TABLE job_handoff NO FORCE ROW LEVEL SECURITY;
-- Jobs that had passed "Documents in order" now wait for departure in Operations.
UPDATE job SET stage = 'awaiting_departure' WHERE current_department = 'operations' AND stage = 'documents';
-- Jobs still collecting documents now belong to Documentation.
UPDATE job SET current_department = 'documentation' WHERE current_department = 'operations' AND stage = 'file_opened';
-- Sales used to hand to Operations; it now hands to Documentation, which hands to Operations once the documents are in order.
UPDATE job_handoff SET to_department = 'documentation' WHERE from_department = 'sales' AND to_department = 'operations';
INSERT INTO job_handoff (tenant_id, job_id, from_department, to_department, handed_by, note, created_at)
SELECT h.tenant_id, h.job_id, 'documentation', 'operations', 'system:migration-0032', 'Documents were in order', h.created_at + interval '1 millisecond'
FROM job_handoff h JOIN job j ON j.tenant_id = h.tenant_id AND j.id = h.job_id
WHERE h.from_department = 'sales' AND h.to_department = 'documentation' AND j.current_department <> 'documentation' AND j.current_department <> 'sales';
ALTER TABLE job FORCE ROW LEVEL SECURITY;
ALTER TABLE job_handoff FORCE ROW LEVEL SECURITY;
