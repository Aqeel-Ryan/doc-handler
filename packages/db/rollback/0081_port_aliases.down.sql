DROP INDEX rate_line_codes_idx;
ALTER TABLE rate_surcharge DROP COLUMN destination_code, DROP COLUMN origin_code;
ALTER TABLE rate_line DROP COLUMN destination_code, DROP COLUMN origin_code;
DROP TABLE port_alias;
