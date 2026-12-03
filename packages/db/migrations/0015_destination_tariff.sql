-- 0015: Round 5. The destination tariff: the company's OWN charges at the destination place (port, airport or city), per mode, container size and basis. It fills a destination gap in the
-- comparison ("our tariff") and is never stated on the quotation beyond the total. Owner-managed (permission tariff.manage); coordinators read.

CREATE TABLE destination_tariff (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES company (id),
  locode        text NOT NULL REFERENCES ref_unlocode (code),     -- the destination place as the resolver gives it: a port, or a city / airport code for road and air
  mode          text NOT NULL CHECK (mode IN ('FCL', 'LCL', 'AIR', 'FTL', 'LTL')),
  equipment_key text CHECK (equipment_key IS NULL OR equipment_key IN ('20GP', '40GP', '40HC')),   -- the container type for FCL; null = any size (and every other mode)
  label         text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  amount        numeric(14, 2) NOT NULL CHECK (amount > 0),
  currency      char(3) NOT NULL,
  basis         text NOT NULL CHECK (basis IN ('per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'per_shipment', 'per_bl', 'per_awb')),
  section       text NOT NULL DEFAULT 'destination' CHECK (section = 'destination'),
  valid_from    date NOT NULL,
  valid_to      date,
  note          text CHECK (note IS NULL OR length(note) <= 300),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  active        boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
SELECT app_enable_tenant_rls('destination_tariff');
CREATE UNIQUE INDEX destination_tariff_line_uq ON destination_tariff (tenant_id, locode, mode, coalesce(equipment_key, ''), lower(btrim(label)), valid_from);
CREATE INDEX destination_tariff_lookup_idx ON destination_tariff (tenant_id, locode, mode) WHERE active;
GRANT SELECT, INSERT, UPDATE, DELETE ON destination_tariff TO spot_app;
