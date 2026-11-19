DELETE FROM tenant_entitlement WHERE module IN ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'invoices', 'insights');
ALTER TABLE tenant_entitlement DROP COLUMN IF EXISTS plan, DROP COLUMN IF EXISTS limits, DROP COLUMN IF EXISTS starts_at, DROP COLUMN IF EXISTS ends_at;
ALTER TABLE tenant_entitlement DROP CONSTRAINT IF EXISTS tenant_entitlement_module_check;
ALTER TABLE tenant_entitlement ADD CONSTRAINT tenant_entitlement_module_check CHECK (module IN ('consistency', 'requirements', 'tracking'));
