-- 0095_air_pieces: ADDITIVE, nothing dropped and no data changed. Per-piece dimensions and the air chargeable-weight settings (D-59).
-- * job.pieces and booking.pieces: what the customer states piece by piece, [{"qty":3,"length_cm":120,"width_cm":80,"height_cm":100,"weight_kg":150}, ...] (weight optional).
--   Air volumetric weight is worked from these when present; the quote keeps the pieces it was worked from on its build snapshot (partner_quote.build.air).
-- * company_setting.air_round_up_kg: the chargeable weight is rounded UP to a multiple of this (default 0.5 kg; 0 turns rounding off).
-- * company_setting.air_compare_next_break: when the chargeable weight is just below a break, charge at that higher break if it costs less (default on).
-- Rollback: packages/db/rollback/0095_air_pieces.down.sql.
ALTER TABLE job ADD COLUMN pieces jsonb CHECK (pieces IS NULL OR jsonb_typeof(pieces) = 'array');
ALTER TABLE booking ADD COLUMN pieces jsonb CHECK (pieces IS NULL OR jsonb_typeof(pieces) = 'array');
ALTER TABLE company_setting
  ADD COLUMN air_round_up_kg numeric(6,3) NOT NULL DEFAULT 0.5 CHECK (air_round_up_kg >= 0 AND air_round_up_kg <= 100),
  ADD COLUMN air_compare_next_break boolean NOT NULL DEFAULT true;
GRANT UPDATE (air_round_up_kg, air_compare_next_break) ON company_setting TO marsa_app;
