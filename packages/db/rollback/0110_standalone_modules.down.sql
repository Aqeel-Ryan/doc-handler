-- The new module names go; the old rows were never touched. A company that only has the new names loses them.
UPDATE tenant_plan SET extra_modules = ARRAY(SELECT x FROM unnest(extra_modules) x WHERE x NOT IN ('sales', 'ops_docs', 'transport', 'accounts'));
DELETE FROM plan_module WHERE module IN ('sales', 'ops_docs', 'transport', 'accounts');
ALTER TABLE plan_module DROP CONSTRAINT IF EXISTS plan_module_module_check;
ALTER TABLE plan_module ADD CONSTRAINT plan_module_module_check CHECK (module IN ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights'));
DELETE FROM tenant_entitlement WHERE module IN ('sales', 'ops_docs', 'transport', 'accounts');
ALTER TABLE tenant_entitlement DROP COLUMN IF EXISTS changed_at, DROP COLUMN IF EXISTS changed_by, DROP COLUMN IF EXISTS status;
ALTER TABLE tenant_entitlement DROP CONSTRAINT IF EXISTS tenant_entitlement_module_check;
ALTER TABLE tenant_entitlement ADD CONSTRAINT tenant_entitlement_module_check CHECK (module IN
  ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights', 'consistency', 'requirements'));
