-- 0014_imap_mailbox: mailboxes on any host that accepts IMAP/SMTP with a password or app password (Zoho first).
-- Additive: new nullable columns, and the provider / source checks widened to include 'imap'.
--
-- The password is stored only encrypted (password_ciphertext: AES-256-GCM with MAIL_TOKEN_KEY, the same
-- format as Google tokens); it is never returned to the browser and never logged. cursor holds the last
-- INBOX UID read and cursor_validity its UIDVALIDITY (a change means "read again from window_start").
-- Rollback: packages/db/rollback/0014_imap_mailbox.down.sql.

ALTER TABLE mailbox DROP CONSTRAINT mailbox_provider_check;
ALTER TABLE mailbox ADD CONSTRAINT mailbox_provider_check CHECK (provider IN ('google', 'imap'));

ALTER TABLE mailbox
  ADD COLUMN imap_host            text,
  ADD COLUMN imap_port            int CHECK (imap_port BETWEEN 1 AND 65535),
  ADD COLUMN imap_security        text CHECK (imap_security IN ('tls', 'starttls')),
  ADD COLUMN smtp_host            text,
  ADD COLUMN smtp_port            int CHECK (smtp_port BETWEEN 1 AND 65535),
  ADD COLUMN smtp_security        text CHECK (smtp_security IN ('tls', 'starttls')),
  ADD COLUMN username             text,
  ADD COLUMN password_ciphertext  text,
  ADD COLUMN preset               text,
  ADD COLUMN save_sent_copy       boolean NOT NULL DEFAULT true,
  ADD COLUMN sent_folder          text,
  -- why the mailbox needs a person: auth | imap_disabled | certificate | unreachable (plain words in last_error)
  ADD COLUMN status_reason        text;

ALTER TABLE mail_message DROP CONSTRAINT mail_message_source_check;
ALTER TABLE mail_message ADD CONSTRAINT mail_message_source_check CHECK (source IN ('google', 'eml', 'msg', 'imap'));

-- Sending from an IMAP mailbox: whether a copy was saved in its Sent folder, and the thread it answered.
ALTER TABLE outbound_message
  ADD COLUMN sent_copy    text CHECK (sent_copy IN ('saved', 'off', 'failed', 'no_folder')),
  ADD COLUMN in_reply_to  text;
