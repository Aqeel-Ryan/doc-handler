-- Rolls back 0075. The migrated Qatar sets (and any rule using the new columns) are removed; the company's CSV rules stay. The hard-coded copy is NOT restored by this file:
-- roll the code back to a commit before 0075 as well.
ALTER TABLE customs_rule NO FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set NO FORCE ROW LEVEL SECURITY;
DELETE FROM customs_rule WHERE rule_set_id IN (SELECT id FROM customs_rule_set WHERE kind = 'migrated') OR hs_prefix = '';
DELETE FROM customs_rule_set WHERE kind = 'migrated';
ALTER TABLE customs_rule FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set FORCE ROW LEVEL SECURITY;
DROP INDEX customs_rule_country_idx;
ALTER TABLE customs_rule DROP CONSTRAINT customs_rule_hs_prefix_check;
ALTER TABLE customs_rule ADD CONSTRAINT customs_rule_hs_prefix_check CHECK (hs_prefix ~ '^[0-9]{2,12}$');
ALTER TABLE customs_rule DROP COLUMN verified_at, DROP COLUMN verified_by, DROP COLUMN verification, DROP COLUMN provenance, DROP COLUMN basis, DROP COLUMN satisfied_by, DROP COLUMN label, DROP COLUMN rule_key, DROP COLUMN free_zone, DROP COLUMN country;
ALTER TABLE customs_rule_set DROP COLUMN kind;
