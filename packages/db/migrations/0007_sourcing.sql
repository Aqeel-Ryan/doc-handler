-- 0007_sourcing: Round 3. Freight partners and the routes they serve, the one request per partner per RFQ, what partners replied (text, capped, with files),
-- and the quotes read from or entered for those replies. Nothing here is the customer's: a partner request carries the shipment, never the customer.

-- ───────────────────────── partners ─────────────────────────

CREATE TABLE freight_partner (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  name_norm     text NOT NULL,                                -- lower case, single spaces: one partner per name per company
  kind          text NOT NULL DEFAULT 'agent' CHECK (kind IN ('agent', 'shipping_line', 'nvocc', 'airline', 'haulier', 'co_loader')),
  country       char(2),
  emails        text[] NOT NULL CHECK (cardinality(emails) >= 1),
  language      text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar')),
  contact_name  text,
  notes         text,
  active        boolean NOT NULL DEFAULT true,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name_norm)
);
SELECT app_enable_tenant_rls('freight_partner');

-- A route a partner serves. Ports are optional (a country-to-country route covers every port); mode NULL means every mode.
CREATE TABLE partner_route (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES company (id),
  partner_id           uuid NOT NULL,
  mode                 text CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  origin_country       char(2) NOT NULL,
  origin_locode        text REFERENCES ref_unlocode (code),
  destination_country  char(2) NOT NULL,
  destination_locode   text REFERENCES ref_unlocode (code),
  created_at           timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('partner_route');
CREATE UNIQUE INDEX partner_route_uq ON partner_route (tenant_id, partner_id, coalesce(mode, ''), origin_country, coalesce(origin_locode, ''), destination_country, coalesce(destination_locode, ''));
CREATE INDEX partner_route_match_idx ON partner_route (tenant_id, origin_country, destination_country);

-- ───────────────────────── requests (drafts and, later, sent mail: rfq_message) ─────────────────────────

ALTER TABLE rfq_message
  ADD COLUMN lane_id uuid,
  ADD COLUMN reminders_sent smallint NOT NULL DEFAULT 0,
  ADD COLUMN last_reminder_at timestamptz,
  ADD COLUMN chase_stopped_at timestamptz,
  ADD CONSTRAINT rfq_message_partner_fk FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id),
  ADD CONSTRAINT rfq_message_lane_fk FOREIGN KEY (tenant_id, lane_id) REFERENCES rfq_lane (tenant_id, id) ON DELETE SET NULL (lane_id);
-- One open request per partner per RFQ: asking for quotes twice never doubles up.
CREATE UNIQUE INDEX rfq_message_partner_request_uq ON rfq_message (tenant_id, rfq_id, partner_id) WHERE kind = 'partner_request' AND status IN ('draft', 'sending', 'sent');

ALTER TABLE rfq
  ADD COLUMN sourcing_started_at timestamptz;   -- rfq_deadline (0001): when partners are expected to have answered (the company's "wait" setting)

-- ───────────────────────── what partners answered ─────────────────────────

CREATE TABLE partner_reply (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES company (id),
  rfq_id           uuid NOT NULL,
  partner_id       uuid NOT NULL,
  request_id       uuid,                                          -- the partner_request message this answers
  source           text NOT NULL DEFAULT 'mail' CHECK (source IN ('mail', 'pasted')),
  mail_hash        char(64),                                      -- hash of the message id: the same reply is never stored twice
  from_addr        text,
  subject          text CHECK (length(subject) <= 300),
  body             text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  truncated        boolean NOT NULL DEFAULT false,                -- the mail was longer than the cap
  received_at      timestamptz NOT NULL DEFAULT now(),
  outcome          text NOT NULL DEFAULT 'nothing' CHECK (outcome IN ('quote', 'options', 'declined', 'question', 'nothing')),
  read_by          text,
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id),
  FOREIGN KEY (tenant_id, request_id) REFERENCES rfq_message (tenant_id, id)
);
SELECT app_enable_tenant_rls('partner_reply');
CREATE UNIQUE INDEX partner_reply_mail_uq ON partner_reply (tenant_id, rfq_id, partner_id, mail_hash) WHERE mail_hash IS NOT NULL;
CREATE INDEX partner_reply_rfq_idx ON partner_reply (tenant_id, rfq_id, received_at DESC);

-- A file a partner attached: kept in the object store after the scan (10 files, 20 MB a reply).
CREATE TABLE partner_reply_file (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES company (id),
  reply_id     uuid NOT NULL,
  filename     text NOT NULL CHECK (length(filename) <= 255),
  mime_type    text NOT NULL,
  bytes        int NOT NULL CHECK (bytes >= 0),
  sha256       char(64) NOT NULL,
  object_key   text,                                              -- null when the file was refused (see status)
  status       text NOT NULL CHECK (status IN ('stored', 'refused_malware', 'refused_limit', 'refused_type')),
  scan         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, reply_id) REFERENCES partner_reply (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('partner_reply_file');

-- What a partner offered, for one lane: read from the reply, or entered by hand. A person reads it before it is used (Round 4 compares).
CREATE TABLE partner_quote (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES company (id),
  rfq_id         uuid NOT NULL,
  lane_id        uuid,
  partner_id     uuid NOT NULL,
  reply_id       uuid,
  currency       char(3) NOT NULL,
  unit_amount    numeric NOT NULL CHECK (unit_amount > 0),
  unit           text NOT NULL CHECK (unit IN ('per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'lump_sum')),
  unit_said      text,
  total_amount   numeric CHECK (total_amount IS NULL OR total_amount > 0),     -- for THIS shipment; null when the unit cannot be worked out from the lane
  transit_days   int CHECK (transit_days IS NULL OR transit_days > 0),
  etd            date,
  valid_until    date,
  carrier        text,
  notes          text,
  -- from the partner's own words only; null = not stated. A routing is never inferred.
  routing        text CHECK (routing IN ('direct', 'via_hub')),
  via_port       text,
  -- where the rate stops: port_to_port, door_to_door, airport_to_airport ...; covers_to is the place it stops at, as written. Null = not stated.
  coverage       jsonb,
  charges        jsonb NOT NULL DEFAULT '[]',
  charge_notes   jsonb NOT NULL DEFAULT '[]',
  warnings       jsonb NOT NULL DEFAULT '[]',
  status         text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'selected', 'rejected', 'superseded')),
  source         text NOT NULL DEFAULT 'read' CHECK (source IN ('read', 'hand')),
  confidence     text NOT NULL DEFAULT 'likely' CHECK (confidence IN ('certain', 'likely', 'unsure')),
  read_by        text,
  entered_by     text,
  received_at    timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, rfq_id) REFERENCES rfq (tenant_id, id),
  FOREIGN KEY (tenant_id, lane_id) REFERENCES rfq_lane (tenant_id, id) ON DELETE SET NULL (lane_id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id),
  FOREIGN KEY (tenant_id, reply_id) REFERENCES partner_reply (tenant_id, id)
);
SELECT app_enable_tenant_rls('partner_quote');
CREATE INDEX partner_quote_rfq_idx ON partner_quote (tenant_id, rfq_id, received_at DESC);

-- ───────────────────────── grants ─────────────────────────

GRANT SELECT, INSERT, UPDATE ON freight_partner TO spot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON partner_route TO spot_app;
GRANT SELECT, INSERT, UPDATE ON partner_reply, partner_quote TO spot_app;
GRANT SELECT, INSERT ON partner_reply_file TO spot_app;
