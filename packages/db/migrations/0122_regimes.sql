-- B5: regimes (temporary admission, free-zone entry and release), the zone and admission date on the declaration header, and where duty was already paid on goods that first entered another GCC state.
-- Additive only (the allowed kinds are widened). Rollback: packages/db/rollback/0122_regimes.down.sql.
ALTER TABLE customs_declaration DROP CONSTRAINT customs_declaration_kind_check;
ALTER TABLE customs_declaration ADD CONSTRAINT customs_declaration_kind_check CHECK (kind IN ('import', 'bonded_entry', 'bonded_release', 'transit', 're_export', 'export', 'temporary_admission', 'free_zone_entry', 'free_zone_release'));
ALTER TABLE customs_declaration ADD COLUMN kind_manual boolean NOT NULL DEFAULT false;
ALTER TABLE declaration_header ADD COLUMN zone_name text, ADD COLUMN admission_until date;
ALTER TABLE declaration_line ADD COLUMN duty_paid_in char(2) CHECK (duty_paid_in IS NULL OR duty_paid_in ~ '^[A-Z]{2}$'), ADD COLUMN duty_paid_proof text;
