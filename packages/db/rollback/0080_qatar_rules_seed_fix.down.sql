-- Removes the migrated Qatar sets this migration (and 0075's rollback, if run) created.
ALTER TABLE customs_rule NO FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set NO FORCE ROW LEVEL SECURITY;
DELETE FROM customs_rule WHERE rule_set_id IN (SELECT id FROM customs_rule_set WHERE kind = 'migrated');
DELETE FROM customs_rule_set WHERE kind = 'migrated';
ALTER TABLE customs_rule FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_rule_set FORCE ROW LEVEL SECURITY;
