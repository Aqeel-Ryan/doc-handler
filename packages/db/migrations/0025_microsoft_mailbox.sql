-- 0025_microsoft_mailbox: Outlook / Microsoft 365 mailboxes through Microsoft Graph (read only).
-- Additive: the provider / source checks widened to include 'microsoft'. No new columns: the OAuth tokens
-- use token_ciphertext (AES-256-GCM with MAIL_TOKEN_KEY, the same format as Google tokens); cursor holds
-- {"at": <arrival time of the newest mail read>, "ids": [<ids read at that time>]} and cursor_validity the
-- mailbox address (packages/mail/src/outlook-sync.ts).
-- Rollback: packages/db/rollback/0025_microsoft_mailbox.down.sql.

ALTER TABLE mailbox DROP CONSTRAINT mailbox_provider_check;
ALTER TABLE mailbox ADD CONSTRAINT mailbox_provider_check CHECK (provider IN ('google', 'imap', 'microsoft'));

ALTER TABLE mail_message DROP CONSTRAINT mail_message_source_check;
ALTER TABLE mail_message ADD CONSTRAINT mail_message_source_check CHECK (source IN ('google', 'eml', 'msg', 'imap', 'microsoft'));
