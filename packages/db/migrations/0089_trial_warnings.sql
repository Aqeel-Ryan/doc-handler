-- Pre-Phase 10: the two warning emails of a trial (the last trial day, and 48 hours before erasure) are sent once each; these record when. An extension clears them.
-- Rollback: packages/db/rollback/0089_trial_warnings.down.sql.
ALTER TABLE tenant_plan ADD COLUMN trial_warned_last_day_at timestamptz, ADD COLUMN trial_warned_erasure_at timestamptz;
GRANT UPDATE (trial_warned_last_day_at, trial_warned_erasure_at) ON tenant_plan TO marsa_app;
