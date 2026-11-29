-- Refuses to roll back when it would delete anything a person made: any row in a table it drops, any value in a column it drops. Nothing is deleted then. Run it inside a transaction.
DO $$
DECLARE r record; k bigint;
BEGIN
  FOR r IN SELECT t FROM unnest(ARRAY['expected_disbursement', 'payment_request', 'job_advance', 'payment_limit']) AS t WHERE t IS NOT NULL LOOP
    IF to_regclass(r.t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t); -- so the count sees every company's rows, not none
      EXECUTE format('SELECT count(*) FROM %I', r.t) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0121: % holds % row(s) that people made. Nothing is deleted. Export and remove them deliberately if you really mean to.', r.t, k; END IF;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM (VALUES ('customer_quote', 'duties_currency'), ('customer_quote', 'vat_estimate'), ('customer_quote', 'duty_estimate'), ('customer_quote', 'duties_basis'), ('customs_settings', 'advance_currency'), ('customs_settings', 'advance_threshold')) AS v(t, c) WHERE v.t IS NOT NULL LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.t AND column_name = r.c) THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t);
      EXECUTE format('SELECT count(*) FROM %I WHERE %I IS NOT NULL', r.t, r.c) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0121: %.% holds % value(s) that people entered. Nothing is deleted. Export and remove them deliberately if you really mean to.', r.t, r.c, k; END IF;
    END IF;
  END LOOP;
END $$;
ALTER TABLE customer_quote DROP COLUMN IF EXISTS duties_currency, DROP COLUMN IF EXISTS vat_estimate, DROP COLUMN IF EXISTS duty_estimate, DROP COLUMN IF EXISTS duties_basis;
DROP TABLE IF EXISTS expected_disbursement;
DROP TABLE IF EXISTS payment_request;
DROP TABLE IF EXISTS job_advance;
ALTER TABLE customs_settings DROP COLUMN IF EXISTS advance_currency, DROP COLUMN IF EXISTS advance_threshold;
DROP TABLE IF EXISTS payment_limit;
ALTER TABLE customer_quote FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_settings FORCE ROW LEVEL SECURITY;
