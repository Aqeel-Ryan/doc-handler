-- no-transaction
-- 0099_milestone_leg_key: the milestone's unique key now includes the leg, so the same kind of fact can happen at two hubs (and the same port twice) on one shipment.
-- Order (owner's decision, 25 Nov 2026): pnpm backup -> create the new unique index CONCURRENTLY -> verify it -> drop shipment_milestone_fact_uq.
-- The new key has MORE columns than the old one, so no existing row can clash. An event with no known leg has leg_id NULL, which is the nil uuid in the key: today's behaviour.
-- Each statement runs on its own (CREATE INDEX CONCURRENTLY cannot run inside a transaction), split by the line "--;;".
-- Rollback: packages/db/rollback/0099_milestone_leg_key.down.sql.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS shipment_milestone_fact_leg_uq ON shipment_milestone (shipment_id, kind, COALESCE(container_no, ''), COALESCE(leg_id, '00000000-0000-0000-0000-000000000000'::uuid));
--;;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = 'shipment_milestone_fact_leg_uq' AND i.indisvalid AND i.indisready AND i.indisunique) THEN
    RAISE EXCEPTION 'shipment_milestone_fact_leg_uq is not valid: the old key is kept. Drop the invalid index and run the migration again.';
  END IF;
  IF (SELECT count(*) FROM (SELECT 1 FROM shipment_milestone GROUP BY shipment_id, kind, COALESCE(container_no, ''), COALESCE(leg_id, '00000000-0000-0000-0000-000000000000'::uuid) HAVING count(*) > 1) x) > 0 THEN
    RAISE EXCEPTION 'duplicate milestones under the new key: the old key is kept';
  END IF;
END $$;
--;;
DROP INDEX IF EXISTS shipment_milestone_fact_uq;
