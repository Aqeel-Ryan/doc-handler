-- 0055_default_module: the module a person lands in after signing in (their own choice; null = by role). Rollback: packages/db/rollback/0055_default_module.down.sql.
ALTER TABLE app_user ADD COLUMN default_module text CHECK (default_module IS NULL OR default_module IN ('inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights'));
