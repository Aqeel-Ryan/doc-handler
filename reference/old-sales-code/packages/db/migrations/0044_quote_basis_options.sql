-- 0044: (a) the rate basis as the partner wrote it ("W/M", "40HC", "trip") is kept beside the normalised unit, so the screen shows their words;
-- (b) a reply that gives several priced options is its own outcome: nothing is taken, the options are kept for a person to choose from.
-- Rollback: packages/db/rollback/0044_quote_basis_options.down.sql.
ALTER TABLE partner_quote ADD COLUMN unit_said text;
ALTER TABLE partner_reply ADD COLUMN options jsonb NOT NULL DEFAULT '[]';
ALTER TABLE partner_reply DROP CONSTRAINT partner_reply_outcome_check;
ALTER TABLE partner_reply ADD CONSTRAINT partner_reply_outcome_check CHECK (outcome IN ('quote', 'declined', 'unread', 'options'));
