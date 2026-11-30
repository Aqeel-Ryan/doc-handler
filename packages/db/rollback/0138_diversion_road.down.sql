-- Refuses to roll back while anything a person (or the arrival) made with 0138 exists: a clock started with no days or with a place, a transit record or several crossings of one container, a job's
-- "duty paid at", a diversion charge or a recharge decision. Nothing is deleted then. Run it inside a transaction.
DO $$
DECLARE r record; k bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('job_free_time', 'free_days IS NULL OR source = ''milestone'' OR start_place IS NOT NULL', 'clocks started by an arrival or with a place'),
    ('shipment_milestone', 'transit IS NOT NULL', 'transit records'),
    ('job', 'duty_paid_at IS NOT NULL', 'jobs with "duty paid at" set'),
    ('job_charge', 'kind = ''diversion'' OR recharge_status IS NOT NULL', 'diversion charges or recharge decisions')
  ) AS t(tbl, cond, what) LOOP
    IF to_regclass(r.tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', r.tbl); -- so the count sees every company's rows, not none
      EXECUTE format('SELECT count(*) FROM %I WHERE %s', r.tbl, r.cond) INTO k;
      IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0138: % holds % row(s) of %. Nothing is deleted. Export and clear them deliberately if you really mean to.', r.tbl, k, r.what; END IF;
    END IF;
  END LOOP;
  IF to_regclass('shipment_milestone') IS NOT NULL THEN
    SELECT count(*) INTO k FROM (SELECT 1 FROM shipment_milestone WHERE kind = 'border_crossed' GROUP BY shipment_id, COALESCE(container_no, ''), COALESCE(leg_id, '00000000-0000-0000-0000-000000000000'::uuid) HAVING count(*) > 1) x;
    IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0138: % container(s) have more than one border crossing recorded, and the old key allows one. Nothing is deleted.', k; END IF;
  END IF;
END $$;
ALTER TABLE job_charge DROP CONSTRAINT IF EXISTS job_charge_recharge_ck;
ALTER TABLE job_charge DROP COLUMN IF EXISTS recharge_note, DROP COLUMN IF EXISTS recharge_at, DROP COLUMN IF EXISTS recharge_by, DROP COLUMN IF EXISTS recharge_status;
ALTER TABLE job_charge DROP CONSTRAINT job_charge_kind_check;
ALTER TABLE job_charge ADD CONSTRAINT job_charge_kind_check CHECK (kind IN ('freight', 'duty', 'transport', 'handling', 'other'));
ALTER TABLE job DROP COLUMN IF EXISTS duty_paid_at;
DROP INDEX IF EXISTS shipment_milestone_fact_leg_uq;
CREATE UNIQUE INDEX shipment_milestone_fact_leg_uq ON shipment_milestone (shipment_id, kind, COALESCE(container_no, ''), COALESCE(leg_id, '00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE shipment_milestone DROP COLUMN IF EXISTS transit;
ALTER TABLE job_free_time DROP COLUMN IF EXISTS start_place;
ALTER TABLE job_free_time DROP CONSTRAINT IF EXISTS job_free_time_source_check;
ALTER TABLE job_free_time ADD CONSTRAINT job_free_time_source_check CHECK (source IN ('document', 'entered'));
ALTER TABLE job_free_time DROP CONSTRAINT IF EXISTS job_free_time_free_days_check;
ALTER TABLE job_free_time ALTER COLUMN free_days SET NOT NULL;
ALTER TABLE job_free_time ADD CONSTRAINT job_free_time_free_days_check CHECK (free_days >= 1 AND free_days <= 365);
