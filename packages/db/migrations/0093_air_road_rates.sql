-- 0093_air_road_rates: ADDITIVE, nothing dropped and no data changed. Air and road quotes from the company's own rate sheets (brief section 2.3, item 3).
-- * The mode CHECKs (FCL, LCL) on every table that has one are RELAXED to also allow AIR, FTL and LTL: each is dropped and re-added in the wider form in one statement. No row can fail the wider check.
-- * rate_line: `basis` (per_truck, per_kg, per_pallet, per_cbm: how a road rate is charged) and `breaks` (an air line's weight breaks: [{"fromKg":0,"ratePerKg":6.8},...], the sheet's own columns).
--   The equipment column (container_type) carries the truck type for road lines. `amount` stays the one headline number (an air line: the rate of its first break) so existing readers keep working.
-- * rate_surcharge: basis also per_kg, per_pallet, per_truck; `applies` = 'cross_border' limits a line to a lane that crosses a border (the GCC border charges are sheet lines).
-- * job.pallet_count: what an LTL per-pallet rate is charged on.
-- * company_setting.volumetric_divisor: air volumetric weight is the volume in cm3 over this (default 6000, a company setting).
-- Rollback: packages/db/rollback/0093_air_road_rates.down.sql (refuses while any row uses AIR, FTL or LTL).

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass::text AS tbl, c.conname, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
     WHERE c.contype = 'c' AND pg_get_constraintdef(c.oid) ~ '\mmode\M' AND pg_get_constraintdef(c.oid) ~ '''FCL''' AND pg_get_constraintdef(c.oid) ~ '''LCL'''
       AND pg_get_constraintdef(c.oid) !~ '''AIR'''
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.tbl, r.conname, replace(r.def, '''LCL''::text', '''LCL''::text, ''AIR''::text, ''FTL''::text, ''LTL''::text'));
  END LOOP;
END $$;

ALTER TABLE rate_line
  ADD COLUMN basis text CHECK (basis IS NULL OR basis IN ('per_truck', 'per_kg', 'per_pallet', 'per_cbm')),
  ADD COLUMN breaks jsonb CHECK (breaks IS NULL OR jsonb_typeof(breaks) = 'array');

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.conrelid = 'rate_surcharge'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) ~ 'per_bl'
  LOOP
    EXECUTE format('ALTER TABLE rate_surcharge DROP CONSTRAINT %I', r.conname);
    EXECUTE format('ALTER TABLE rate_surcharge ADD CONSTRAINT %I %s', r.conname, replace(r.def, '''per_bl''::text', '''per_bl''::text, ''per_kg''::text, ''per_pallet''::text, ''per_truck''::text'));
  END LOOP;
END $$;
ALTER TABLE rate_surcharge ADD COLUMN applies text CHECK (applies IS NULL OR applies = 'cross_border');

ALTER TABLE job ADD COLUMN pallet_count integer CHECK (pallet_count IS NULL OR pallet_count > 0);

ALTER TABLE company_setting ADD COLUMN volumetric_divisor integer NOT NULL DEFAULT 6000 CHECK (volumetric_divisor BETWEEN 1000 AND 20000);
GRANT UPDATE (volumetric_divisor) ON company_setting TO marsa_app;
