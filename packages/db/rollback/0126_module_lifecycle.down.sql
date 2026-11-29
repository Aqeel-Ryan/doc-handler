-- Refuses to roll back when it would delete anything a person made: any row in a table it drops, any value in a column it drops. Nothing is deleted then. Run it inside a transaction.
DO $$
DECLARE r record; k bigint;
BEGIN
  FOR r IN SELECT t FROM unnest(ARRAY['module_warning']) AS t WHERE t IS NOT NULL LOOP
    IF to_regclass(r.t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t); -- so the count sees every company's rows, not none
      EXECUTE format('SELECT count(*) FROM %I', r.t) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0126: % holds % row(s) that people made. Nothing is deleted. Export and remove them deliberately if you really mean to.', r.t, k; END IF;
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM (VALUES ('llm_usage', 'module'), ('tenant_entitlement', 'trial_used_at')) AS v(t, c) WHERE v.t IS NOT NULL LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.t AND column_name = r.c) THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t);
      EXECUTE format('SELECT count(*) FROM %I WHERE %I IS NOT NULL', r.t, r.c) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0126: %.% holds % value(s) that people entered. Nothing is deleted. Export and remove them deliberately if you really mean to.', r.t, r.c, k; END IF;
    END IF;
  END LOOP;
END $$;
DROP INDEX IF EXISTS llm_usage_module_idx;
ALTER TABLE llm_usage DROP COLUMN IF EXISTS module;
DROP TABLE IF EXISTS module_warning;
ALTER TABLE tenant_entitlement DROP COLUMN IF EXISTS trial_used_at;
ALTER TABLE llm_usage FORCE ROW LEVEL SECURITY;
ALTER TABLE tenant_entitlement FORCE ROW LEVEL SECURITY;
