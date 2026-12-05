-- 0037: the tier of provider permission a mailbox was connected with (docs/plans/INBOX.md section 7; DECISIONS 31 and 35).
--   read    the product may only read the mailbox (today's grant: Mail.Read, gmail.readonly, an IMAP login used read-only).
--   manage  the person also allowed marking read or unread, flagging and archiving from MARSA's inbox (Mail.ReadWrite, gmail.modify, an IMAP login used with write commands).
-- It records what was GRANTED; MARSA still changes nothing until the person presses the button (decision 31). Sending is separate (send_allowed).
-- The common mailbox stays on 'read' always: it is shared, so one person's click must not change its read state for everyone (INBOX.md section 13).
ALTER TABLE mailbox ADD COLUMN mail_tier text NOT NULL DEFAULT 'read' CHECK (mail_tier IN ('read', 'manage'));
ALTER TABLE mailbox ADD CONSTRAINT mailbox_common_read_only CHECK (kind <> 'common' OR mail_tier = 'read');
