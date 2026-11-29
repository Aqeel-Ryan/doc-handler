-- The length of a tariff code is the country's (its profile's tariff_code_length), not twelve everywhere. The four database checks that said "exactly 12 digits" are relaxed to "digits, 6 to 14": the engine
-- checks the exact length against the profile of the job's country (and the tariff import against the profile of the edition's country). Additive in effect: every row that was valid stays valid.
-- Rollback: packages/db/rollback/0132_code_length_from_profile.down.sql puts the twelve-digit checks back, and refuses (deleting nothing) while a code of another length is stored.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.conrelid::regclass AS tbl, c.conname, a.attname
             FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
            WHERE c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%[0-9]{12}%' AND c.conrelid::regclass::text IN ('job', 'tariff_line', 'declaration_line', 'customer_product') LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (%I IS NULL OR %I ~ %L)', r.tbl, r.conname, r.attname, r.attname, '^[0-9]{6,14}$');
  END LOOP;
END $$;
