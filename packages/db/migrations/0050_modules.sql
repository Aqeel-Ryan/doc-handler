-- 0050_modules: the eight sellable modules (inbox, documents, bookings, quotes, customs, tracking, invoices, insights).
--
-- Adds plan, limits and start/end dates to tenant_entitlement and lets the table hold the new module names. The three old
-- names (consistency, requirements) stay valid so no row is deleted or rewritten; the code reads only the new names.
-- Every company that exists today is given all eight modules, so nothing it can do now stops working. New companies are given
-- their modules by registration (packages/access/src/auth.ts) until billing (Phase 9) decides.
-- Rollback: packages/db/rollback/0050_modules.down.sql.

ALTER TABLE tenant_entitlement DROP CONSTRAINT IF EXISTS tenant_entitlement_module_check;
ALTER TABLE tenant_entitlement ADD CONSTRAINT tenant_entitlement_module_check CHECK (module IN
  ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights', 'consistency', 'requirements'));
ALTER TABLE tenant_entitlement
  ADD COLUMN plan      text,
  ADD COLUMN limits    jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN starts_at timestamptz,
  ADD COLUMN ends_at   timestamptz;

INSERT INTO tenant_entitlement (tenant_id, module, enabled)
SELECT t.id, m.module, true
FROM tenant t CROSS JOIN (VALUES ('inbox'), ('documents'), ('bookings'), ('quotes'), ('customs'), ('tracking'), ('invoices'), ('insights')) AS m (module)
-- 'tracking' already exists as a flag nobody read (tracking routes were never gated); switch it on so those companies keep the page.
ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = true WHERE tenant_entitlement.module = 'tracking';
