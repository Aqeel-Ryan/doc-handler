-- 0070_milestones_port: Phase 5 (tracking and the port adapter). Additive only (new tables, one widened check; nothing is changed or dropped).
--
-- * shipment_milestone: what happened to a shipment or one of its containers, and when (booking confirmed, gate-in, departed, arrived, discharged, customs held
--   or released, gate-out, delivered...). One row per fact: the same fact reported twice (by mail and by the port) is kept once.
-- * port_event: what a port, a terminal, a carrier's mail or a file said, before it became a milestone. Mail and file events wait for a person ('proposed'); a
--   person's own entry is applied at once. Only the facts are kept (kind, time, numbers), never the text of a mail.
-- * port_config: which port adapter a company uses (manual, csv, sandbox; 'pcs' once the company has access) and the NAMES of the environment variables that hold
--   its credentials. Secrets are never stored.
-- * prenotification: a container pickup or delivery pre-notification prepared for the port system: container, PIN, truck plate, slot, terminal. Versioned; every
--   change kept. MARSA prepares it and exports a pack; a person enters or submits it (no scraping of any port or customs portal).
-- * user_alert gets two kinds: 'customs_hold' (a held or inspected declaration) and 'milestone'.
-- Rollback: packages/db/rollback/0070_milestones_port.down.sql.

CREATE TABLE shipment_milestone (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  shipment_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed')),
  occurred_at  timestamptz NOT NULL,
  container_no text,
  source       text NOT NULL CHECK (source IN ('manual', 'email', 'csv', 'port', 'ais', 'sandbox')),
  cause        text CHECK (cause IS NULL OR length(cause) <= 300),
  detail       text CHECK (detail IS NULL OR length(detail) <= 300),
  recorded_by  text NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('shipment_milestone');
CREATE UNIQUE INDEX shipment_milestone_fact_uq ON shipment_milestone (shipment_id, kind, COALESCE(container_no, ''));
CREATE INDEX shipment_milestone_time_idx ON shipment_milestone (tenant_id, shipment_id, occurred_at);
SELECT app_enable_visibility('shipment_milestone', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT, UPDATE, DELETE ON shipment_milestone TO marsa_app;

CREATE TABLE port_event (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  source       text NOT NULL CHECK (source IN ('email', 'csv', 'port', 'sandbox', 'manual')),
  kind         text NOT NULL,
  occurred_at  timestamptz NOT NULL,
  container_no text,
  bl_no        text,
  booking_no   text,
  vessel       text,
  voyage       text,
  cause        text CHECK (cause IS NULL OR length(cause) <= 300),
  shipment_id  uuid,
  status       text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'applied', 'dismissed', 'unmatched')),
  milestone_id uuid REFERENCES shipment_milestone (id) ON DELETE SET NULL,
  note         text,
  received_at  timestamptz NOT NULL DEFAULT now(),
  decided_by   text,
  decided_at   timestamptz,
  dedupe       text NOT NULL,
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE SET NULL (shipment_id),
  UNIQUE (tenant_id, dedupe)
);
SELECT app_enable_tenant_rls('port_event');
CREATE INDEX port_event_status_idx ON port_event (tenant_id, status, received_at DESC);
SELECT app_enable_visibility('port_event', 'app_booking_visible(shipment_id, NULL::uuid)');
GRANT SELECT, INSERT, UPDATE ON port_event TO marsa_app;

CREATE TABLE port_config (
  tenant_id  uuid PRIMARY KEY REFERENCES tenant (id),
  adapter    text NOT NULL CHECK (adapter IN ('manual', 'csv', 'sandbox', 'pcs')),
  settings   jsonb NOT NULL DEFAULT '{}',
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('port_config');
GRANT SELECT, INSERT, UPDATE ON port_config TO marsa_app;

CREATE TABLE prenotification (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  shipment_id  uuid NOT NULL,
  direction    text NOT NULL CHECK (direction IN ('pickup', 'delivery')),
  container_no text NOT NULL,
  pin          text,
  truck_plate  text,
  slot_at      timestamptz,
  terminal     text,
  version      integer NOT NULL DEFAULT 1,
  status       text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'exported', 'cancelled')),
  exported_at  timestamptz,
  exported_by  text,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('prenotification');
CREATE UNIQUE INDEX prenotification_active_uq ON prenotification (shipment_id, direction, container_no) WHERE status <> 'cancelled';
SELECT app_enable_visibility('prenotification', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT, UPDATE ON prenotification TO marsa_app;

CREATE TABLE prenotification_change (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  prenotification_id uuid NOT NULL REFERENCES prenotification (id) ON DELETE CASCADE,
  version            integer NOT NULL,
  what               text NOT NULL,
  changed            jsonb NOT NULL DEFAULT '{}',
  actor              text NOT NULL,
  at                 timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('prenotification_change');
GRANT SELECT, INSERT ON prenotification_change TO marsa_app;

ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone'));
