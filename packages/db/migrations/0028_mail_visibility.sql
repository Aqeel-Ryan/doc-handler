-- 0028_mail_visibility: the Owner is alerted once about a card under "Mail that needs a person" that nobody decided within the company's unclaimed time.
-- "Once" is this column: set by the same statement that decides, as rfq.unclaimed_alerted_at is. Who may see a card or a "Not read as RFQs" row is a query rule
-- (mailbox.kind and mailbox.user_id), so it needs no schema.
ALTER TABLE triage_item ADD COLUMN unhandled_alerted_at timestamptz;
