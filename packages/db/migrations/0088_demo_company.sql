-- Phase 9: a demo company. company_setting.demo marks a company whose data is FICTIONAL (made-up Qatar and GCC names, labelled in the app): the scenario player only runs there.
-- Rollback: packages/db/rollback/0088_demo_company.down.sql.
ALTER TABLE company_setting ADD COLUMN demo boolean NOT NULL DEFAULT false;
