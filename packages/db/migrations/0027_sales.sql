-- 0027_sales: the Sales workflow. A company's freight partners and the lanes they serve; requests for quotes (RFQ)
-- sent to the partners on a job's route; the quotes that come back; the quote sent to the customer; and the drafts of
-- every message in that flow.
--
-- NOTHING IN THIS FILE SENDS. job_message rows start as 'draft' (made by the automation); only the approve-and-send
-- route, called by a person, moves one to 'sent' (apps/api/test/no-auto-send.unit.test.ts proves it structurally).
-- Rollback: packages/db/rollback/0027_sales.down.sql.

ALTER TABLE company_setting
  ADD COLUMN default_margin_pct numeric NOT NULL DEFAULT 12 CHECK (default_margin_pct >= 0 AND default_margin_pct < 100),
  ADD COLUMN rfq_wait_hours     int     NOT NULL DEFAULT 48 CHECK (rfq_wait_hours BETWEEN 1 AND 720),
  ADD COLUMN quote_currency     char(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN quote_valid_days   int     NOT NULL DEFAULT 7 CHECK (quote_valid_days BETWEEN 1 AND 90);

ALTER TABLE job
  ADD COLUMN rfq_deadline      timestamptz,
  ADD COLUMN selected_quote_id uuid;

CREATE TABLE freight_partner (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenant (id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  kind        text NOT NULL DEFAULT 'overseas_agent' CHECK (kind IN ('overseas_agent', 'shipping_line', 'nvocc', 'other')),
  country     char(2),
  emails      text[] NOT NULL DEFAULT '{}',
  notes       text,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT app_enable_tenant_rls('freight_partner');
CREATE UNIQUE INDEX freight_partner_name_uq ON freight_partner (tenant_id, lower(btrim(name)));
GRANT SELECT, INSERT, UPDATE ON freight_partner TO marsa_app;

-- A route a partner serves. Ports are optional (a country-to-country lane covers every port); mode NULL means both.
CREATE TABLE partner_lane (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenant (id),
  partner_id           uuid NOT NULL,
  origin_country       char(2) NOT NULL,
  origin_port          text,
  destination_country  char(2) NOT NULL,
  destination_port     text,
  mode                 text CHECK (mode IN ('FCL', 'LCL')),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('partner_lane');
CREATE UNIQUE INDEX partner_lane_uq ON partner_lane (tenant_id, partner_id, origin_country, coalesce(origin_port, ''), destination_country, coalesce(destination_port, ''), coalesce(mode, ''));
CREATE INDEX partner_lane_route_idx ON partner_lane (tenant_id, origin_country, destination_country);
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_lane TO marsa_app;

-- Every message the Sales flow writes. 'draft' until a person approves it; one row per message.
CREATE TABLE job_message (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenant (id),
  job_id                  uuid NOT NULL,
  kind                    text NOT NULL CHECK (kind IN ('rfq', 'customer_quote', 'booking_confirmation')),
  status                  text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled')),
  partner_id              uuid,
  to_addrs                text[] NOT NULL,
  cc_addrs                text[] NOT NULL DEFAULT '{}',
  subject                 text NOT NULL,
  body                    text NOT NULL,
  created_by              text NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  approved_by             text,
  mailbox_id              uuid,
  sandbox                 boolean,
  delivered_to            text[],
  delivered_subject       text,
  sent_at                 timestamptz,
  provider_message_id     text,
  thread_id               text,
  rfc_message_id          text,
  rfc_message_id_hash     char(64),
  error                   text,
  replied_at              timestamptz,
  reply_message_id_hash   char(64),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id)
);
SELECT app_enable_tenant_rls('job_message');
CREATE INDEX job_message_job_idx ON job_message (tenant_id, job_id, created_at);
CREATE INDEX job_message_reply_idx ON job_message (tenant_id, rfc_message_id_hash) WHERE rfc_message_id_hash IS NOT NULL;
-- One RFQ draft per partner per job at a time: re-running "get quotes" never doubles up.
CREATE UNIQUE INDEX job_message_rfq_open_uq ON job_message (tenant_id, job_id, partner_id) WHERE kind = 'rfq' AND status IN ('draft', 'sending', 'sent');
GRANT SELECT, INSERT, UPDATE ON job_message TO marsa_app;

-- What a partner offered, read from their reply. total_amount is the price for THIS job (unit price x quantity).
CREATE TABLE partner_quote (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenant (id),
  job_id            uuid NOT NULL,
  partner_id        uuid NOT NULL,
  rfq_message_id    uuid,
  currency          char(3) NOT NULL,
  unit_amount       numeric NOT NULL CHECK (unit_amount > 0),
  unit              text NOT NULL CHECK (unit IN ('per_container', 'per_cbm', 'lump_sum')),
  total_amount      numeric NOT NULL CHECK (total_amount > 0),
  transit_days      int CHECK (transit_days IS NULL OR transit_days > 0),
  etd               date,
  valid_until       date,
  carrier           text,
  notes             text,
  status            text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'selected', 'rejected')),
  source_mail_hash  char(64),
  confidence        text NOT NULL DEFAULT 'likely' CHECK (confidence IN ('certain', 'likely', 'unsure')),
  received_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id)
);
SELECT app_enable_tenant_rls('partner_quote');
CREATE INDEX partner_quote_job_idx ON partner_quote (tenant_id, job_id);
CREATE UNIQUE INDEX partner_quote_mail_uq ON partner_quote (tenant_id, job_id, partner_id, source_mail_hash) WHERE source_mail_hash IS NOT NULL;
GRANT SELECT, INSERT, UPDATE ON partner_quote TO marsa_app;

-- The quotation for the customer: the chosen partner's cost plus the company's margin.
CREATE TABLE customer_quote (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenant (id),
  job_id            uuid NOT NULL,
  partner_quote_id  uuid,
  version           int NOT NULL DEFAULT 1,
  currency          char(3) NOT NULL,
  cost_amount       numeric NOT NULL CHECK (cost_amount > 0),
  margin_pct        numeric NOT NULL CHECK (margin_pct >= 0 AND margin_pct < 100),
  sell_amount       numeric NOT NULL CHECK (sell_amount > 0),
  valid_until       date,
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'rejected', 'superseded')),
  message_id        uuid,
  accepted_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, job_id, version),
  FOREIGN KEY (tenant_id, job_id) REFERENCES job (tenant_id, id)
);
SELECT app_enable_tenant_rls('customer_quote');
GRANT SELECT, INSERT, UPDATE ON customer_quote TO marsa_app;
