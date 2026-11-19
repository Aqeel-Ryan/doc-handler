-- 0035_revised_requests: when a customer's amendment changes what the partners priced.
--
-- * partner_quote.status 'stale': a quote received on the OLD details. It stays on record but never takes part in a comparison.
-- * job_message.status 'superseded': a rate request that has been replaced by a revised one (the partner is asked again with the new details).
-- Rollback: packages/db/rollback/0035_revised_requests.down.sql.

ALTER TABLE partner_quote DROP CONSTRAINT partner_quote_status_check;
ALTER TABLE partner_quote ADD CONSTRAINT partner_quote_status_check CHECK (status IN ('received', 'selected', 'rejected', 'stale'));
ALTER TABLE partner_quote ADD COLUMN stale_reason text;

ALTER TABLE job_message DROP CONSTRAINT job_message_status_check;
ALTER TABLE job_message ADD CONSTRAINT job_message_status_check CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled', 'superseded'));
