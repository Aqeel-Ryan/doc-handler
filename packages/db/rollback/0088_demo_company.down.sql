-- Rolls back 0088: the demo flag is dropped (a demo company becomes an ordinary one).
ALTER TABLE company_setting DROP COLUMN demo;
