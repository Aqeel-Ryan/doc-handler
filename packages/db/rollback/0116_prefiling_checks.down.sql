ALTER TABLE tariff_edition DROP COLUMN IF EXISTS source_url;
ALTER TABLE declaration_header DROP COLUMN IF EXISTS trader_source, DROP COLUMN IF EXISTS trader_no;
ALTER TABLE declaration_line DROP COLUMN IF EXISTS permits;
