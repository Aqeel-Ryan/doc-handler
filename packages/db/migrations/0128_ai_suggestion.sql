-- The AI decision trail: one record per thing a model (or a rule standing in for one) suggested to a person, what it was based on, how sure it was, and what the person decided.
-- Additive; nothing is deleted when a decision is made. Rollback: packages/db/rollback/0128_ai_suggestion.down.sql.
CREATE TABLE ai_suggestion (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenant (id),
  kind           text NOT NULL CHECK (kind IN ('tariff_code', 'arabic_translation', 'document_classification', 'extraction_value', 'status_reading', 'reply_classification')),
  subject_type   text NOT NULL,
  subject_id     text NOT NULL,
  job_id         uuid,
  shipment_id    uuid,
  source         text NOT NULL CHECK (source IN ('model', 'rules', 'library')),
  model          text,
  prompt_version text,
  input_refs     jsonb NOT NULL DEFAULT '{}',
  output         jsonb NOT NULL,
  certainty      text,
  recording_id   text,
  usage_ids      bigint[] NOT NULL DEFAULT '{}',
  decision       text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'accepted', 'edited', 'overridden')),
  decided_by     text,
  decided_at     timestamptz,
  decision_reason text,
  decision_output jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_suggestion_decided CHECK ((decision = 'pending') = (decided_by IS NULL))
);
CREATE INDEX ai_suggestion_subject_idx ON ai_suggestion (tenant_id, subject_type, subject_id, created_at DESC);
CREATE INDEX ai_suggestion_job_idx ON ai_suggestion (tenant_id, job_id) WHERE job_id IS NOT NULL;
CREATE INDEX ai_suggestion_shipment_idx ON ai_suggestion (tenant_id, shipment_id) WHERE shipment_id IS NOT NULL;
SELECT app_enable_tenant_rls('ai_suggestion');
GRANT SELECT, INSERT, UPDATE (decision, decided_by, decided_at, decision_reason, decision_output) ON ai_suggestion TO marsa_app;
