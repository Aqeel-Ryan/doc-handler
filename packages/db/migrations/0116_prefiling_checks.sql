-- B3: permits attached to a line, the importer's preferred-trader number on the declaration header, and the source URL of a tariff edition.
-- Additive only. Rollback: packages/db/rollback/0116_prefiling_checks.down.sql.
ALTER TABLE declaration_line ADD COLUMN permits jsonb NOT NULL DEFAULT '[]';
ALTER TABLE declaration_header ADD COLUMN trader_no text, ADD COLUMN trader_source text;
ALTER TABLE tariff_edition ADD COLUMN source_url text;
