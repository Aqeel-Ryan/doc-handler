-- Puts the "exactly 12 digits" checks back. It deletes nothing: while any stored code is of another length the checks cannot be added, and this refuses with the reason. Run it inside a transaction.
DO $$
DECLARE r record; k bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('job', 'hs_code'), ('tariff_line', 'code12'), ('declaration_line', 'hs_code'), ('customer_product', 'hs_code')) AS v(t, c) LOOP
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t);
    EXECUTE format('SELECT count(*) FROM %I WHERE %I IS NOT NULL AND %I !~ %L', r.t, r.c, r.c, '^[0-9]{12}$') INTO k;
    IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0132: %.% holds % code(s) that are not 12 digits (a country with another code length). Nothing is deleted. Correct or remove those codes yourself first.', r.t, r.c, k; END IF;
  END LOOP;
  FOR r IN SELECT c.conrelid::regclass AS tbl, c.conname, a.attname
             FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
            WHERE c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%[0-9]{6,14}%' AND c.conrelid::regclass::text IN ('job', 'tariff_line', 'declaration_line', 'customer_product') LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (%I IS NULL OR %I ~ %L)', r.tbl, r.conname, r.attname, r.attname, '^[0-9]{12}$');
  END LOOP;
END $$;
ALTER TABLE job FORCE ROW LEVEL SECURITY;
ALTER TABLE tariff_line FORCE ROW LEVEL SECURITY;
ALTER TABLE declaration_line FORCE ROW LEVEL SECURITY;
ALTER TABLE customer_product FORCE ROW LEVEL SECURITY;
