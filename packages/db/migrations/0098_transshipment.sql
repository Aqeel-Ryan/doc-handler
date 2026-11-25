-- 0098_transshipment: ADDITIVE (docs/plans/TRANSSHIPMENT.md). A shipment is an ordered chain of legs; an event at a hub is not an arrival.
-- * shipment_leg: mode (sea / air / road / rail), kind (pre-carriage, main, feeder, on-carriage), carrier, the port as typed AND as resolved (UN/LOCODE or IATA code),
--   actual departure and arrival (kept apart from the latest ESTIMATE, which actuals no longer overwrite), and a last free day a hub agent printed (information only).
-- * leg_container: one container on a leg that differs from the rest (a rolled container, a split connection): its own vessel, voyage and times.
-- * shipment_milestone: leg_id, the place the event happened as typed (location) and resolved (location_code); three new kinds for a hub:
--   transshipment_discharged, transshipment_loaded (on the connecting vessel), hub_departed. The check is widened; no row changes. The unique key is changed in 0099.
-- * company_setting.tracking_dwell_hours: how long a container may sit at a hub with no connecting vessel before a task is raised (default 72).
-- * client.transshipment_updates: tell this customer about hub events (default off). Rollover and hub-change delay drafts are always made.
-- * shipment.transit_through_country: the cargo passes through this country (a hub here), it is not imported into it. MARSA invents no customs rule for it.
-- * rate_line / rate_surcharge / partner_quote: routing (direct or via a hub), the hub, and surcharges that apply only via that hub: from the sheet or the reply only.
-- Rollback: packages/db/rollback/0098_transshipment.down.sql.

ALTER TABLE shipment_leg
  ADD COLUMN mode text NOT NULL DEFAULT 'sea' CHECK (mode IN ('sea', 'air', 'road', 'rail')),
  ADD COLUMN kind text CHECK (kind IS NULL OR kind IN ('pre_carriage', 'main', 'feeder', 'on_carriage')),
  ADD COLUMN carrier text CHECK (carrier IS NULL OR length(carrier) <= 100),
  ADD COLUMN load_locode text CHECK (load_locode IS NULL OR load_locode ~ '^([A-Z]{3}|[A-Z]{2}[A-Z2-9]{3})$'),
  ADD COLUMN discharge_locode text CHECK (discharge_locode IS NULL OR discharge_locode ~ '^([A-Z]{3}|[A-Z]{2}[A-Z2-9]{3})$'),
  ADD COLUMN actual_departure timestamptz,
  ADD COLUMN actual_arrival timestamptz,
  ADD COLUMN info_last_free_day date;

CREATE TABLE leg_container (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenant (id),
  shipment_id         uuid NOT NULL,
  leg_id              uuid NOT NULL,
  container_no        text NOT NULL CHECK (length(container_no) BETWEEN 4 AND 20),
  vessel              text,
  imo                 text,
  voyage              text,
  carrier             text,
  scheduled_departure timestamptz,
  latest_departure    timestamptz,
  actual_departure    timestamptz,
  scheduled_arrival   timestamptz,
  latest_arrival      timestamptz,
  actual_arrival      timestamptz,
  updated_by          text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (leg_id, container_no),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, leg_id) REFERENCES shipment_leg (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('leg_container');
SELECT app_enable_visibility('leg_container', 'app_shipment_visible(shipment_id)');
CREATE INDEX leg_container_shipment_idx ON leg_container (shipment_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON leg_container TO marsa_app;

ALTER TABLE shipment_milestone
  ADD COLUMN leg_id uuid REFERENCES shipment_leg (id) ON DELETE SET NULL,
  ADD COLUMN location text CHECK (location IS NULL OR length(location) <= 120),
  ADD COLUMN location_code text CHECK (location_code IS NULL OR location_code ~ '^([A-Z]{3}|[A-Z]{2}[A-Z2-9]{3})$');
ALTER TABLE shipment_milestone DROP CONSTRAINT shipment_milestone_kind_check;
ALTER TABLE shipment_milestone ADD CONSTRAINT shipment_milestone_kind_check CHECK (kind IN ('booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed',
  'transshipment_discharged', 'transshipment_loaded', 'hub_departed'));
CREATE INDEX shipment_milestone_leg_idx ON shipment_milestone (leg_id) WHERE leg_id IS NOT NULL;

ALTER TABLE port_event ADD COLUMN location text CHECK (location IS NULL OR length(location) <= 120);

ALTER TABLE company_setting ADD COLUMN tracking_dwell_hours int NOT NULL DEFAULT 72 CHECK (tracking_dwell_hours BETWEEN 1 AND 2160);
ALTER TABLE client ADD COLUMN transshipment_updates boolean NOT NULL DEFAULT false;
ALTER TABLE shipment ADD COLUMN transit_through_country boolean NOT NULL DEFAULT false;
GRANT UPDATE (transit_through_country) ON shipment TO marsa_app;
GRANT UPDATE (transshipment_updates) ON client TO marsa_app;

ALTER TABLE rate_line
  ADD COLUMN routing text CHECK (routing IS NULL OR routing IN ('direct', 'via_hub')),
  ADD COLUMN via_port text CHECK (via_port IS NULL OR length(via_port) <= 100),
  ADD COLUMN via_code text CHECK (via_code IS NULL OR via_code ~ '^[A-Z]{2}[A-Z2-9]{3}$');
ALTER TABLE rate_surcharge ADD COLUMN via_code text CHECK (via_code IS NULL OR via_code ~ '^[A-Z]{2}[A-Z2-9]{3}$');
ALTER TABLE partner_quote
  ADD COLUMN routing text CHECK (routing IS NULL OR routing IN ('direct', 'via_hub')),
  ADD COLUMN via_port text CHECK (via_port IS NULL OR length(via_port) <= 100);
