-- Reverses 0009_mail. DELETES mailbox connections and the record of linked mails (documents stay).
DROP TABLE IF EXISTS mail_unmatched, mail_link, mail_message, mailbox;
