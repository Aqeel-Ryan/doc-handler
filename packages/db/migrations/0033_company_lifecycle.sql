-- 0033_company_lifecycle: leaving a company, closing a company, and the platform operator (the app owner, outside any company).
--
-- * tenant_directory (no row-level security, so the sign-in, the worker and the operator can read it without a company) now also
--   holds the company's name and its status: active | suspended | closed | purged. Only an active company can sign in, hold a
--   session, use a service login or be worked by the timers. Closing keeps the data until purge_after (default 30 days); the
--   purge script (tools/scripts/purge-closed.ts) then deletes the company's data but keeps its audit entries and a blanked record.
-- * app_user.deactivated_reason: 'left' (they left), 'owner' (an Owner deactivated them), 'operator', 'company_closed'. Reopening a
--   closed company restores exactly the people deactivated by the closure.
-- * app_user_keep_last_owner is skipped inside a transaction that sets marsa.closing_company = 'on' (closing a company, or the
--   operator removing a company's last Owner). Nothing else sets it.
-- * platform_operator / platform_session / platform_audit: the app owner's own sign-in, outside every company. Operators are created
--   from the command line (pnpm operator:create), never from the web. platform_audit is append-only.
-- Rollback: packages/db/rollback/0033_company_lifecycle.down.sql.

ALTER TABLE tenant_directory ADD COLUMN name text;
ALTER TABLE tenant_directory ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed', 'purged'));
ALTER TABLE tenant_directory ADD COLUMN status_reason text;
ALTER TABLE tenant_directory ADD COLUMN status_by text;
ALTER TABLE tenant_directory ADD COLUMN status_at timestamptz;
ALTER TABLE tenant_directory ADD COLUMN purge_after timestamptz;
ALTER TABLE tenant_directory ADD COLUMN purged_at timestamptz;
ALTER TABLE tenant_directory ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
GRANT UPDATE ON tenant_directory TO marsa_app;

ALTER TABLE tenant NO FORCE ROW LEVEL SECURITY;
UPDATE tenant_directory d SET name = t.name, created_at = coalesce(t.created_at, d.created_at) FROM tenant t WHERE t.id = d.tenant_id;
ALTER TABLE tenant FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION app_tenant_directory_add() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO tenant_directory (tenant_id, name) VALUES (NEW.id, NEW.name) ON CONFLICT (tenant_id) DO UPDATE SET name = EXCLUDED.name;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_directory_rename AFTER UPDATE OF name ON tenant FOR EACH ROW EXECUTE FUNCTION app_tenant_directory_add();

ALTER TABLE app_user ADD COLUMN deactivated_reason text CHECK (deactivated_reason IN ('left', 'owner', 'operator', 'company_closed'));

CREATE OR REPLACE FUNCTION app_user_keep_last_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('marsa.closing_company', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF OLD.role = 'owner' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = OLD.tenant_id AND u.id <> OLD.id AND u.role = 'owner' AND u.status = 'active')
  THEN
    RAISE EXCEPTION 'last_owner: the last Owner cannot be removed or changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TABLE platform_operator (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE,
  display_name   text NOT NULL,
  password_hash  text NOT NULL,
  failed_count   int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  disabled_at    timestamptz
);
CREATE TABLE platform_session (
  token_hash    text PRIMARY KEY,
  csrf_hash     text NOT NULL,
  operator_id   uuid NOT NULL REFERENCES platform_operator (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  ip            text
);
CREATE TABLE platform_audit (
  id           bigserial PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  operator_id  uuid,
  actor        text NOT NULL,
  action       text NOT NULL,
  tenant_id    uuid,
  data         jsonb NOT NULL DEFAULT '{}'
);
CREATE FUNCTION platform_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'platform_audit is append-only'; END $$;
CREATE TRIGGER platform_audit_no_change BEFORE UPDATE OR DELETE ON platform_audit FOR EACH ROW EXECUTE FUNCTION platform_audit_immutable();
CREATE TRIGGER platform_audit_no_truncate BEFORE TRUNCATE ON platform_audit FOR EACH STATEMENT EXECUTE FUNCTION platform_audit_immutable();
GRANT SELECT, INSERT, UPDATE ON platform_operator, platform_session TO marsa_app;
GRANT SELECT, INSERT ON platform_audit TO marsa_app;
GRANT USAGE ON SEQUENCE platform_audit_id_seq TO marsa_app;
