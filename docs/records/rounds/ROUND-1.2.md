# Round 1.2: never ask twice (decisions 43, 44, 45)

1. **43, once per RFQ:** the server remembers a person's confirmation (table `rfq_confirmation`, migration 0051) and carries it to a later review of the same RFQ, the same field and the same words, nothing wider; shown "Confirmed by you earlier on this RFQ" with an Undo that asks again; it stops when the text differs or a fact it rests on is edited (every edit path calls `invalidateFor`). Carried for the coverage question and the second-lane review. [verified: `confirmed-once` db tests, `asked-once` browser spec]
2. **44a matched, 44b customer's answer:** a partner's coverage words are matched to the customer's request only when they are different mails from different parties (customer Message-ID hashed as the partner reply's, same sender or any customer-side address refused, image-read quotes never matched); the customer's own reply answers a place question only when MARSA's question was actually sent, the reply is in its thread, and exactly one offered choice is named (no model call). [verified]
3. **44c dependency map, 44d claim, 44e copy:** one typed map in `packages/kernel/src/confirmations.ts` with its closure; "Looks right" and every review action on an unassigned RFQ claims it by the existing claim service (a lost race is the existing 409; a closed RFQ says closed); "Same as RFQ-n" is two steps, own RFQs of the same customer only, fills only still-empty places, cargo, equipment and Incoterm, never a price, partner, quote, name or address, refused once partners were asked or a quotation was sent, with an Undo. [verified]
4. **45 Send all:** a web-only loop that presses the one Send route for each shown draft with its hash; a blocked mail stays behind with its reason (a sanctions match, an unconfirmed name or address, a changed recipient); single Send stays; `no-auto-send.unit.test.ts` unchanged. [verified]
5. **Review log and inventory:** carried, matched, customer-answered and copied rows are marked (`basis`), point to their source and never count as an agreement; Undo is not a correction; `CHECKS-INVENTORY.md` has a second block of `[answered:id]` paths; the 15 `[check:id]` tests are unchanged. [verified]

## Click count (claim counted until truly gone)
Before (53a9311, claim pressed) 8, 9, 9, 7 (case d, carry off); after 7, 8, 8, 6. Case (d) is measured with a test-only set-up because **a sent quotation cannot be replaced after a customer revision (open item for the owner)**. Table: `docs/records/REVIEW-SCREENS.md`.

## W3 review
Review 1: NOT READY. Blocking: (1) 44b did not require that the question was ever sent; (2) a second-lane carry survived lane edits; (3) the "independent sources" guard compared values from two namespaces and could never see the same mail. All three fixed. Non-blocking taken: Undo no longer a correction; Undo for copied and customer-answered lines; two-step copy that fills only empty fields; closed-RFQ claim message; case (d) asserts the number of questions asked; Send-all hash wording and a hash test; Undo withdraws a dependent draft; REVIEW-LATER marks two OWNER DECISIONS (the stored answering sentence, decision 33/13; coverage carried across partners with an identical sentence). Review 2: see the end of this file.

## Open for the owner
- Replacing a sent quotation after a customer revision (touches Send and price): needs a decision.
- The stored answering sentence (<= 300 characters) in `rfq_confirmation.evidence` and `review_log.evidence`: accept or not (decision 33).
- A coverage answer carried across partners when the partner's sentence is identical: yes or no.
- 44a matching exists for the coverage question only (name and address have one source each).

Checked against DECISIONS.md: decisions 5, 12, 19, 43, 44, 45 met; nothing carried, matched or skipped that decisions forbid (Send, a sanctions match, an approval, price, an image number); decision 33 raised as an owner question (the answering sentence).

Review 2 (re-review of the three fixes and migration 0051): no blocking finding; the pin of 0051 matches the file; Undo is not a correction. Non-blocking, logged in REVIEW-LATER: "Same as RFQ-n" can overwrite a lane's mode when the lane has no equipment yet; a pasted partner reply counts as an independent source; two minor dead-code and invalidation notes.

Pipeline: unit 140 files 2306 tests, evals OK, db 112 files 1182 tests, browser 585 passed 5 skipped. The English-first rule (decision 52) is not yet applied to the pipeline (the full suite still runs in both languages).
