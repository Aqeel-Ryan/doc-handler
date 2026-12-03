-- 0077_rate_sheets_quotes: additive (new tables and columns; two CHECKs widened). Nothing dropped or changed.
-- * rate_sheet / rate_line / rate_surcharge: the company's OWN imported rate sheets (Excel or CSV through a mapping wizard), per freight partner, FCL and LCL, with validity dates.
--   MARSA ships no rate and fetches none: every rate in a built quote traces to a sheet line.
-- * margin_rule: margin by customer, lane (countries or ports), line (the partner) and mode; the most specific rule that matches suggests the margin. Sales still confirms it.
-- * customer_quote: how it was built, its source, when it closed and why it was lost; status 'expired' (sent, and its validity passed).
-- * partner_quote.rate_line_id: a quote built from a rate sheet points at its line.
-- * booking.job_id / customer_quote_id: the booking made when a customer accepts a quotation.
-- * company_setting.rate_expiry_warn_days: how early a contract rate's expiry is flagged. user_alert gets the kind 'rate_expiring'.
-- Rollback: packages/db/rollback/0077_rate_sheets_quotes.down.sql.

CREATE TABLE rate_sheet (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  partner_id   uuid NOT NULL,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  label        text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 60),
  kind         text NOT NULL DEFAULT 'contract' CHECK (kind IN ('contract', 'spot')),
  source_note  text CHECK (source_note IS NULL OR length(source_note) <= 300),
  file_sha256  char(64) NOT NULL,
  valid_from   date,
  valid_to     date,
  currency     char(3),
  rate_rows    integer NOT NULL DEFAULT 0,
  surcharge_rows integer NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
  uploaded_by  text NOT NULL,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_sha256),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id)
);
SELECT app_enable_tenant_rls('rate_sheet');
GRANT SELECT, INSERT, UPDATE (status) ON rate_sheet TO marsa_app;

CREATE TABLE rate_line (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  sheet_id     uuid NOT NULL,
  mode         text NOT NULL CHECK (mode IN ('FCL', 'LCL')),
  origin_port  text NOT NULL,
  origin_key   text NOT NULL,
  origin_country char(2),
  destination_port text NOT NULL,
  destination_key  text NOT NULL,
  destination_country char(2),
  container_type text,
  amount       numeric NOT NULL CHECK (amount > 0),
  currency     char(3) NOT NULL,
  minimum      numeric CHECK (minimum IS NULL OR minimum > 0),
  transit_days integer CHECK (transit_days IS NULL OR transit_days > 0),
  carrier      text,
  valid_from   date,
  valid_to     date,
  notes        text CHECK (notes IS NULL OR length(notes) <= 300),
  source_line  integer NOT NULL,
  FOREIGN KEY (tenant_id, sheet_id) REFERENCES rate_sheet (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('rate_line');
CREATE INDEX rate_line_lane_idx ON rate_line (tenant_id, origin_key, destination_key, mode);
GRANT SELECT, INSERT ON rate_line TO marsa_app;

CREATE TABLE rate_surcharge (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  sheet_id     uuid NOT NULL,
  code         text NOT NULL CHECK (length(code) <= 20),
  name         text NOT NULL CHECK (length(name) <= 120),
  section      text NOT NULL DEFAULT 'freight' CHECK (section IN ('origin', 'freight', 'destination', 'other')),
  basis        text NOT NULL CHECK (basis IN ('per_container', 'per_cbm', 'per_bl', 'per_shipment', 'flat', 'percent_of_freight')),
  amount       numeric NOT NULL CHECK (amount >= 0),
  currency     char(3),
  mode         text CHECK (mode IS NULL OR mode IN ('FCL', 'LCL')),
  origin_key   text,
  destination_key text,
  container_type text,
  valid_from   date,
  valid_to     date,
  source_line  integer NOT NULL,
  CHECK ((basis = 'percent_of_freight') = (currency IS NULL)),
  FOREIGN KEY (tenant_id, sheet_id) REFERENCES rate_sheet (tenant_id, id) ON DELETE CASCADE
);
SELECT app_enable_tenant_rls('rate_surcharge');
GRANT SELECT, INSERT ON rate_surcharge TO marsa_app;

CREATE TABLE margin_rule (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenant (id),
  client_id    uuid,
  partner_id   uuid,
  mode         text CHECK (mode IS NULL OR mode IN ('FCL', 'LCL')),
  origin_country char(2),
  origin_key   text,
  destination_country char(2),
  destination_key text,
  margin_pct   numeric NOT NULL CHECK (margin_pct >= 0 AND margin_pct < 100),
  note         text CHECK (note IS NULL OR length(note) <= 300),
  active       boolean NOT NULL DEFAULT true,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, client_id) REFERENCES client (tenant_id, id),
  FOREIGN KEY (tenant_id, partner_id) REFERENCES freight_partner (tenant_id, id)
);
SELECT app_enable_tenant_rls('margin_rule');
GRANT SELECT, INSERT, UPDATE (active, note) ON margin_rule TO marsa_app;

ALTER TABLE customer_quote
  ADD COLUMN build       jsonb,
  ADD COLUMN source      text NOT NULL DEFAULT 'partner' CHECK (source IN ('partner', 'rate_sheet')),
  ADD COLUMN lost_reason text CHECK (lost_reason IS NULL OR length(lost_reason) <= 300),
  ADD COLUMN closed_at   timestamptz;
ALTER TABLE customer_quote DROP CONSTRAINT customer_quote_status_check;
ALTER TABLE customer_quote ADD CONSTRAINT customer_quote_status_check CHECK (status IN ('draft', 'sent', 'accepted', 'rejected', 'superseded', 'expired'));
GRANT UPDATE (build, source, lost_reason, closed_at) ON customer_quote TO marsa_app;

ALTER TABLE partner_quote ADD COLUMN rate_line_id uuid;
GRANT UPDATE (rate_line_id) ON partner_quote TO marsa_app;

ALTER TABLE booking ADD COLUMN job_id uuid, ADD COLUMN customer_quote_id uuid;
CREATE UNIQUE INDEX booking_customer_quote_uq ON booking (tenant_id, customer_quote_id) WHERE customer_quote_id IS NOT NULL AND status <> 'cancelled';
GRANT UPDATE (job_id, customer_quote_id) ON booking TO marsa_app;

ALTER TABLE company_setting ADD COLUMN rate_expiry_warn_days integer NOT NULL DEFAULT 14 CHECK (rate_expiry_warn_days BETWEEN 0 AND 365);
ALTER TABLE user_alert DROP CONSTRAINT user_alert_kind_check;
ALTER TABLE user_alert ADD CONSTRAINT user_alert_kind_check CHECK (kind IN ('shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due', 'rate_expiring'));
