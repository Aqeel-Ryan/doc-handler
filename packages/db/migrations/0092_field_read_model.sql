-- Model routing (docs/guides/model-routing.md): which model produced each stored field value, and why a stronger one was asked. Additive only.
-- extracted_field.read_model: the model whose reading the stored value rests on (the first read, or the escalated one that confirmed it). NULL: read before this existed.
-- extracted_field.escalated_because: the routing triggers that sent this field to the escalation model (empty: not escalated).
-- llm_usage.batch: the call went through the Batch API (priced at the batch discount).
-- Rollback: packages/db/rollback/0092_field_read_model.down.sql.
ALTER TABLE extracted_field ADD COLUMN read_model text, ADD COLUMN escalated_because text[] NOT NULL DEFAULT '{}';
ALTER TABLE llm_usage ADD COLUMN batch boolean NOT NULL DEFAULT false;
