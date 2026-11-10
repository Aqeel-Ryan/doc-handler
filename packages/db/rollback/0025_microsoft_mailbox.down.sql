-- Rollback of 0025_microsoft_mailbox. Disconnect Outlook mailboxes first: rows with provider 'microsoft' or
-- mail with source 'microsoft' would block the narrowed checks (delete them, or keep 0025).
ALTER TABLE mail_message DROP CONSTRAINT mail_message_source_check;
ALTER TABLE mail_message ADD CONSTRAINT mail_message_source_check CHECK (source IN ('google', 'eml', 'msg', 'imap'));
ALTER TABLE mailbox DROP CONSTRAINT mailbox_provider_check;
ALTER TABLE mailbox ADD CONSTRAINT mailbox_provider_check CHECK (provider IN ('google', 'imap'));
