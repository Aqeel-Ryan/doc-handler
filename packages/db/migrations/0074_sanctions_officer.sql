-- 0074_sanctions_officer: a second capability on top of a role: 'sanctions_officer' (may decide a sanctions hit). Additive: the allowed list of app_user.capabilities grows by one value.
-- Rollback: packages/db/rollback/0074_sanctions_officer.down.sql.
ALTER TABLE app_user DROP CONSTRAINT app_user_capabilities_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_capabilities_check CHECK (capabilities <@ ARRAY['declarant', 'sanctions_officer']);
