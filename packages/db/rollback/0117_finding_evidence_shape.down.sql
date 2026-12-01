ALTER TABLE finding DROP CONSTRAINT IF EXISTS finding_evidence_shape;
DROP FUNCTION IF EXISTS finding_evidence_valid(jsonb);
