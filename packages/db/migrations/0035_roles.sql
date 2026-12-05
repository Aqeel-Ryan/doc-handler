-- 0035: four roles (docs/DECISIONS.md decisions 3, 12, 17; docs/plans/ROLES.md sections 2 and 8).
-- Roles: coordinator, manager, owner, admin. One role per login. The only exception is a flag the Admin sets on an Owner: also_coordinator.
-- Nobody sees "all RFQs": company_setting.rfq_visibility goes, and so does "coordinators may clear" (only reviewers the Owner named clear a sanctions hit).

-- ── roles ─────────────────────────────────────────────────────────────
ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE app_user ADD CONSTRAINT app_user_role_check CHECK (role IN ('owner', 'coordinator', 'manager', 'admin'));
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check CHECK (role IN ('owner', 'coordinator', 'manager', 'admin'));

-- An Owner the Admin marked as also a coordinator works RFQs under the coordinator rules (own and unassigned); reports stay aggregate.
ALTER TABLE app_user ADD COLUMN also_coordinator boolean NOT NULL DEFAULT false;
ALTER TABLE app_user ADD CONSTRAINT app_user_also_coordinator_owner CHECK (NOT also_coordinator OR role = 'owner');
ALTER TABLE auth_token ADD COLUMN also_coordinator boolean NOT NULL DEFAULT false;
ALTER TABLE auth_token ADD CONSTRAINT auth_token_also_coordinator_owner CHECK (NOT also_coordinator OR role = 'owner');

-- One manager per coordinator (optional); a manager has many coordinators.
ALTER TABLE app_user ADD COLUMN manager_id uuid;
ALTER TABLE app_user ADD CONSTRAINT app_user_manager_fk FOREIGN KEY (tenant_id, manager_id) REFERENCES app_user (tenant_id, id);
ALTER TABLE app_user ADD CONSTRAINT app_user_manager_not_self CHECK (manager_id IS NULL OR manager_id <> id);
CREATE INDEX app_user_manager_idx ON app_user (tenant_id, manager_id) WHERE manager_id IS NOT NULL;

-- A manager_id is allowed only on a coordinator, and only pointing at an active manager. A person whose role leaves "coordinator" loses their manager;
-- a manager who is deactivated or changes role releases every coordinator they had (the service audits each one first; this is the safety net).
CREATE FUNCTION app_user_manager_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.manager_id IS NOT NULL AND NEW.role <> 'coordinator' THEN NEW.manager_id := NULL; END IF;
  IF NEW.manager_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.manager_id IS DISTINCT FROM OLD.manager_id) THEN
    IF NOT EXISTS (SELECT 1 FROM app_user m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.manager_id AND m.role = 'manager' AND m.status = 'active') THEN
      RAISE EXCEPTION 'manager_invalid: a coordinator can only be given an active manager' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_manager_rules BEFORE INSERT OR UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_manager_rules();

CREATE FUNCTION app_user_release_coordinators() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'manager' AND (NEW.role <> 'manager' OR NEW.status <> 'active') THEN
    UPDATE app_user SET manager_id = NULL WHERE tenant_id = OLD.tenant_id AND manager_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_release_coordinators AFTER UPDATE ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_release_coordinators();

-- The last active Owner AND the last active Admin of a company can never be demoted, deactivated or removed.
DROP TRIGGER app_user_last_owner ON app_user;
DROP FUNCTION app_user_keep_last_owner();
CREATE FUNCTION app_user_keep_last_holder() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role IN ('owner', 'admin') AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> OLD.role OR NEW.status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.tenant_id = OLD.tenant_id AND u.id <> OLD.id AND u.role = OLD.role AND u.status = 'active')
  THEN
    IF OLD.role = 'owner' THEN RAISE EXCEPTION 'last_owner: the last Owner cannot be removed or changed' USING ERRCODE = 'P0001'; END IF;
    RAISE EXCEPTION 'last_admin: the last Admin cannot be removed or changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER app_user_last_holder BEFORE UPDATE OR DELETE ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_keep_last_holder();

-- ── company settings ──────────────────────────────────────────────────
ALTER TABLE company_setting DROP COLUMN rfq_visibility;
ALTER TABLE company_setting DROP COLUMN coordinators_may_clear;

-- Admin: the Managers switch (off by default) and the partner-protection switch with its two cases (the screens come later).
ALTER TABLE company_setting
  ADD COLUMN managers_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN partner_protection_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN protection_case_new_customer boolean NOT NULL DEFAULT false,
  ADD COLUMN protection_case_new_partner boolean NOT NULL DEFAULT false,
-- Owner policy for the approval step the next round builds: when a manager's approval of the markup is needed, and the working hours before the one reminder.
  ADD COLUMN approval_markup_policy text NOT NULL DEFAULT 'none' CHECK (approval_markup_policy IN ('none', 'below_minimum', 'always')),
  ADD COLUMN approval_wait_hours int NOT NULL DEFAULT 4 CHECK (approval_wait_hours BETWEEN 1 AND 240);
