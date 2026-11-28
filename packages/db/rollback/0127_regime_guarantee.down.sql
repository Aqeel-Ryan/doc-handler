DROP TABLE IF EXISTS declaration_guarantee;
ALTER TABLE declaration_header DROP COLUMN IF EXISTS reexported_on;
ALTER TABLE customs_declaration DROP COLUMN IF EXISTS regime_confirmed_at, DROP COLUMN IF EXISTS regime_confirmed_by;
