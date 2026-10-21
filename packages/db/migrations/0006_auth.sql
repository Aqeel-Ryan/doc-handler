-- 0006_auth: people, sign-in, sessions, invites, service logins, per-company settings.
--
-- app_user and company_setting are tenant data (standard tenant RLS).
-- The credential, session, token and service-login tables are looked up BEFORE the tenant is known
-- (by email, or by the hash of a cookie or bearer token), so they carry no RLS. They hold only
-- hashes: Argon2id password hashes and SHA-256 of random tokens; never a raw token. The app role may
-- read, insert and update them, never delete (sessions and tokens are revoked or used, not removed).
-- Rollback: packages/db/rollback/0006_auth.down.sql (drops users and sessions).

CREATE TABLE app_user (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenant (id),
  email               text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%'),
  -- Proven: a connected mailbox showed this address, or (development seed only) set by the seed.
  email_verified_at   timestamptz,
  display_name        text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  role                text NOT NULL CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer')),
  shipment_scope      text NOT NULL CHECK (shipment_scope IN ('all', 'assigned')),
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  onboarding_done_at  timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          text,
  UNIQUE (email),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('app_user');

-- The last active Owner of a company can never be demoted, deactivated or removed.
CREATE FUNCTION app_user_keep_last_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'owner' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = OLD.tenant_id AND u.id <> OLD.id AND u.role = 'owner' AND u.status = 'active')
  THEN
    RAISE EXCEPTION 'last_owner: the last Owner cannot be removed or changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER app_user_last_owner BEFORE UPDATE OR DELETE ON app_user
  FOR EACH ROW EXECUTE FUNCTION app_user_keep_last_owner();

CREATE TABLE auth_credential (
  user_id              uuid PRIMARY KEY REFERENCES app_user (id),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  email                text NOT NULL UNIQUE,
  password_hash        text NOT NULL,           -- Argon2id, PHC string
  failed_count         int NOT NULL DEFAULT 0,
  locked_until         timestamptz,
  password_changed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_session (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    char(64) NOT NULL UNIQUE,      -- sha256(cookie value)
  csrf_hash     char(64) NOT NULL,             -- sha256(CSRF token); the browser sends the token in a header
  user_id       uuid NOT NULL REFERENCES app_user (id),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,          -- absolute limit
  revoked_at    timestamptz,
  ip            text,
  user_agent    text
);
CREATE INDEX auth_session_user_idx ON auth_session (user_id) WHERE revoked_at IS NULL;

-- One-time links. Invites are copied by the Owner (no email is sent). Single use, hashed, expiring.
CREATE TABLE auth_token (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    char(64) NOT NULL UNIQUE,
  purpose       text NOT NULL CHECK (purpose IN ('invite')),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  email         text NOT NULL CHECK (email = lower(btrim(email))),
  role          text NOT NULL CHECK (role IN ('owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer')),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  revoked_at    timestamptz
);

-- Machine logins (integrations, the mail worker). Audit actor: service:<name>. Rotated by the Owner.
CREATE TABLE service_account (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  name          text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  token_hash    char(64) UNIQUE,
  permissions   text[] NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text NOT NULL,
  rotated_at    timestamptz,
  revoked_at    timestamptz,
  UNIQUE (tenant_id, name)
);

-- Per-company settings (named company_setting: an unrelated, empty tenant_setting table exists in some
-- development databases from an earlier draft and is left alone). Sandbox is ON unless the Owner switches it off (never from env or seed).
CREATE TABLE company_setting (
  tenant_id        uuid PRIMARY KEY REFERENCES tenant (id),
  sandbox_mode     boolean NOT NULL DEFAULT true,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       text
);
SELECT app_enable_tenant_rls('company_setting');

GRANT SELECT, INSERT, UPDATE ON app_user, company_setting TO marsa_app;
GRANT SELECT, INSERT, UPDATE ON auth_credential, auth_session, auth_token, service_account TO marsa_app;
