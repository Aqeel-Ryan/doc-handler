-- 0051_roles: the Documentation ROLE is merged into Operations, and Sales coordinator is added.
--
-- * Role 'documentation' becomes 'operations' (requested by the owner, 19 Nov 2026). Existing people with it are moved; so are open invites and
--   the "deleted by" note on deleted shipments. The six FUNCTIONS (sales, documentation, operations, ...) are a different thing: how a company
--   splits its work into departments. They are not touched.
-- * Role 'sales_coordinator': works for one or more Sales managers and sees the shipments those managers are on (and their own).
--   Margins are hidden from a coordinator unless the company turns company_setting.coordinator_sees_margins on.
-- Rollback: packages/db/rollback/0051_roles.down.sql (people moved back to 'documentation'; coordinators become 'sales_manager').

ALTER TABLE app_user DROP CONSTRAINT app_user_role_check;
ALTER TABLE auth_token DROP CONSTRAINT auth_token_role_check;

-- FORCE row-level security is lifted for these updates only (the migration runs in one transaction).
ALTER TABLE app_user NO FORCE ROW LEVEL SECURITY;
ALTER TABLE shipment NO FORCE ROW LEVEL SECURITY;
UPDATE app_user SET role = 'operations' WHERE role = 'documentation';
UPDATE auth_token SET role = 'operations' WHERE role = 'documentation';
UPDATE shipment SET deleted_by_role = 'operations' WHERE deleted_by_role = 'documentation';
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
ALTER TABLE shipment FORCE ROW LEVEL SECURITY;

ALTER TABLE app_user ADD CONSTRAINT app_user_role_check
  CHECK (role IN ('owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'finance', 'viewer', 'staff'));
ALTER TABLE auth_token ADD CONSTRAINT auth_token_role_check
  CHECK (role IN ('owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'finance', 'viewer', 'staff'));

ALTER TABLE company_setting ADD COLUMN coordinator_sees_margins boolean NOT NULL DEFAULT false;

-- Which Sales managers a coordinator works for.
CREATE TABLE sales_coordinator_assignment (
  tenant_id        uuid NOT NULL REFERENCES tenant (id),
  coordinator_id   uuid NOT NULL REFERENCES app_user (id),
  sales_manager_id uuid NOT NULL REFERENCES app_user (id),
  assigned_by      text NOT NULL,
  assigned_at      timestamptz NOT NULL DEFAULT now(),
  removed_at       timestamptz,
  PRIMARY KEY (tenant_id, coordinator_id, sales_manager_id),
  CHECK (coordinator_id <> sales_manager_id)
);
SELECT app_enable_tenant_rls('sales_coordinator_assignment');
CREATE INDEX sales_coordinator_assignment_idx ON sales_coordinator_assignment (coordinator_id) WHERE removed_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON sales_coordinator_assignment TO marsa_app;

-- A person with the 'assigned' scope sees shipments they are on, and (a coordinator) shipments the Sales managers they work for are on.
CREATE OR REPLACE FUNCTION app_shipment_visible(sid uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT app_scope_all()
        OR (current_setting('app.shipment_scope', true) = 'assigned' AND EXISTS (
              SELECT 1 FROM shipment_participant p
              WHERE p.shipment_id = sid AND p.removed_at IS NULL
                AND (p.user_id = app_current_user()
                     OR p.user_id IN (SELECT a.sales_manager_id FROM sales_coordinator_assignment a
                                      WHERE a.coordinator_id = app_current_user() AND a.removed_at IS NULL))))
  $$;
