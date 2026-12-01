-- Rolls back 0089: the warning markers are dropped (a trial would be warned again).
ALTER TABLE tenant_plan DROP COLUMN trial_warned_last_day_at, DROP COLUMN trial_warned_erasure_at;
