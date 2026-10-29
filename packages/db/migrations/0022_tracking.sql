-- 0022: vessel tracking (packages/module-tracking), sold separately: behind a company setting, OFF by default.
-- A shipment's journey is a list of legs (vessel, voyage, ports, scheduled and latest times). Dates are entered by a person (Manual
-- provider) or, later, filled by a provider. Every change of a departure or arrival time is kept (leg_time_history); an arrival that
-- moves by more than the company's threshold raises an alert (user_alert kind arrival_moved).
ALTER TABLE company_setting ADD COLUMN tracking_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE company_setting ADD COLUMN tracking_alert_hours int NOT NULL DEFAULT 12 CHECK (tracking_alert_hours BETWEEN 1 AND 720);

CREATE TABLE shipment_leg (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  shipment_id         uuid NOT NULL,
  sequence            int NOT NULL CHECK (sequence >= 1),
  vessel              text,
  imo                 text,
  voyage              text,
  load_port           text,
  discharge_port      text,
  scheduled_departure timestamptz,
  latest_departure    timestamptz,
  scheduled_arrival   timestamptz,
  latest_arrival      timestamptz,
  last_update_at      timestamptz,
  update_source       text,                  -- manual, fake, or a provider id
  updated_by          text,
  UNIQUE (shipment_id, sequence),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('shipment_leg');
SELECT app_enable_visibility('shipment_leg', 'app_shipment_visible(shipment_id)');

CREATE TABLE leg_time_history (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  shipment_id  uuid NOT NULL,
  leg_id       uuid NOT NULL,
  field        text NOT NULL CHECK (field IN ('departure', 'arrival')),
  old_at       timestamptz,
  new_at       timestamptz,
  delta_hours  numeric(9, 1),                -- new minus old; NULL when there was no earlier time
  source       text NOT NULL,
  changed_by   text NOT NULL,
  changed_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, leg_id) REFERENCES shipment_leg (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('leg_time_history');
SELECT app_enable_visibility('leg_time_history', 'app_shipment_visible(shipment_id)');
CREATE INDEX leg_time_history_shipment_idx ON leg_time_history (shipment_id, changed_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON shipment_leg TO marsa_app;
GRANT SELECT, INSERT ON leg_time_history TO marsa_app;

ALTER TABLE user_alert DROP CONSTRAINT IF EXISTS user_notice_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved'));
