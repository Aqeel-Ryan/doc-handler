-- 0016: Round 6. Rate sheets: the company's OWN imported rates (FCL, LCL, AIR with weight breaks, FTL, LTL), their surcharges and GCC border lines. A sheet rate becomes a quote for the lane it matches
-- (partner_quote.source = 'sheet'); every number traces to a sheet line. There are no live carrier rates here and none are claimed.
-- A sheet is a DRAFT until a person activates it; an ACTIVE sheet is never edited (a change is a new upload of the same name = version + 1, which supersedes the old one when activated).
-- Coordinators and the Owner manage sheets (permission rates.manage).

CREATE TABLE rate_sheet (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES company (id),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  mode         text NOT NULL CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  currency     char(3) NOT NULL,
  valid_from   date NOT NULL,
  valid_to     date,
  version      int NOT NULL CHECK (version >= 1),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'superseded')),
  note         text CHECK (note IS NULL OR length(note) <= 300),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CHECK ((status = 'draft') = (activated_at IS NULL))
);
SELECT app_enable_tenant_rls('rate_sheet');
CREATE UNIQUE INDEX rate_sheet_version_uq ON rate_sheet (tenant_id, lower(btrim(name)), version);
CREATE UNIQUE INDEX rate_sheet_one_active_uq ON rate_sheet (tenant_id, lower(btrim(name))) WHERE status = 'active';

CREATE TABLE rate_line (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  sheet_id      uuid NOT NULL,
  line_no       int NOT NULL CHECK (line_no >= 1),                  -- the row number in the upload (1 = the header row, so the first rate is 2)
  section       text NOT NULL DEFAULT 'freight' CHECK (section IN ('origin', 'freight', 'destination')),   -- a line may price the origin or destination part of the lane
  origin_locode text NOT NULL REFERENCES ref_unlocode (code),
  dest_locode   text NOT NULL REFERENCES ref_unlocode (code),
  equipment_key text CHECK (equipment_key IS NULL OR length(equipment_key) <= 40),   -- FCL: 20GP / 40GP / 40HC; FTL: the truck type; null = any
  basis         text NOT NULL CHECK (basis IN ('per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_shipment', 'per_awb')),
  amount        numeric(14, 4) NOT NULL CHECK (amount > 0),
  min_charge    numeric(14, 2) CHECK (min_charge IS NULL OR min_charge > 0),
  break_kg_from numeric(12, 3) CHECK (break_kg_from IS NULL OR break_kg_from >= 0),   -- air weight breaks: from this chargeable weight (inclusive) ...
  break_kg_to   numeric(12, 3),                                                          -- ... to this one (exclusive; null = open ended)
  transit_days  int CHECK (transit_days IS NULL OR transit_days > 0),
  label         text NOT NULL DEFAULT '' CHECK (length(label) <= 120),
  carrier       text CHECK (carrier IS NULL OR length(carrier) <= 120),
  routing       text CHECK (routing IS NULL OR routing IN ('direct', 'via_hub')),   -- only when the sheet says so
  via_port      text CHECK (via_port IS NULL OR length(via_port) <= 80),
  scope         text CHECK (scope IS NULL OR length(scope) <= 200),                  -- the sheet's own words on where the rate stops ("port to port")
  note          text CHECK (note IS NULL OR length(note) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sheet_id, line_no),
  FOREIGN KEY (tenant_id, sheet_id) REFERENCES rate_sheet (tenant_id, id) ON DELETE CASCADE,
  CHECK (break_kg_to IS NULL OR break_kg_from IS NULL OR break_kg_to > break_kg_from)
);
SELECT app_enable_tenant_rls('rate_line');
CREATE INDEX rate_line_lane_idx ON rate_line (tenant_id, origin_locode, dest_locode);

CREATE TABLE rate_surcharge (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  sheet_id      uuid NOT NULL,
  line_no       int NOT NULL CHECK (line_no >= 1),
  kind          text NOT NULL DEFAULT 'surcharge' CHECK (kind IN ('surcharge', 'border', 'fee')),   -- border: a GCC border-crossing charge, applied only when the lane crosses a border
  section       text NOT NULL DEFAULT 'freight' CHECK (section IN ('origin', 'freight', 'destination')),
  applies_to    text NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all', 'line')),
  line_id       uuid,                                                       -- the rate line it applies to when applies_to = 'line'
  label         text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  amount        numeric(14, 4) NOT NULL CHECK (amount >= 0),
  basis         text NOT NULL CHECK (basis IN ('per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_shipment', 'per_awb', 'percent_of_freight')),
  currency      char(3),
  from_country  char(2),                                                    -- border lines: the state the truck leaves / enters (null = any crossing)
  to_country    char(2),
  origin_locode text REFERENCES ref_unlocode (code),                        -- optional scope: only this origin / destination / size
  dest_locode   text REFERENCES ref_unlocode (code),
  equipment_key text,
  note          text CHECK (note IS NULL OR length(note) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sheet_id, line_no),
  FOREIGN KEY (tenant_id, sheet_id) REFERENCES rate_sheet (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, line_id) REFERENCES rate_line (tenant_id, id) ON DELETE CASCADE,
  CHECK ((applies_to = 'line') = (line_id IS NOT NULL)),
  CHECK ((basis = 'percent_of_freight') = (currency IS NULL))
);
SELECT app_enable_tenant_rls('rate_surcharge');

GRANT SELECT, INSERT, UPDATE, DELETE ON rate_sheet TO spot_app;
GRANT SELECT, INSERT, DELETE ON rate_line, rate_surcharge TO spot_app;

-- A quote built from a sheet line has no partner. It carries the sheet's name, version and the line number so every number traces back.
ALTER TABLE partner_quote ALTER COLUMN partner_id DROP NOT NULL;
ALTER TABLE partner_quote
  ADD COLUMN sheet_line_id uuid,
  ADD COLUMN sheet_id uuid,
  ADD COLUMN sheet_name text,
  ADD COLUMN sheet_version int,
  ADD COLUMN sheet_line_no int;
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_sheet_fk FOREIGN KEY (tenant_id, sheet_line_id) REFERENCES rate_line (tenant_id, id);
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_sheet_sheet_fk FOREIGN KEY (tenant_id, sheet_id) REFERENCES rate_sheet (tenant_id, id);
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_partner_or_sheet CHECK (partner_id IS NOT NULL OR sheet_line_id IS NOT NULL);
ALTER TABLE partner_quote DROP CONSTRAINT partner_quote_source_check;
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_source_check CHECK (source IN ('read', 'hand', 'sheet'));
CREATE INDEX partner_quote_sheet_idx ON partner_quote (tenant_id, rfq_id, sheet_line_id) WHERE sheet_line_id IS NOT NULL;
