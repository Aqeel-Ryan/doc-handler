-- 0066: the hand-over documents can be SENT as well as downloaded (decision 66; round 3.0 of batch 3). Additive and reversible: a widened CHECK, one nullable column made nullable, two new nullable columns;
-- no applied migration is edited and no row is changed.
-- 1. rfq_message.kind: 'handover' — a mail MARSA prepares to an address INSIDE the company (a registered user or one of the company's own domains: the same check as "Ask a colleague", decision 48) with one
--    hand-over document attached. The coordinator reads it and presses Send through the ONE Send route; the inside check runs when the draft is made, when it is edited and again at Send.
-- 2. message_file: a file attached to a draft is either a company document (the protection document) or a document MARSA generated for this draft (the hand-over PDF, kept in the private object store under
--    object_key so the person sends exactly the bytes they read; the sha256 is covered by the message hash). handover_kind says which hand-over document it is.
ALTER TABLE rfq_message DROP CONSTRAINT rfq_message_kind_check;
ALTER TABLE rfq_message ADD CONSTRAINT rfq_message_kind_check CHECK (kind IN ('customer_questions', 'customer_reply', 'quotation', 'partner_request', 'partner_reminder', 'customer_reminder', 'partner_followup', 'rfq_forward', 'colleague_question', 'partner_protection', 'partner_booking', 'handover'));

ALTER TABLE message_file ALTER COLUMN company_document_id DROP NOT NULL;
ALTER TABLE message_file ADD COLUMN object_key text CHECK (object_key IS NULL OR length(object_key) <= 300);
ALTER TABLE message_file ADD COLUMN handover_kind text CHECK (handover_kind IN ('operations', 'accounts'));
ALTER TABLE message_file ADD CONSTRAINT message_file_one_source CHECK (
  (company_document_id IS NOT NULL AND object_key IS NULL AND handover_kind IS NULL) OR (company_document_id IS NULL AND object_key IS NOT NULL AND handover_kind IS NOT NULL));

COMMENT ON TABLE message_file IS 'The file attached to a draft mail (a company document to a partner, or a hand-over document to a colleague), with the checksum the message hash covers.';
COMMENT ON COLUMN message_file.company_document_id IS 'The company document version that is attached (the protection document); empty when the file is a document MARSA generated for this draft.';
COMMENT ON COLUMN message_file.object_key IS 'Where a document MARSA generated for this draft (a hand-over PDF) is kept in the private file store; empty for a company document.';
COMMENT ON COLUMN message_file.handover_kind IS 'Which hand-over document a generated file is (operations or accounts); empty for a company document.';
