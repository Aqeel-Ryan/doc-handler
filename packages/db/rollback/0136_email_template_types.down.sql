-- Refuses to roll back while any supplier request records which template wrote it or which field blocked it: dropping the columns would lose that. Nothing is deleted then. Run it inside a transaction.
DO $$
DECLARE k bigint;
BEGIN
  IF to_regclass('supplier_request_draft') IS NOT NULL THEN
    ALTER TABLE supplier_request_draft NO FORCE ROW LEVEL SECURITY; -- so the count sees every company's rows, not none
    SELECT count(*) INTO k FROM supplier_request_draft WHERE template IS NOT NULL OR cardinality(blocked_fields) > 0;
    ALTER TABLE supplier_request_draft FORCE ROW LEVEL SECURITY;
    IF k > 0 THEN RAISE EXCEPTION 'Cannot roll back 0136: supplier_request_draft holds % request(s) that record which template wrote them. Nothing is deleted. Export and clear them deliberately if you really mean to.', k; END IF;
  END IF;
END $$;
ALTER TABLE supplier_request_draft DROP COLUMN IF EXISTS blocked_fields, DROP COLUMN IF EXISTS template;
