DROP INDEX IF EXISTS llm_usage_module_idx;
ALTER TABLE llm_usage DROP COLUMN IF EXISTS module;
DROP TABLE IF EXISTS module_warning;
ALTER TABLE tenant_entitlement DROP COLUMN IF EXISTS trial_used_at;
