DROP TABLE IF EXISTS customs_check;
DROP TABLE IF EXISTS customer_instruction;
DROP TABLE IF EXISTS customer_product;
DROP TABLE IF EXISTS declaration_header;
ALTER TABLE customs_valuation DROP COLUMN IF EXISTS separately_evidence, DROP COLUMN IF EXISTS shown_separately, DROP COLUMN IF EXISTS included_duty_vat, DROP COLUMN IF EXISTS post_arrival_transport, DROP COLUMN IF EXISTS place_beyond_port, DROP COLUMN IF EXISTS inland_place, DROP COLUMN IF EXISTS origin_charges;
ALTER TABLE declaration_line DROP COLUMN IF EXISTS code_suggested, DROP COLUMN IF EXISTS code_override_reason, DROP COLUMN IF EXISTS code_confirmed_at, DROP COLUMN IF EXISTS code_confirmed_by;
ALTER TABLE tariff_line DROP COLUMN IF EXISTS notes, DROP COLUMN IF EXISTS permit_authority, DROP COLUMN IF EXISTS unit;
