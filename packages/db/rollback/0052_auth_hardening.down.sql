ALTER TABLE company_setting DROP COLUMN IF EXISTS mfa_required;
DROP TABLE IF EXISTS auth_mfa_challenge;
DROP TABLE IF EXISTS user_recovery_code;
DROP TABLE IF EXISTS user_mfa;
ALTER TABLE app_user DROP COLUMN IF EXISTS verification_required;
DROP TABLE IF EXISTS auth_one_time;
