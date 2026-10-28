-- 0016: a restored shipment goes back to how it was: archived stays archived, active becomes active again.
ALTER TABLE shipment ADD COLUMN deleted_was_archived boolean;
