-- 0023: a shipment that has sent messages can be purged.
-- Before this, the purge removed everything but the sent-message records, and those point at the shipment (no cascade), so the shipment
-- could not be deleted. The purge now removes the shipment's sent-message records and saved drafts too (message metadata and the text
-- MARSA prepared; mail received from others is never stored in full), and keeps a minimal purge record: who, when, why, and counts.
-- The app role gets DELETE on outbound_message for this one purpose (nothing else deletes sent messages).
ALTER TABLE purge_record
  ADD COLUMN purge_reason text,
  ADD COLUMN findings int NOT NULL DEFAULT 0,
  ADD COLUMN messages int NOT NULL DEFAULT 0;
GRANT DELETE ON outbound_message TO marsa_app;
