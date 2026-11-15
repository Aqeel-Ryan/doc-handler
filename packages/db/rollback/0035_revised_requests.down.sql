-- Rollback of 0035_revised_requests. Stale quotes go back to "received"; superseded requests go back to "sent".
UPDATE job_message SET status = 'sent' WHERE status = 'superseded';
ALTER TABLE job_message DROP CONSTRAINT job_message_status_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_status_check CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled'));
UPDATE partner_quote SET status = 'received' WHERE status = 'stale';
ALTER TABLE partner_quote DROP COLUMN stale_reason;
ALTER TABLE partner_quote DROP CONSTRAINT partner_quote_status_check;
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_status_check CHECK (status IN ('received', 'selected', 'rejected'));
