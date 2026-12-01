-- 0110_standalone_modules: ADDITIVE.
-- The sellable unit becomes the five department modules (sales, ops_docs, customs, transport, accounts); Core (inbox, reading and review, tasks, jobs, customers, sanctions, insights,
-- settings, audit, the assistant, channels) belongs to every company and is never a row. The old eight names stay in the table (never deleted, never read).
--   sales      <- quotes
--   ops_docs   <- documents, bookings or tracking (any of them)
--   customs    <- customs
--   transport  <- bookings (it had no module of its own: whoever had Bookings keeps trucking and gets Transport on, same status; the Owner can switch it off)
--   accounts   <- invoices
-- tenant_entitlement gains a status (trial / active / grace / off) so each module has its own state; grace is worked out from ends_at and the grace period, as for trials.
-- plan_module and tenant_plan.extra_modules get the new names beside the old ones.
-- Rollback: packages/db/rollback/0110_standalone_modules.down.sql.
ALTER TABLE tenant_entitlement DROP CONSTRAINT IF EXISTS tenant_entitlement_module_check;
ALTER TABLE tenant_entitlement ADD CONSTRAINT tenant_entitlement_module_check CHECK (module IN
  ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights', 'consistency', 'requirements', 'sales', 'ops_docs', 'transport', 'accounts'));
ALTER TABLE tenant_entitlement
  ADD COLUMN status     text NOT NULL DEFAULT 'active' CHECK (status IN ('trial', 'active', 'grace', 'off')),
  ADD COLUMN changed_by text,
  ADD COLUMN changed_at timestamptz;

INSERT INTO tenant_entitlement (tenant_id, module, enabled, plan, limits, starts_at, ends_at, status)
SELECT tenant_id, 'sales', enabled, plan, limits, starts_at, ends_at, CASE WHEN enabled THEN 'active' ELSE 'off' END FROM tenant_entitlement WHERE module = 'quotes'
ON CONFLICT (tenant_id, module) DO NOTHING;
INSERT INTO tenant_entitlement (tenant_id, module, enabled, starts_at, ends_at, status)
SELECT tenant_id, 'ops_docs', bool_or(enabled), min(starts_at), max(ends_at), CASE WHEN bool_or(enabled) THEN 'active' ELSE 'off' END
FROM tenant_entitlement WHERE module IN ('documents', 'bookings', 'tracking') GROUP BY tenant_id
ON CONFLICT (tenant_id, module) DO NOTHING;
INSERT INTO tenant_entitlement (tenant_id, module, enabled, plan, limits, starts_at, ends_at, status)
SELECT tenant_id, 'transport', enabled, plan, limits, starts_at, ends_at, CASE WHEN enabled THEN 'active' ELSE 'off' END FROM tenant_entitlement WHERE module = 'bookings'
ON CONFLICT (tenant_id, module) DO NOTHING;
INSERT INTO tenant_entitlement (tenant_id, module, enabled, plan, limits, starts_at, ends_at, status)
SELECT tenant_id, 'accounts', enabled, plan, limits, starts_at, ends_at, CASE WHEN enabled THEN 'active' ELSE 'off' END FROM tenant_entitlement WHERE module = 'invoices'
ON CONFLICT (tenant_id, module) DO NOTHING;

ALTER TABLE plan_module DROP CONSTRAINT IF EXISTS plan_module_module_check;
ALTER TABLE plan_module ADD CONSTRAINT plan_module_module_check CHECK (module IN
  ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights', 'sales', 'ops_docs', 'transport', 'accounts'));
INSERT INTO plan_module (plan_id, module, included, addon_price)
SELECT plan_id, 'sales', included, addon_price FROM plan_module WHERE module = 'quotes' ON CONFLICT (plan_id, module) DO NOTHING;
INSERT INTO plan_module (plan_id, module, included, addon_price)
SELECT plan_id, 'ops_docs', bool_or(included), min(addon_price) FROM plan_module WHERE module IN ('documents', 'bookings', 'tracking') GROUP BY plan_id ON CONFLICT (plan_id, module) DO NOTHING;
INSERT INTO plan_module (plan_id, module, included, addon_price)
SELECT plan_id, 'transport', included, addon_price FROM plan_module WHERE module = 'bookings' ON CONFLICT (plan_id, module) DO NOTHING;
INSERT INTO plan_module (plan_id, module, included, addon_price)
SELECT plan_id, 'accounts', included, addon_price FROM plan_module WHERE module = 'invoices' ON CONFLICT (plan_id, module) DO NOTHING;
INSERT INTO plan_module (plan_id, module, included, addon_price)
SELECT plan_id, 'customs', included, addon_price FROM plan_module WHERE module = 'customs' ON CONFLICT (plan_id, module) DO NOTHING;

UPDATE tenant_plan SET extra_modules = (SELECT array_agg(DISTINCT m) FROM unnest(extra_modules || ARRAY(
  SELECT CASE x WHEN 'quotes' THEN 'sales' WHEN 'invoices' THEN 'accounts' WHEN 'bookings' THEN 'ops_docs' WHEN 'documents' THEN 'ops_docs' WHEN 'tracking' THEN 'ops_docs' END FROM unnest(extra_modules) x
  UNION SELECT 'transport' FROM unnest(extra_modules) x WHERE x = 'bookings')) m WHERE m IS NOT NULL)
WHERE extra_modules && ARRAY['quotes', 'invoices', 'bookings', 'documents', 'tracking'];
