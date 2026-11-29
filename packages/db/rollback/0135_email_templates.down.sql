-- Refuses to roll back while anything a person made exists: a template (theirs or the company's), a version in the history, or a signature. Nothing is deleted then. Run it inside a transaction.
DO $$
DECLARE r record; k bigint;
BEGIN
  FOR r IN SELECT t FROM unnest(ARRAY['email_template', 'email_template_version', 'user_email_signature']) AS t LOOP
    IF to_regclass(r.t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.t); -- so the count sees every company's rows, not none
      EXECUTE format('SELECT count(*) FROM %I', r.t) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0135: % holds % row(s) that people made. Nothing is deleted. Export and remove them deliberately if you really mean to.', r.t, k; END IF;
    END IF;
  END LOOP;
END $$;
DROP TABLE IF EXISTS user_email_signature;
DROP TABLE IF EXISTS email_template_version;
DROP TABLE IF EXISTS email_template;
