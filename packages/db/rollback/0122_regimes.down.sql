ALTER TABLE declaration_line DROP COLUMN IF EXISTS duty_paid_proof, DROP COLUMN IF EXISTS duty_paid_in;
ALTER TABLE declaration_header DROP COLUMN IF EXISTS admission_until, DROP COLUMN IF EXISTS zone_name;
ALTER TABLE customs_declaration DROP COLUMN IF EXISTS kind_manual;
UPDATE customs_declaration SET kind = 'import' WHERE kind IN ('temporary_admission', 'free_zone_entry', 'free_zone_release');
ALTER TABLE customs_declaration DROP CONSTRAINT customs_declaration_kind_check;
ALTER TABLE customs_declaration ADD CONSTRAINT customs_declaration_kind_check CHECK (kind IN ('import', 'bonded_entry', 'bonded_release', 'transit', 're_export', 'export'));
