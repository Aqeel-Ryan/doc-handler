-- Pre-Phase 10: every model call is recorded (docs/guides/usage-logging.md). The record is made INSIDE the LLM port: a call with no sink installed is refused.
-- llm_usage: tenant, task, model, tokens, and a cost only when the owner supplied prices (never invented). Calls with no company (evals, scripts) go to MARSA_USAGE_LOG instead.
-- Rollback: packages/db/rollback/0091_llm_usage.down.sql.
CREATE TABLE llm_usage (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenant (id),
  task          text NOT NULL,
  model         text NOT NULL,
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost          numeric,
  currency      char(3),
  status        integer NOT NULL DEFAULT 200,
  at            timestamptz NOT NULL DEFAULT now()
);
SELECT app_enable_tenant_rls('llm_usage');
CREATE INDEX llm_usage_tenant_at_idx ON llm_usage (tenant_id, at);
GRANT SELECT, INSERT ON llm_usage TO marsa_app;
GRANT USAGE ON SEQUENCE llm_usage_id_seq TO marsa_app;
