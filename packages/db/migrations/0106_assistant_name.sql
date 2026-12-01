-- 0106_assistant_name: ADDITIVE. company_setting.assistant_name: what the company calls its in-app assistant. Null means the neutral default "MARSA Assistant".
-- Rollback: packages/db/rollback/0106_assistant_name.down.sql.
ALTER TABLE company_setting ADD COLUMN assistant_name text CHECK (assistant_name IS NULL OR char_length(btrim(assistant_name)) BETWEEN 1 AND 40);
