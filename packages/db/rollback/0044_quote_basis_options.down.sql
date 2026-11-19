UPDATE partner_reply SET outcome = 'unread' WHERE outcome = 'options';
ALTER TABLE partner_reply DROP CONSTRAINT partner_reply_outcome_check;
ALTER TABLE partner_reply ADD CONSTRAINT partner_reply_outcome_check CHECK (outcome IN ('quote', 'declined', 'unread'));
ALTER TABLE partner_reply DROP COLUMN options;
ALTER TABLE partner_quote DROP COLUMN unit_said;
