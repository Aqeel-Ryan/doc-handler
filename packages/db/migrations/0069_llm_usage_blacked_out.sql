-- 0069: the local reading of images before the model (decision 70, round 4.1). Before an image goes to the model, the names, addresses and phone numbers found in it on our own server are blacked out.
-- The usage log keeps WHAT KINDS and HOW MANY were blacked out on that call, as counts per placeholder class ({"CUSTOMER_PERSON": 1, "OUTSIDE_EMAIL": 2}); never the text. Null for a call with no image.
-- Additive: one nullable column; no row is changed.
ALTER TABLE llm_usage ADD COLUMN blacked_out jsonb CHECK (blacked_out IS NULL OR jsonb_typeof(blacked_out) = 'object');

COMMENT ON COLUMN llm_usage.blacked_out IS 'Round 4.1: for a call with images, the kinds and counts blacked out by the local reading step (class name to count; {} when nothing was found). Counts only, never the text.';
