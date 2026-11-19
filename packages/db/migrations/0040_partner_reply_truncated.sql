-- 0040: a partner reply longer than the cap (20,000 characters) is cut; say so, so a person knows the stored text is not the whole mail.
ALTER TABLE partner_reply ADD COLUMN truncated boolean NOT NULL DEFAULT false;
