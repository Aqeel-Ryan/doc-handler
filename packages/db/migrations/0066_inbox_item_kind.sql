-- 0066_inbox_item_kind: additive. An item the Inbox makes for mail the Sales flow does not act on (a pre-alert, a status question, a complaint, documents sent
-- to an Operations mailbox) has kind 'inbox'. Existing kinds and rows are untouched.
-- Rollback: packages/db/rollback/0066_inbox_item_kind.down.sql (items of kind 'inbox' are removed first).
ALTER TABLE inbound_triage DROP CONSTRAINT inbound_triage_kind_check;
ALTER TABLE inbound_triage ADD CONSTRAINT inbound_triage_kind_check CHECK (kind IN ('unreadable', 'forwarded', 'new_or_change', 'inbox'));
