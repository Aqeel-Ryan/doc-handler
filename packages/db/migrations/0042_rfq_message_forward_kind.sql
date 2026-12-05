-- 0042: a forward of RFQ mail (step 3c part 1; DECISIONS 5, 13, 35). Reply and reply all on an RFQ's mail already fit the kinds that exist (customer_reply to the customer or the
-- person inside, partner_followup to a partner). A FORWARD of RFQ mail is none of them: it goes to a person the person chooses (a colleague, a manager), with words the person writes.
-- It is kind 'rfq_forward', recipient_basis 'manual', and it goes through the ONE Send route like every other message. The text of the mail being forwarded is never stored in the row.
-- The CHECK is widened by name (the inline CHECK of 0003 got the default name rfq_message_kind_check); the other kinds and every row are untouched.
ALTER TABLE rfq_message DROP CONSTRAINT rfq_message_kind_check;
ALTER TABLE rfq_message ADD CONSTRAINT rfq_message_kind_check CHECK (kind IN ('customer_questions', 'customer_reply', 'quotation', 'partner_request', 'partner_reminder', 'customer_reminder', 'partner_followup', 'rfq_forward'));
