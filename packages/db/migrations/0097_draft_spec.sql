-- 0097_draft_spec: ADDITIVE. job_message.spec holds what is needed to write the same draft again in another language ({"kind":..., ...inputs}), for the per-draft language choice (D-64).
-- Rollback: packages/db/rollback/0097_draft_spec.down.sql.
ALTER TABLE job_message ADD COLUMN spec jsonb;
