-- Reverses 0006_auth. DELETES every user, session, invite and service login. Run as marsa_owner, then
-- remove the row from schema_migration:  DELETE FROM schema_migration WHERE name = '0006_auth.sql';
DROP TABLE IF EXISTS company_setting, service_account, auth_token, auth_session, auth_credential;
DROP TRIGGER IF EXISTS app_user_last_owner ON app_user;
DROP FUNCTION IF EXISTS app_user_keep_last_owner();
DROP TABLE IF EXISTS app_user;
