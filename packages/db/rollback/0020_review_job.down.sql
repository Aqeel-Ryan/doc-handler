DROP TABLE IF EXISTS shipment_contact;
ALTER TABLE outbound_message DROP COLUMN IF EXISTS also_finding_ids;
ALTER TABLE finding DROP COLUMN IF EXISTS handling, DROP COLUMN IF EXISTS handling_note, DROP COLUMN IF EXISTS handling_by, DROP COLUMN IF EXISTS handling_at;
