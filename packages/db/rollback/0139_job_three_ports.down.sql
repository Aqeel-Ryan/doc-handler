-- Refuses to roll back while any job's three ports are not all the same: a discharge port that differs from the destination (a person set it, or the legs gave it) or a customs entry point that differs
-- (a border post, say) is information the old single column cannot hold. Nothing is deleted then. Run it inside a transaction.
DO $$
DECLARE k bigint;
BEGIN
  IF to_regclass('job') IS NOT NULL THEN
    ALTER TABLE job NO FORCE ROW LEVEL SECURITY; -- so the count sees every company's rows, not none
    SELECT count(*) INTO k FROM job WHERE COALESCE(discharge_port, destination_port) IS DISTINCT FROM destination_port OR COALESCE(customs_entry_point, destination_port) IS DISTINCT FROM destination_port;
    IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0139: % job(s) have a sea discharge port or a customs entry point that is not their destination. Nothing is deleted. Export them and make the three the same deliberately if you really mean to.', k; END IF;
  END IF;
END $$;
ALTER TABLE job DROP COLUMN IF EXISTS customs_entry_point, DROP COLUMN IF EXISTS discharge_port;
ALTER TABLE job FORCE ROW LEVEL SECURITY;
