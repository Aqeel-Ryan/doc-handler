-- A3: switching a module on and off, a trial per module with its warnings, and the model cost attributed to the module it was spent for.
-- Never deletes a company's data. Additive only. Rollback: packages/db/rollback/0126_module_lifecycle.down.sql.
CREATE TABLE module_warning (
  tenant_id uuid NOT NULL REFERENCES tenant (id),
  module    text NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('trial_3d', 'trial_1d', 'trial_ended', 'grace_ending', 'off')),
  period    timestamptz NOT NULL,
  sent_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module, kind, period)
);
SELECT app_enable_tenant_rls('module_warning');
GRANT SELECT, INSERT, DELETE ON module_warning TO marsa_app;
ALTER TABLE llm_usage ADD COLUMN module text;
CREATE INDEX llm_usage_module_idx ON llm_usage (tenant_id, module, at);
-- A module's trial is given once; the date it was given is kept so it cannot be started again by switching off and on.
ALTER TABLE tenant_entitlement ADD COLUMN trial_used_at timestamptz;
UPDATE tenant_entitlement SET trial_used_at = starts_at WHERE status = 'trial' AND starts_at IS NOT NULL;
