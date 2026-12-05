-- 0033: a partner's reply file that passed every check but could not be written to file storage (the store was down) is recorded as 'not_stored', with the reason
-- in `scan`, instead of the whole reply failing. The reply itself (its text and what was read from it) is kept; the file is in the partner's mail and can be added
-- again by hand (docs/records/FAILURE-BEHAVIOUR.md).
ALTER TABLE partner_reply_file DROP CONSTRAINT IF EXISTS partner_reply_file_status_check;
ALTER TABLE partner_reply_file ADD CONSTRAINT partner_reply_file_status_check CHECK (status IN ('stored', 'refused_malware', 'refused_limit', 'refused_type', 'not_stored'));
