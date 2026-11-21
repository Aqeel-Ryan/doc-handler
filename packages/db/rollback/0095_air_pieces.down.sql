-- Rolls back 0095: drops the pieces columns (the per-piece dimensions on jobs and bookings are lost; weights and volumes stay) and the two air settings.
ALTER TABLE company_setting DROP COLUMN air_round_up_kg, DROP COLUMN air_compare_next_break;
ALTER TABLE booking DROP COLUMN pieces;
ALTER TABLE job DROP COLUMN pieces;
