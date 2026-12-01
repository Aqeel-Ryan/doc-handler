-- Refuses to roll back when it would lose anything a person made: a value in a column it drops (the free zone, the admission date, where duty was paid and its proof, a regime chosen by hand), or a declaration of a kind the older version does not know (it would be changed to an import). Nothing is changed then. Run it inside a transaction.
DO $$
DECLARE r record; k bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('declaration_line', 'duty_paid_in'), ('declaration_line', 'duty_paid_proof'), ('declaration_header', 'zone_name'), ('declaration_header', 'admission_until')) AS v(t, c) LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.t AND column_name = r.c) THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t); -- so the count sees every company's rows, not none
      EXECUTE format('SELECT count(*) FROM %I WHERE %I IS NOT NULL', r.t, r.c) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0122: %.% holds % value(s) that people entered. Nothing is changed. Export and remove them deliberately if you really mean to.', r.t, r.c, k; END IF;
    END IF;
  END LOOP;
  ALTER TABLE customs_declaration NO FORCE ROW LEVEL SECURITY;
  SELECT count(*) INTO k FROM customs_declaration WHERE kind_manual;
  IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0122: % declaration(s) have a regime a person chose by hand (customs_declaration.kind_manual). Nothing is changed.', k; END IF;
  SELECT count(*) INTO k FROM customs_declaration WHERE kind IN ('temporary_admission', 'free_zone_entry', 'free_zone_release');
  IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0122: % declaration(s) are a temporary admission or a free-zone entry or release, which the older version does not know; they would be turned into imports. Nothing is changed.', k; END IF;
END $$;
ALTER TABLE declaration_line DROP COLUMN IF EXISTS duty_paid_proof, DROP COLUMN IF EXISTS duty_paid_in;
ALTER TABLE declaration_header DROP COLUMN IF EXISTS admission_until, DROP COLUMN IF EXISTS zone_name;
ALTER TABLE customs_declaration DROP COLUMN IF EXISTS kind_manual;
UPDATE customs_declaration SET kind = 'import' WHERE kind IN ('temporary_admission', 'free_zone_entry', 'free_zone_release');
ALTER TABLE customs_declaration DROP CONSTRAINT customs_declaration_kind_check;
ALTER TABLE customs_declaration ADD CONSTRAINT customs_declaration_kind_check CHECK (kind IN ('import', 'bonded_entry', 'bonded_release', 'transit', 're_export', 'export'));
ALTER TABLE customs_declaration FORCE ROW LEVEL SECURITY;
ALTER TABLE declaration_header FORCE ROW LEVEL SECURITY;
ALTER TABLE declaration_line FORCE ROW LEVEL SECURITY;
