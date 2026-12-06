-- 0046: a new confirm-card action, `change_choice` (step 3d): Aqeel shows a card to change one of the person's own ask-once answers (DECISIONS 18 and 39).
-- Only the list of allowed actions grows; no row is touched.
ALTER TABLE aqeel_card DROP CONSTRAINT IF EXISTS aqeel_card_action_check;
ALTER TABLE aqeel_card ADD CONSTRAINT aqeel_card_action_check CHECK (action IN ('send', 'claim', 'pass_on', 'extend', 'outcome', 'create_rfq', 'change_choice'));
