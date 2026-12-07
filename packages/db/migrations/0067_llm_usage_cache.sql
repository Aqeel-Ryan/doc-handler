-- 0067: prompt caching (round 3.3; PROMPT-AUDIT C1 / NAME-SHIELD-RECONCILE P12 and N12). The cache breakpoint is on the system block only (the instructions and the schema), never on the mail text.
-- The usage log keeps the two token counts the API reports for the cache, so the hit rate can be measured. Counts only: no prompt or answer text. Additive: two nullable columns; no row is changed.
ALTER TABLE llm_usage ADD COLUMN cache_creation_input_tokens integer CHECK (cache_creation_input_tokens IS NULL OR cache_creation_input_tokens >= 0);
ALTER TABLE llm_usage ADD COLUMN cache_read_input_tokens integer CHECK (cache_read_input_tokens IS NULL OR cache_read_input_tokens >= 0);

COMMENT ON COLUMN llm_usage.cache_creation_input_tokens IS 'Tokens written to the prompt cache by this call (count; the cached part is the instructions and the schema, never the mail text).';
COMMENT ON COLUMN llm_usage.cache_read_input_tokens IS 'Tokens read from the prompt cache by this call (count).';
