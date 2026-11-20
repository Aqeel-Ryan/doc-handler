-- Rolls back 0074: the sanctions-officer capability is taken from everyone first (the owner role is subject to FORCE RLS, hence the toggle).
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
UPDATE app_user SET capabilities = array_remove(capabilities, 'sanctions_officer');
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
ALTER TABLE app_user DROP CONSTRAINT app_user_capabilities_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_capabilities_check CHECK (capabilities <@ ARRAY['declarant']);
