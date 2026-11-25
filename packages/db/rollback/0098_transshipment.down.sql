-- Rolls back 0098. Leg, hub-event and per-container data entered since are lost; milestones of the three hub kinds are deleted first (the old check cannot hold them).
ALTER TABLE partner_quote DROP COLUMN routing, DROP COLUMN via_port;
ALTER TABLE rate_surcharge DROP COLUMN via_code;
ALTER TABLE rate_line DROP COLUMN routing, DROP COLUMN via_port, DROP COLUMN via_code;
ALTER TABLE shipment DROP COLUMN transit_through_country;
ALTER TABLE client DROP COLUMN transshipment_updates;
ALTER TABLE company_setting DROP COLUMN tracking_dwell_hours;
ALTER TABLE port_event DROP COLUMN location;
DELETE FROM shipment_milestone WHERE kind IN ('transshipment_discharged', 'transshipment_loaded', 'hub_departed');
ALTER TABLE shipment_milestone DROP CONSTRAINT shipment_milestone_kind_check;
ALTER TABLE shipment_milestone ADD CONSTRAINT shipment_milestone_kind_check CHECK (kind IN ('booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed'));
DROP INDEX IF EXISTS shipment_milestone_leg_idx;
ALTER TABLE shipment_milestone DROP COLUMN leg_id, DROP COLUMN location, DROP COLUMN location_code;
DROP TABLE leg_container;
ALTER TABLE shipment_leg DROP COLUMN mode, DROP COLUMN kind, DROP COLUMN carrier, DROP COLUMN load_locode, DROP COLUMN discharge_locode, DROP COLUMN actual_departure, DROP COLUMN actual_arrival, DROP COLUMN info_last_free_day;
