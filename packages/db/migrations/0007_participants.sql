-- 0007_participants: people on each shipment, and per-person shipment visibility in Postgres.
--
-- Visibility is layered ON TOP of tenant_isolation as RESTRICTIVE policies (both must pass).
-- The API sets app.user_id and app.shipment_scope for every signed-in request (packages/db withTenant).
-- Unset scope means "every shipment in the tenant": workers, scripts, migrations and the API's own
-- writes after it has checked visibility. Tenant isolation still fails closed regardless.
--
-- Policies apply to SELECT, UPDATE and DELETE (not INSERT): creating a shipment must not need a
-- participant row to exist first. Existing shipments get no participants (no backfill): they are
-- "unassigned", visible to people whose scope is "all".
-- Rollback: packages/db/rollback/0007_participants.down.sql.

CREATE TABLE shipment_participant (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  shipment_id  uuid NOT NULL,
  user_id      uuid NOT NULL,
  -- how the person was added: email (address in a linked mail), mailbox (their own mailbox linked the mail),
  -- manual (someone added them), creator (they created the shipment)
  source       text NOT NULL CHECK (source IN ('email', 'mailbox', 'manual', 'creator')),
  added_by     text NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  evidence     jsonb NOT NULL DEFAULT '{}',   -- email: {message_id_hash, header, date}
  removed_by   text,
  removed_at   timestamptz,
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES app_user (tenant_id, id)
);
SELECT app_enable_tenant_rls('shipment_participant');
CREATE UNIQUE INDEX shipment_participant_active_uq ON shipment_participant (shipment_id, user_id) WHERE removed_at IS NULL;
CREATE INDEX shipment_participant_user_idx ON shipment_participant (tenant_id, user_id) WHERE removed_at IS NULL;

CREATE FUNCTION app_current_user() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

-- true when no per-person restriction applies (unset or 'all'); any other value restricts.
CREATE FUNCTION app_scope_all() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT COALESCE(NULLIF(current_setting('app.shipment_scope', true), ''), 'all') = 'all' $$;

CREATE FUNCTION app_shipment_visible(sid uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT app_scope_all()
        OR (current_setting('app.shipment_scope', true) = 'assigned' AND EXISTS (
              SELECT 1 FROM shipment_participant p
              WHERE p.shipment_id = sid AND p.user_id = app_current_user() AND p.removed_at IS NULL))
  $$;

-- Applies one restrictive visibility predicate to SELECT, UPDATE and DELETE of a table.
CREATE FUNCTION app_enable_visibility(tbl regclass, predicate text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE cmd text;
BEGIN
  FOREACH cmd IN ARRAY ARRAY['SELECT', 'UPDATE', 'DELETE'] LOOP
    EXECUTE format('CREATE POLICY shipment_visibility_%s ON %s AS RESTRICTIVE FOR %s USING (%s)', lower(cmd), tbl, cmd, predicate);
  END LOOP;
END $$;

SELECT app_enable_visibility('shipment', 'app_shipment_visible(id)');
SELECT app_enable_visibility('document', 'app_shipment_visible(shipment_id)');
SELECT app_enable_visibility('deadline', 'app_shipment_visible(shipment_id)');
SELECT app_enable_visibility('finding', 'app_shipment_visible(shipment_id)');
SELECT app_enable_visibility('suppressed_candidate', 'app_shipment_visible(shipment_id)');
-- Children follow their parent's own (already restricted) visibility.
SELECT app_enable_visibility('document_version', 'app_scope_all() OR document_id IN (SELECT id FROM document)');
SELECT app_enable_visibility('review_task', 'app_scope_all() OR document_id IN (SELECT id FROM document)');
SELECT app_enable_visibility('extracted_field', 'app_scope_all() OR document_version_id IN (SELECT id FROM document_version)');
SELECT app_enable_visibility('verification_result', 'app_scope_all() OR extracted_field_id IN (SELECT id FROM extracted_field)');
SELECT app_enable_visibility('calibration_event', 'app_scope_all() OR finding_id IN (SELECT id FROM finding)');

GRANT SELECT, INSERT, UPDATE ON shipment_participant TO marsa_app;
GRANT EXECUTE ON FUNCTION app_current_user(), app_scope_all(), app_shipment_visible(uuid) TO marsa_app;
