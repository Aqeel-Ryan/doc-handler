-- 0082_mmsi_confirmation: additive. A vessel's MMSI found by AIS discovery is a SUGGESTION until a person confirms it on the leg.
-- * shipment_leg.mmsi_status: 'confirmed' (a person typed or confirmed it); NULL means not confirmed (only confirmed vessels are watched and cross-checked).
-- * shipment_leg.mmsi_suggested / mmsi_suggested_at: what discovery found, waiting for a person.
-- * shipment_leg.imo_source: 'person' or 'document' (an IMO read from the shipment's documents is preferred).
-- Rollback: packages/db/rollback/0082_mmsi_confirmation.down.sql.
ALTER TABLE shipment_leg
  ADD COLUMN mmsi_status text CHECK (mmsi_status IS NULL OR mmsi_status = 'confirmed'),
  ADD COLUMN mmsi_suggested text CHECK (mmsi_suggested IS NULL OR mmsi_suggested ~ '^[0-9]{9}$'),
  ADD COLUMN mmsi_suggested_at timestamptz,
  ADD COLUMN imo_source text CHECK (imo_source IS NULL OR imo_source IN ('person', 'document'));
GRANT UPDATE (mmsi_status, mmsi_suggested, mmsi_suggested_at, imo_source, imo) ON shipment_leg TO marsa_app;
