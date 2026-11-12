-- 0030: Transport. Hauliers (trucking companies) live beside the freight partners, with the areas they serve; a job in Transport has
-- a delivery order (where, when, which truck, the port appointment, proof of delivery, the empty container's return); haulage quotes
-- are partner_quote rows with purpose 'haulage'. The messages the automation drafts (a request for delivery details, requests to
-- hauliers, the booking) are job messages like every other: drafts until a person sends.
-- Rollback: packages/db/rollback/0030_transport.down.sql.

ALTER TABLE freight_partner DROP CONSTRAINT freight_partner_kind_check;
ALTER TABLE freight_partner ADD CONSTRAINT freight_partner_kind_check CHECK (kind IN ('overseas_agent', 'shipping_line', 'nvocc', 'haulier', 'other'));

-- Where a haulier will collect (a port) and deliver (an area, such as a city or industrial zone); equipment NULL = any.
CREATE TABLE haulier_area (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  partner_id  uuid NOT NULL,
  port        text NOT NULL,
  area        text,
  equipment   text,
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('haulier_area');
CREATE UNIQUE INDEX haulier_area_uq ON haulier_area (tenant_id, partner_id, lower(port), coalesce(lower(area), ''), coalesce(upper(equipment), ''));
GRANT SELECT, INSERT, UPDATE, DELETE ON haulier_area TO marsa_app;

ALTER TABLE partner_quote ADD COLUMN purpose text NOT NULL DEFAULT 'freight' CHECK (purpose IN ('freight', 'haulage'));

ALTER TABLE job_message DROP CONSTRAINT job_message_kind_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_kind_check
  CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation', 'document_request', 'arrival_notice', 'delivery_request', 'truck_request', 'truck_booking', 'invoice', 'payment_reminder'));
CREATE UNIQUE INDEX job_message_truck_open_uq ON job_message (tenant_id, job_id, partner_id) WHERE kind = 'truck_request' AND status IN ('draft', 'sending', 'sent');
CREATE UNIQUE INDEX job_message_one_open_uq ON job_message (tenant_id, job_id, kind)
  WHERE kind IN ('delivery_request', 'truck_booking', 'invoice', 'payment_reminder') AND status IN ('draft', 'sending');

CREATE TABLE transport_order (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenant (id),
  job_id             uuid NOT NULL,
  status             text NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'haulier_requested', 'compared', 'booked', 'appointment', 'in_delivery', 'delivered', 'returned')),
  pickup_port        text,
  delivery_address   text,
  delivery_area      text,
  contact_name       text,
  contact_phone      text,
  delivery_date      date,
  equipment          text,
  haulage_deadline   timestamptz,
  selected_quote_id  uuid,
  haulier_id         uuid,
  appointment_at     timestamptz,
  appointment_ref    text,
  gate_pass_ref      text,
  delivered_at       timestamptz,
  pod_note           text,
  empty_depot        text,
  empty_return_by    date,
  empty_returned_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('transport_order');
GRANT SELECT, INSERT, UPDATE ON transport_order TO marsa_app;
