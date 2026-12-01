-- 0076_leg_mmsi: additive. shipment_leg.mmsi: the vessel's AIS identity (9 digits), typed by a person or learned from the vessel's own static data (IMO to MMSI).
-- The AIS watcher subscribes by MMSI. Rollback: packages/db/rollback/0076_leg_mmsi.down.sql.
ALTER TABLE shipment_leg ADD COLUMN mmsi text CHECK (mmsi IS NULL OR mmsi ~ '^[0-9]{9}$');
GRANT UPDATE (mmsi) ON shipment_leg TO marsa_app;
CREATE INDEX shipment_leg_mmsi_idx ON shipment_leg (mmsi) WHERE mmsi IS NOT NULL;
