-- Rolls back 0066_inbox_item_kind. Items of kind 'inbox' are deleted (their events go with them); the owner role is subject to FORCE RLS, hence the toggle.
ALTER TABLE inbound_triage NO FORCE ROW LEVEL SECURITY;
DELETE FROM inbound_triage WHERE kind = 'inbox';
ALTER TABLE inbound_triage FORCE ROW LEVEL SECURITY;
ALTER TABLE inbound_triage DROP CONSTRAINT inbound_triage_kind_check;
ALTER TABLE inbound_triage ADD CONSTRAINT inbound_triage_kind_check CHECK (kind IN ('unreadable', 'forwarded', 'new_or_change'));
