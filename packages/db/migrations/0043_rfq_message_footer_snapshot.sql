-- 0043: the footer of an RFQ draft (step 3c part 2; DECISIONS 36). An rfq_message holds the person's words as TEXT in `body`; the footer is NOT mixed into those words: a snapshot of the
-- SENDER's own footer (migration 0044, user_footer) is stored WITH the draft so that what the person reads is what is sent (the content hash covers it) and so a footer changed later is noticed
-- (Send answers 409 footer_changed until the person has read the draft again).
--   footer_user_id   whose footer it is: the person who will send it (the Send route compares it with the sender)
--   footer_version   that footer's version when the snapshot was taken (NULL: no footer was applied)
--   footer_text      the plain-text rendition (the lines, or the text of the uploaded HTML), without the '-- ' separator
--   footer_html      the HTML block (lines escaped with <br>, or the cleaned uploaded HTML), where the logo is referred to as cid:marsa-footer-logo, never a remote URL
--   footer_logo_key  the object store key of the logo (private; fetched at Send), footer_logo_type its type, footer_logo_sha256 the sha256 of its bytes (part of the hash)
--   footer_read_at   when the person last had the footer refreshed (POST .../footer/refresh): the record that they re-read it
-- All columns are NULL for a draft without a footer. Caps are CHECKs.
ALTER TABLE rfq_message
  ADD COLUMN footer_user_id     uuid,
  ADD COLUMN footer_version     integer CHECK (footer_version IS NULL OR footer_version >= 1),
  ADD COLUMN footer_text        text    CHECK (footer_text IS NULL OR char_length(footer_text) <= 4000),
  ADD COLUMN footer_html        text    CHECK (footer_html IS NULL OR char_length(footer_html) <= 40000),
  ADD COLUMN footer_logo_key    text    CHECK (footer_logo_key IS NULL OR char_length(footer_logo_key) <= 300),
  ADD COLUMN footer_logo_type   text    CHECK (footer_logo_type IS NULL OR footer_logo_type IN ('image/png', 'image/jpeg')),
  ADD COLUMN footer_logo_sha256 char(64) CHECK (footer_logo_sha256 IS NULL OR footer_logo_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN footer_read_at     timestamptz,
  ADD CONSTRAINT rfq_message_footer_whole CHECK ((footer_version IS NULL) = (footer_user_id IS NULL) AND (footer_logo_key IS NULL) = (footer_logo_sha256 IS NULL) AND (footer_logo_key IS NULL) = (footer_logo_type IS NULL));
