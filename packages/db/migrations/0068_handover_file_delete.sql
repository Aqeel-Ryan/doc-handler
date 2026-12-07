-- 0068: the hand-over PDF's retention (decision 66; the owner's ruling of round 3.3, docs/records/REVIEW-LATER.md "OWNER DECISION NEEDED (what is stored)").
--
-- A hand-over PDF made for a prepared mail (accounts: the selling price and the partner amounts) is kept with the RFQ like the quotation PDF ONCE SENT. It is deleted when its draft is cancelled or
-- replaced, when drafting fails after the file was stored, and when the RFQ is removed. No orphans.
--
-- The app may now delete a message_file row, but ONLY the row of a hand-over document whose mail was CANCELLED (a replaced draft, a draft cancelled at reopen). The mail itself (rfq_message) stays
-- on record, cancelled; only the pointer to the deleted object goes. A sent hand-over, a company document attached to a mail, and any other row can never be deleted by the app (restrictive policy, for spot_app only:
-- the removal of a whole RFQ, which no screen does today, is not the app's act).
-- The object is deleted first and the row after it, so a failed delete leaves the row for the sweep (packages/outcome/src/service/handover-files.ts) to try again.

GRANT DELETE ON message_file TO spot_app;
CREATE POLICY message_file_delete_cancelled_handover ON message_file AS RESTRICTIVE FOR DELETE TO spot_app
  USING (handover_kind IS NOT NULL AND EXISTS (SELECT 1 FROM rfq_message m WHERE m.tenant_id = message_file.tenant_id AND m.id = message_file.message_id AND m.status = 'cancelled'));
