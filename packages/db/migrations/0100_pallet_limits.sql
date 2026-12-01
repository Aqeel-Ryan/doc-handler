-- 0100_pallet_limits: ADDITIVE. company_setting.pallet_limits: the most pallets a container of each length plausibly holds, as {"20": 14, "40": 25, "45": 28}. Empty means the defaults in code.
-- A packages-per-container check WARNS (never blocks) when a document's pallet count cannot fit the containers on the job.
-- Rollback: packages/db/rollback/0100_pallet_limits.down.sql.
ALTER TABLE company_setting ADD COLUMN pallet_limits jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(pallet_limits) = 'object');
