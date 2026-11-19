-- 0052_auth_hardening: email verification, real password reset, and TOTP two-step sign-in. Replaces the development-only password reset.
--
-- * auth_one_time: emailed single-use links (verify an email address, reset a password). Only the SHA-256 of the token is kept.
--   Looked up by token BEFORE the company is known, so (like the other sign-in tables) no row-level security.
-- * app_user.verification_required: true for everyone from now on. People who already exist keep signing in as before (false for them).
-- * user_mfa / user_recovery_code: the second step. The TOTP secret is stored encrypted (AES-256-GCM, key MFA_KEY); recovery codes only as hashes.
-- * auth_mfa_challenge: the half-signed-in state between the password and the code. Five wrong codes burn it.
-- * company_setting.mfa_required: when on, a person without a second step is held on the Account page until they set one up.
-- Rollback: packages/db/rollback/0052_auth_hardening.down.sql.

CREATE TABLE auth_one_time (
  token_hash  char(64) PRIMARY KEY,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email', 'password_reset')),
  user_id     uuid NOT NULL REFERENCES app_user (id),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  email       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX auth_one_time_user_idx ON auth_one_time (user_id, purpose) WHERE used_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON auth_one_time TO marsa_app;

ALTER TABLE app_user ADD COLUMN verification_required boolean NOT NULL DEFAULT true;
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
UPDATE app_user SET verification_required = false;
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;

CREATE TABLE user_mfa (
  user_id            uuid PRIMARY KEY REFERENCES app_user (id),
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  secret_ciphertext  text NOT NULL,
  confirmed_at       timestamptz,
  last_step          bigint,
  created_at         timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('user_mfa');
CREATE TABLE user_recovery_code (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  user_id    uuid NOT NULL REFERENCES app_user (id),
  code_hash  char(64) NOT NULL,
  used_at    timestamptz,
  UNIQUE (user_id, code_hash)
);
SELECT app_enable_tenant_rls('user_recovery_code');
GRANT SELECT, INSERT, UPDATE, DELETE ON user_mfa, user_recovery_code TO marsa_app;

CREATE TABLE auth_mfa_challenge (
  token_hash  char(64) PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES app_user (id),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  ip          text
);
GRANT SELECT, INSERT, UPDATE, DELETE ON auth_mfa_challenge TO marsa_app;

ALTER TABLE company_setting ADD COLUMN mfa_required boolean NOT NULL DEFAULT false;
