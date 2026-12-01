-- 0068_bookings: Phase 4, the Bookings module. Additive only (new tables; nothing existing is changed or dropped).
--
-- * client / client_alias: the client master. A booking's client is matched against it (name variants, CR or tax number, mail domain) and a
--   duplicate can be merged into another (the loser keeps its row and points at the winner: nothing is deleted).
-- * reference_counter: gap-free, concurrency-safe numbers per company, module and year (BK-26-00001). The increment is in the caller's transaction,
--   so a transaction that rolls back gives the number back.
-- * booking, booking_line, booking_event: the booking, its cargo lines, and what happened to it. Native mode: a booking IS a shipment file (shipment_id).
-- * tms_push: one row per push of a booking to a TMS or a file, idempotent by key; a failed one is retried with backoff, then dead-lettered and shown as a task.
-- * tms_config: which adapter a company uses and its non-secret settings (secrets are never stored here).
-- Visibility: a booking on a shipment file follows the shipment's scope; one with no file yet is for Owner, Manager, Operations and the person who owns it.
-- Rollback: packages/db/rollback/0068_bookings.down.sql.

CREATE TABLE client (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  name_key    text NOT NULL,
  cr_no       text,
  tax_no      text,
  domains     text[] NOT NULL DEFAULT '{}',
  emails      text[] NOT NULL DEFAULT '{}',
  merged_into uuid REFERENCES client (id),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('client');
CREATE INDEX client_name_key_idx ON client (tenant_id, name_key) WHERE merged_into IS NULL;
CREATE UNIQUE INDEX client_cr_uq ON client (tenant_id, cr_no) WHERE cr_no IS NOT NULL AND merged_into IS NULL;
CREATE UNIQUE INDEX client_tax_uq ON client (tenant_id, tax_no) WHERE tax_no IS NOT NULL AND merged_into IS NULL;
GRANT SELECT, INSERT, UPDATE ON client TO marsa_app;

CREATE TABLE client_alias (
  tenant_id  uuid NOT NULL REFERENCES tenant (id),
  client_id  uuid NOT NULL,
  alias      text NOT NULL,
  alias_key  text NOT NULL,
  PRIMARY KEY (tenant_id, client_id, alias_key),
  FOREIGN KEY (tenant_id, client_id) REFERENCES client (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('client_alias');
GRANT SELECT, INSERT, DELETE ON client_alias TO marsa_app;

CREATE TABLE reference_counter (
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  module    text NOT NULL,
  year      integer NOT NULL,
  last      integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, module, year)
);
SELECT app_enable_tenant_rls('reference_counter');
GRANT SELECT, INSERT, UPDATE ON reference_counter TO marsa_app;

CREATE TABLE booking (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenant (id),
  reference           text NOT NULL,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'needs_info', 'ready', 'pushed', 'cancelled')),
  client_id           uuid,
  client_name         text,
  client_candidates   jsonb NOT NULL DEFAULT '[]',
  shipper_name        text,
  consignee_name      text,
  consignee_client_id uuid,
  notify_name         text,
  direction           text CHECK (direction IS NULL OR direction IN ('import', 'export', 'transit')),
  mode                text CHECK (mode IS NULL OR mode IN ('FCL', 'LCL')),
  origin_country      char(2),
  origin_port         text,
  destination_country char(2),
  destination_port    text,
  incoterm            text,
  commodity           text,
  container_type      text,
  container_count     integer CHECK (container_count IS NULL OR container_count > 0),
  packages            integer CHECK (packages IS NULL OR packages > 0),
  weight_kg           numeric,
  volume_cbm          numeric,
  ready_date          date,
  missing             jsonb NOT NULL DEFAULT '[]',
  missing_message     jsonb,
  source_item_id      uuid,
  shipment_id         uuid,
  assignee_user_id    uuid,
  external_ref        text,
  pushed_at           timestamptz,
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, reference),
  FOREIGN KEY (tenant_id, client_id) REFERENCES client (tenant_id, id),
  FOREIGN KEY (tenant_id, consignee_client_id) REFERENCES client (tenant_id, id),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id)
);
SELECT app_enable_tenant_rls('booking');
CREATE INDEX booking_status_idx ON booking (tenant_id, status, created_at DESC);
CREATE UNIQUE INDEX booking_source_item_uq ON booking (tenant_id, source_item_id) WHERE source_item_id IS NOT NULL AND status <> 'cancelled';
GRANT SELECT, INSERT, UPDATE ON booking TO marsa_app;

CREATE TABLE booking_line (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  booking_id  uuid NOT NULL,
  line_no     integer NOT NULL,
  description text,
  hs_code     text,
  packages    integer,
  gross_kg    numeric,
  net_kg      numeric,
  volume_cbm  numeric,
  dimensions  text,
  FOREIGN KEY (tenant_id, booking_id) REFERENCES booking (tenant_id, id) ON DELETE CASCADE,
  UNIQUE (booking_id, line_no)
);
SELECT app_enable_tenant_rls('booking_line');
GRANT SELECT, INSERT, UPDATE, DELETE ON booking_line TO marsa_app;

CREATE TABLE booking_event (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  booking_id  uuid NOT NULL,
  kind        text NOT NULL,
  summary     text NOT NULL,
  actor       text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES booking (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('booking_event');
CREATE INDEX booking_event_idx ON booking_event (tenant_id, booking_id, at);
GRANT SELECT, INSERT ON booking_event TO marsa_app;

CREATE TABLE tms_config (
  tenant_id  uuid PRIMARY KEY REFERENCES tenant (id),
  adapter    text NOT NULL CHECK (adapter IN ('native', 'file', 'rest', 'cargowise')),
  settings   jsonb NOT NULL DEFAULT '{}',
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('tms_config');
GRANT SELECT, INSERT, UPDATE ON tms_config TO marsa_app;

CREATE TABLE tms_push (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenant (id),
  booking_id      uuid NOT NULL,
  adapter         text NOT NULL,
  idempotency_key text NOT NULL,
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'dead')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_error      text,
  approved_by     text NOT NULL,
  approval_id     uuid,
  payload_hash    char(64) NOT NULL,
  request_log     text,
  response_log    text,
  external_ref    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES booking (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);
SELECT app_enable_tenant_rls('tms_push');
CREATE INDEX tms_push_due_idx ON tms_push (tenant_id, status, next_attempt_at);
GRANT SELECT, INSERT, UPDATE ON tms_push TO marsa_app;

-- Who may see a booking: one on a shipment file follows the shipment's scope; one with no file yet is for Owner, Manager, Operations and its assignee.
CREATE FUNCTION app_booking_visible(sid uuid, owner uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT app_current_user() IS NULL
        OR COALESCE(owner = app_current_user(), false)
        OR CASE WHEN sid IS NOT NULL THEN app_shipment_visible(sid)
                ELSE COALESCE((SELECT u.role IN ('owner', 'manager', 'operations') OR u.department = 'operations' FROM app_user u WHERE u.id = app_current_user()), false)
           END
  $$;
SELECT app_enable_visibility('booking', 'app_booking_visible(shipment_id, assignee_user_id)');
SELECT app_enable_visibility('booking_line', 'app_current_user() IS NULL OR booking_id IN (SELECT id FROM booking)');
SELECT app_enable_visibility('booking_event', 'app_current_user() IS NULL OR booking_id IN (SELECT id FROM booking)');
SELECT app_enable_visibility('tms_push', 'app_current_user() IS NULL OR booking_id IN (SELECT id FROM booking)');

-- The next gap-free reference for a module and year (BK-26-00001). Call inside the transaction that uses the number.
CREATE FUNCTION app_next_reference(p_module text, p_year integer) RETURNS integer
  LANGUAGE sql
  AS $$
    INSERT INTO reference_counter (tenant_id, module, year, last) VALUES (app_current_tenant(), p_module, p_year, 1)
    ON CONFLICT (tenant_id, module, year) DO UPDATE SET last = reference_counter.last + 1
    RETURNING last
  $$;
