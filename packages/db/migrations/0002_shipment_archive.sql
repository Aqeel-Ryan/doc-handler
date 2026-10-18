-- Archived shipments drop out of every list and the Today view; their documents, findings and
-- audit trail are kept. Hard delete is only allowed for a shipment with nothing on it.
ALTER TABLE shipment ADD COLUMN archived_at timestamptz;
ALTER TABLE shipment ADD COLUMN archived_by text;
