-- 0071_estimates_ais_notices: additive (new tables and columns; nothing changed or dropped).
-- * eta_report: every estimate (ETD or ETA of a leg) anyone reported, with its source. The CURRENT estimate on the leg is chosen from these by source trust
--   (company_setting.tracking_source_trust, default manual > carrier > port > ais): the newest report from the most trusted source that has reported. History is kept whole.
-- * tracking_flag: something about tracking that needs a person (an AIS position that disagrees with an ETA). A flag never overwrites anything.
-- * ais_reading: the last AIS position and declared ETA seen for a vessel (by IMO), kept to cross-check ETAs.
-- * client.notice_channel / notice_whatsapp: how a customer wants shipment notices (email, WhatsApp or both).
-- * job_message.channel / to_whatsapp: a draft can be for WhatsApp; it is sent only through the ApprovalGate with the template and 24-hour rules.
-- Rollback: packages/db/rollback/0071_estimates_ais_notices.down.sql.

CREATE TABLE eta_report (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  shipment_id  uuid NOT NULL,
  leg_sequence integer NOT NULL CHECK (leg_sequence >= 1),
  field        text NOT NULL CHECK (field IN ('departure', 'arrival')),
  at           timestamptz NOT NULL,
  source       text NOT NULL CHECK (source IN ('manual', 'carrier', 'port', 'ais')),
  reported_at  timestamptz NOT NULL DEFAULT now(),
  reported_by  text NOT NULL,
  detail       text CHECK (detail IS NULL OR length(detail) <= 300),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('eta_report');
CREATE INDEX eta_report_idx ON eta_report (tenant_id, shipment_id, leg_sequence, field, reported_at DESC);
SELECT app_enable_visibility('eta_report', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT ON eta_report TO marsa_app;

ALTER TABLE company_setting ADD COLUMN tracking_source_trust text[] NOT NULL DEFAULT ARRAY['manual', 'carrier', 'port', 'ais'];

CREATE TABLE tracking_flag (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  shipment_id  uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('ais_eta_disagreement')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  summary      text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_by  text,
  resolved_at  timestamptz,
  note         text CHECK (note IS NULL OR length(note) <= 300),
  FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipment (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('tracking_flag');
CREATE UNIQUE INDEX tracking_flag_open_uq ON tracking_flag (shipment_id, kind) WHERE status = 'open';
SELECT app_enable_visibility('tracking_flag', 'app_shipment_visible(shipment_id)');
GRANT SELECT, INSERT, UPDATE ON tracking_flag TO marsa_app;

CREATE TABLE ais_reading (
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  imo          text NOT NULL,
  mmsi         text,
  lat          double precision,
  lon          double precision,
  sog_knots    double precision,
  destination  text,
  eta_declared timestamptz,
  seen_at      timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, imo)
);
SELECT app_enable_tenant_rls('ais_reading');
GRANT SELECT, INSERT, UPDATE ON ais_reading TO marsa_app;

ALTER TABLE client ADD COLUMN notice_channel text NOT NULL DEFAULT 'email' CHECK (notice_channel IN ('email', 'whatsapp', 'both')), ADD COLUMN notice_whatsapp text;
GRANT UPDATE (notice_channel, notice_whatsapp) ON client TO marsa_app;

ALTER TABLE job_message ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp')), ADD COLUMN to_whatsapp text;
