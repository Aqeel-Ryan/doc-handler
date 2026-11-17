-- /clear on a chat channel (Telegram): the time the person last cleared it. The chat's card state reads only the
-- messages sent after it, so a card that was waiting is sent again fresh, and nothing older holds back the next card.
-- The message log itself is kept.
ALTER TABLE person_channel ADD COLUMN cleared_at timestamptz;
