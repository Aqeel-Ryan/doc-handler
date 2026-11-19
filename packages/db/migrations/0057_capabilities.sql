-- 0057_capabilities: a person can hold extra capabilities on top of their one role. First one: 'declarant' (may record a customs declaration as
-- filed), so an Owner, a Manager or an Operations person can also be the licensed declarant. The Customs declarant role stays as a shortcut.
-- Rollback: packages/db/rollback/0057_capabilities.down.sql.
ALTER TABLE app_user ADD COLUMN capabilities text[] NOT NULL DEFAULT '{}' CHECK (capabilities <@ ARRAY['declarant']);
