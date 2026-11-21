-- Rolls back 0093. Refuses while any row uses AIR, FTL or LTL (narrowing the CHECKs would fail anyway); the new columns are dropped (data loss of those columns only).
DO $$
DECLARE r record; n bigint;
BEGIN
  SELECT (SELECT count(*) FROM rate_line WHERE mode IN ('AIR', 'FTL', 'LTL')) + (SELECT count(*) FROM job WHERE mode IN ('AIR', 'FTL', 'LTL')) INTO n;
  IF n > 0 THEN RAISE EXCEPTION 'Rows use AIR, FTL or LTL (%): remove or convert them before rolling back 0093.', n; END IF;
  FOR r IN
    SELECT c.conrelid::regclass::text AS tbl, c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
     WHERE c.contype = 'c' AND pg_get_constraintdef(c.oid) ~ '\mmode\M' AND pg_get_constraintdef(c.oid) ~ '''AIR'''
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.tbl, r.conname, replace(r.def, '''LCL''::text, ''AIR''::text, ''FTL''::text, ''LTL''::text', '''LCL''::text'));
  END LOOP;
  FOR r IN SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.conrelid = 'rate_surcharge'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) ~ 'per_truck'
  LOOP
    EXECUTE format('ALTER TABLE rate_surcharge DROP CONSTRAINT %I', r.conname);
    EXECUTE format('ALTER TABLE rate_surcharge ADD CONSTRAINT %I %s', r.conname, replace(r.def, '''per_bl''::text, ''per_kg''::text, ''per_pallet''::text, ''per_truck''::text', '''per_bl''::text'));
  END LOOP;
END $$;
ALTER TABLE rate_line DROP COLUMN basis, DROP COLUMN breaks;
ALTER TABLE rate_surcharge DROP COLUMN applies;
ALTER TABLE job DROP COLUMN pallet_count;
ALTER TABLE company_setting DROP COLUMN volumetric_divisor;
