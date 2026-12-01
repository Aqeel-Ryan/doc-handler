-- One shape for the evidence of a problem, enforced by the database: a list of items, each with the keys of packages/kernel/src/evidence.ts. Rows written before this migration
-- are not re-checked (NOT VALID); every insert and update from now on is.
-- Rollback: packages/db/rollback/0117_finding_evidence_shape.down.sql.
CREATE FUNCTION finding_evidence_valid(e jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(e) = 'array' AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(e) x
    WHERE NOT COALESCE(
      jsonb_typeof(x) = 'object'
      AND x->>'role' IN ('subject', 'agreeing', 'reference')
      AND jsonb_typeof(x->'fieldId') = 'string' AND jsonb_typeof(x->'documentId') = 'string' AND jsonb_typeof(x->'docType') = 'string' AND jsonb_typeof(x->'path') = 'string'
      AND jsonb_typeof(x->'raw') IN ('string', 'null') AND jsonb_typeof(x->'confidence') = 'number' AND jsonb_typeof(x->'page') IN ('number', 'null'), false
    ))
$$;
ALTER TABLE finding ADD CONSTRAINT finding_evidence_shape CHECK (finding_evidence_valid(evidence)) NOT VALID;
