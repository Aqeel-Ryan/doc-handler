-- Rollback of 0014_imap_mailbox. Disconnect IMAP mailboxes first: rows with provider 'imap' or mail with
-- source 'imap' would block the narrowed checks (delete them, or keep 0014).
ALTER TABLE outbound_message DROP COLUMN IF EXISTS in_reply_to, DROP COLUMN IF EXISTS sent_copy;
ALTER TABLE mail_message DROP CONSTRAINT mail_message_source_check;
ALTER TABLE mail_message ADD CONSTRAINT mail_message_source_check CHECK (source IN ('google', 'eml', 'msg'));
ALTER TABLE mailbox
  DROP COLUMN IF EXISTS status_reason, DROP COLUMN IF EXISTS sent_folder, DROP COLUMN IF EXISTS save_sent_copy, DROP COLUMN IF EXISTS preset,
  DROP COLUMN IF EXISTS password_ciphertext, DROP COLUMN IF EXISTS username, DROP COLUMN IF EXISTS smtp_security, DROP COLUMN IF EXISTS smtp_port,
  DROP COLUMN IF EXISTS smtp_host, DROP COLUMN IF EXISTS imap_security, DROP COLUMN IF EXISTS imap_port, DROP COLUMN IF EXISTS imap_host;
ALTER TABLE mailbox DROP CONSTRAINT mailbox_provider_check;
ALTER TABLE mailbox ADD CONSTRAINT mailbox_provider_check CHECK (provider IN ('google'));
