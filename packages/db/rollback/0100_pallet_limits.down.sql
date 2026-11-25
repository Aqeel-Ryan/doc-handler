-- Rolls back 0100: drops company_setting.pallet_limits (the check then uses the defaults in code).
ALTER TABLE company_setting DROP COLUMN pallet_limits;
