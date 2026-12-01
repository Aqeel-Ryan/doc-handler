ALTER TABLE customs_declaration DROP COLUMN IF EXISTS tariff_edition_id, DROP COLUMN IF EXISTS profile_version_id, DROP COLUMN IF EXISTS country;
ALTER TABLE job DROP COLUMN IF EXISTS clearance_country_reason, DROP COLUMN IF EXISTS clearance_country_source, DROP COLUMN IF EXISTS clearance_country;
DROP TABLE IF EXISTS tariff_line;
DROP TABLE IF EXISTS tariff_edition;
DROP TABLE IF EXISTS country_profile_version;
DROP TABLE IF EXISTS tenant_customs_country;
