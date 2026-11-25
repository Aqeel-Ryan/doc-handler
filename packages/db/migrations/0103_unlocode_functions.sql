-- 0103_unlocode_functions: ADDITIVE. ref_unlocode.functions: the UN/LOCODE "Function" string (8 positions; position 1 = sea port, 4 = airport...). Null for rows loaded before this column existed
-- until the import runs again. Used to tell a sea port from a road or rail place that shares its name when a name alone is ambiguous.
-- Rollback: packages/db/rollback/0103_unlocode_functions.down.sql.
ALTER TABLE ref_unlocode ADD COLUMN functions text CHECK (functions IS NULL OR length(functions) <= 8);
