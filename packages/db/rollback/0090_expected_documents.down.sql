-- Rolls back 0090: the expected-document rules and their hits are dropped; export declarations are removed and the kind check goes back.
DROP TABLE doc_deadline_hit;
DROP TABLE doc_deadline_rule;
ALTER TABLE customs_declaration NO FORCE ROW LEVEL SECURITY;
DELETE FROM customs_declaration WHERE kind = 'export';
ALTER TABLE customs_declaration FORCE ROW LEVEL SECURITY;
ALTER TABLE customs_declaration DROP CONSTRAINT customs_declaration_kind_check;
ALTER TABLE customs_declaration ADD CONSTRAINT customs_declaration_kind_check CHECK (kind IN ('import', 'bonded_entry', 'bonded_release', 'transit', 're_export'));
