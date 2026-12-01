-- Rolls back 0101: the unrecognised discharges are deleted first (the old check cannot hold them).
DELETE FROM shipment_milestone WHERE kind = 'unrecognised_discharge';
ALTER TABLE shipment_milestone DROP CONSTRAINT shipment_milestone_kind_check;
ALTER TABLE shipment_milestone ADD CONSTRAINT shipment_milestone_kind_check CHECK (kind IN ('booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed',
  'transshipment_discharged', 'transshipment_loaded', 'hub_departed'));
