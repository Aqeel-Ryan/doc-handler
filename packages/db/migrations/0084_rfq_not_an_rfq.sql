-- 0084: "Not an RFQ" (owner, 13 Dec 2026). A mail that was taken for a request and is not one is taken back: the RFQ is closed as cancelled and this column says it was never a request.
-- The mail-to-RFQ identifier rows are append-only (no DELETE for the application), so the mail is "unlinked" by this mark: the list, the conversation links and new-mail matching ignore an RFQ that carries it.
ALTER TABLE rfq ADD COLUMN not_an_rfq_at timestamptz;
COMMENT ON COLUMN rfq.not_an_rfq_at IS 'When a person said this was not an RFQ (the mail it was made from was not a request); empty for every real RFQ.';
