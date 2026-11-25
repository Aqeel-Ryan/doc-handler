-- 0101_unrecognised_discharge: ADDITIVE (replaces one CHECK with a wider one; no row changes). A discharge or arrival whose place was named but is not the final port of discharge and matches no
-- leg is stored as 'unrecognised_discharge' with the place as written: never as an arrival. A person confirms whether it is a hub or the final port (a task).
-- Rollback: packages/db/rollback/0101_unrecognised_discharge.down.sql.
ALTER TABLE shipment_milestone DROP CONSTRAINT shipment_milestone_kind_check;
ALTER TABLE shipment_milestone ADD CONSTRAINT shipment_milestone_kind_check CHECK (kind IN ('booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed',
  'transshipment_discharged', 'transshipment_loaded', 'hub_departed', 'unrecognised_discharge'));
