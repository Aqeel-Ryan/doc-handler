-- 0078_rate_build_columns: additive. partner_quote.build keeps the line-by-line build of a quote made from a rate sheet; rate_sheet.surcharge_rows may be set once surcharges are attached.
-- Rollback: packages/db/rollback/0078_rate_build_columns.down.sql.
ALTER TABLE partner_quote ADD COLUMN build jsonb;
GRANT UPDATE (build) ON partner_quote TO marsa_app;
GRANT UPDATE (surcharge_rows) ON rate_sheet TO marsa_app;
