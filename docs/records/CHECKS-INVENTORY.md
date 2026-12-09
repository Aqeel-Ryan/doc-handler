# CHECKS-INVENTORY: every check, confirmation and block on the RFQ page, and who enforces it

Written 6 Dec 2026 (3d run, A1). It covers **what MARSA prepares**: the partner request, the quotation, the booking confirmation and the questions to the customer. Mail the user writes himself is NOT checked by MARSA (decision 42): a reply, reply all or forward he writes on RFQ mail is plain mail from his own mailbox, to anyone, with a notice (never a block) when it would show the customer's mail to a known partner or go to a party with an uncleared sanctions match, and one audit row, `rfq.mail_written_by_user` (who, when, which RFQ, written by the user, whether the original was included, whether a recipient was a known partner or a party with an open match; no address, subject or text; the application role cannot change or delete audit rows). The check "no customer in a partner mail" below therefore covers PREPARED mail only.

**Server or screen.** "server" means the API refuses the act whatever screen calls it; "screen" means only a page held it back. Result of this walk: **nineteen checks (fifteen, and four added in round 2.3 for After Won), all enforced by the server, each with its own named API test (strict: S1).** One was not when this inventory was started: *the customer name must be confirmed before a quotation is drafted* was held back only by the RFQ page (`readiness.quotation` was read by the page and by no route). It is now refused by `POST /rfqs/:id/quotation` and `/revise` (409 `not_ready`, the same words), with a test. No check remains that only a screen enforces, so nothing is left to move.

**The test.** `apps/api/test/checks-inventory.unit.test.ts` reads the table below and fails when a check lists no proof, when its proof file does not exist, when its exact test id (`[check:<id>]`) is not in the title of exactly one `it(...)` of that file, when that test makes no assertion, or when a check is marked "screen". Each of those tests tries the action WITHOUT satisfying the check and expects that check's own refusal. The review screens (A1) call these same routes, so a check that blocks at the route blocks on the new screens; the browser journeys then walk the screens.

```json
[
 {
  "id": "customer_address_confirmed",
  "what": "An address that did not come from a verified sender is not written to until a person confirms it",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (unconfirmedCustomerRecipient: 409 address_not_confirmed, at Send)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:customer_address_confirmed]"
  }
 },
 {
  "id": "customer_name_confirmed",
  "what": "A quotation needs the customer's name confirmed (and a customer picked)",
  "enforcedBy": "server",
  "where": "apps/api/src/modules/quotation/quotation.controller.ts (rfqReadiness, 409 not_ready, at make and revise). BEFORE the 3d run only the RFQ page held this back",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:customer_name_confirmed]"
  }
 },
 {
  "id": "lane_places_equipment",
  "what": "Both places confirmed, the mode's equipment, a customer and contact before any partner is asked",
  "enforcedBy": "server",
  "where": "packages/intake/src/service/readiness.ts via sourcing.ts (assertCanStartPartnerRequests: 409 not_ready)",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "testId": "[check:lane_places_equipment]"
  }
 },
 {
  "id": "duplicate_hold",
  "what": "A possible duplicate holds the RFQ until a person releases it with a note",
  "enforcedBy": "server",
  "where": "readiness.ts (field duplicate) at the same gate",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "testId": "[check:duplicate_hold]"
  }
 },
 {
  "id": "image_read_confirmed",
  "what": "Fields read from an image are confirmed by a person before partners are asked",
  "enforcedBy": "server",
  "where": "readiness.ts (field image_unconfirmed) at the same gate",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "testId": "[check:image_read_confirmed]"
  }
 },
 {
  "id": "partner_image_figures_confirmed",
  "what": "The figures read from a partner's image must be confirmed before the price can be chosen",
  "enforcedBy": "server",
  "where": "packages/quoting/src/compare/build.ts (an unconfirmed image quote makes the option not eligible)",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "testId": "[check:partner_image_figures_confirmed]"
  }
 },
 {
  "id": "coverage_confirmed",
  "what": "The coverage of every quote of the chosen option is confirmed once (422 coverage_question)",
  "enforcedBy": "server",
  "where": "packages/quoting/src/compare/choose-coverage.ts via chooseOption",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "testId": "[check:coverage_confirmed]"
  }
 },
 {
  "id": "incomplete_acknowledged",
  "what": "An incomplete option can be chosen only after the person acknowledges what is not priced",
  "enforcedBy": "server",
  "where": "chooseOption (acknowledgedReasons, 422)",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "testId": "[check:incomplete_acknowledged]"
  }
 },
 {
  "id": "sanctions_match_blocks",
  "what": "A prepared mail to a party with an uncleared sanctions match is blocked; stale lists warn",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (sanctionsGuard, at Send)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:sanctions_match_blocks]"
  }
 },
 {
  "id": "approval_before_send",
  "what": "A quotation needing a manager's approval (markup, credit terms, protection-document skip) is blocked until approved for the terms and hash now",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (ensureApprovals, draftApproval, at Send)",
  "proof": {
   "file": "apps/api/test/approvals-api.db.test.ts",
   "testId": "[check:approval_before_send]"
  }
 },
 {
  "id": "no_customer_in_partner_text",
  "what": "A partner mail never names the customer (subject, body, footer): refused when written and again at Send",
  "enforcedBy": "server",
  "where": "packages/sourcing (assertNoCustomer) and prepare.ts; the draft view now also warns when the footer names the customer",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:no_customer_in_partner_text]"
  }
 },
 {
  "id": "quotation_current_and_valid",
  "what": "A quotation that was replaced, withdrawn or is past its validity is not sent",
  "enforcedBy": "server",
  "where": "prepare.ts (quotation_not_current, quotation_expired)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:quotation_current_and_valid]"
  }
 },
 {
  "id": "content_hash",
  "what": "What the person read (words, recipients, footer, file) is exactly what is sent; a change means read again",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/hash.ts and prepare.ts (409 changed_read_again, footer_changed)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:content_hash]"
  }
 },
 {
  "id": "send_limits_and_mailbox",
  "what": "Sending only from the person's own mailbox that is allowed to send; the hourly cap",
  "enforcedBy": "server",
  "where": "prepare.ts (pickMailbox, hourly_cap)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:send_limits_and_mailbox]"
  }
 },
 {
  "id": "no_send_without_person",
  "what": "Nothing is sent without a person pressing Send",
  "enforcedBy": "server",
  "where": "apps/api/src/modules/send/send.controller.ts",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "testId": "[check:no_send_without_person]"
  }
 },
 {
  "id": "protection_document_current",
  "what": "The partner protection document that goes out is the CURRENT company document: when the Owner replaced it after the draft was made, Send is refused (409 document_replaced) until the person has brought the draft up to date and read it again (round 2.3)",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (partner_protection); the hash covers the attached file's sha256 (hash.ts)",
  "proof": {
   "file": "apps/api/test/booking-api.db.test.ts",
   "testId": "[check:protection_document_current]"
  }
 },
 {
  "id": "protection_resolved_before_booking",
  "what": "A booking confirmation is sent only when its leg's protection step is over: no case applies, the document was skipped (with the manager's approval where there is one), or the partner replied and the reply was read; never while the partner declined the document (round 2.3)",
  "enforcedBy": "server",
  "where": "packages/kernel/src/booking-state.ts (bookingBlocked), asked by prepare.ts (partner_booking) and by the draft route",
  "proof": {
   "file": "apps/api/test/booking-api.db.test.ts",
   "testId": "[check:protection_resolved_before_booking]"
  }
 },
 {
  "id": "booking_reply_read",
  "what": "The partner's reply to the protection document is read by a person (a tick, recorded) before the booking confirmation can be written or sent; nothing reads it for prices (round 2.3)",
  "enforcedBy": "server",
  "where": "packages/kernel/src/booking-state.ts (reply_in), packages/outcome (markReplyRead), prepare.ts",
  "proof": {
   "file": "apps/api/test/booking-api.db.test.ts",
   "testId": "[check:booking_reply_read]"
  }
 },
 {
  "id": "booking_parties_complete",
  "what": "The shipper and the consignee are named and checked by a person (\"Looks right\") before the booking confirmation is written or sent; a party read from the customer's mail is not used until then (round 2.3)",
  "enforcedBy": "server",
  "where": "packages/kernel/src/booking-state.ts (bookingBlocked), packages/outcome (draftBooking, confirmParties), prepare.ts",
  "proof": {
   "file": "apps/api/test/booking-api.db.test.ts",
   "testId": "[check:booking_parties_complete]"
  }
 },
 {
  "id": "cargo_flag_answered",
  "what": "When the model and the rules disagree on dangerous goods or temperature (only one of the two readings found it: an open check_dangerous_goods / check_reefer flag), partners are not asked until a person answers it on Check the request (dangerous goods yes / no; a reefer with its temperature / not a reefer); the answer sets the RFQ's mark and what the partner request says (round 5.0)",
  "enforcedBy": "server",
  "where": "packages/intake/src/service/readiness.ts (fields cargo_dangerous_goods, cargo_reefer: 409 not_ready at assertCanStartPartnerRequests); answered by packages/intake/src/service/cargo-check.ts (answerCargoFlag) through POST /rfqs/:id/check-request (cargo)",
  "proof": {
   "file": "apps/api/test/cargo-flag-check-api.db.test.ts",
   "testId": "[check:cargo_flag_answered]"
  }
 },
 {
  "id": "reefer_fields_set",
  "what": "When the container is a reefer (20RF, 40RF), its set temperature (a figure, not only the word chilled or frozen) and its commodity must be filled before any partner is asked; the temperature is answered on Check the request, in the same question as the other temperature check, which is open until it is given",
  "enforcedBy": "server",
  "where": "packages/intake/src/service/readiness.ts (fields reefer_set_temperature, reefer_commodity: 409 not_ready at assertCanStartPartnerRequests); the question is derived in packages/intake/src/service/cargo-check.ts (reeferBoxNeedsTemperature, withReeferBoxFlag) and answered by answerCargoFlag through POST /rfqs/:id/check-request (cargo)",
  "proof": {
   "file": "packages/intake/test/reefer-fields.db.test.ts",
   "testId": "[check:reefer_fields_set]"
  }
 }
]
```

## Where each check is shown (round 3.2: the inbox's right pane, decisions 60 to 63)

The review screens `/rfqs/<id>/check` and `/rfqs/<id>/price` are gone: every check is now SHOWN in the RFQ's step pane in the inbox (`/inbox?rfq=<id>&step=<step>`, the same mail screen), on the step below, by the same components and the same server routes; each still BLOCKS at the route (the `[check:id]` tests above, unchanged). The browser proof is `e2e/specs/review-screens.spec.ts`, one test per check named `[screen:<id>]` (unchanged names), walking the pane.

| Check | Where shown (pane step) | What the person sees |
|---|---|---|
| customer_address_confirmed | Check the request; Compare prices / Set the price; Send the quotation | "Address not confirmed" with its tick (Check the request); the "not confirmed yet" notice on Compare prices and Set the price; Send refused in words on the draft (Send the quotation) |
| customer_name_confirmed | Check the request; Compare prices / Set the price | "Customer name not confirmed" with its answer (Check the request); the notice, and the draft refused with the reason, on Set the price |
| lane_places_equipment | Check the request | what is missing, listed; "Looks right" refused beside the button |
| duplicate_hold | Check the request | the duplicate note; "Looks right" refused until a release note is written |
| image_read_confirmed | Check the request | the fields marked "Read from an image"; "Looks right" refused until ticked as checked |
| partner_image_figures_confirmed | Compare prices | the price labelled "Read from an image", its option "Not confirmed", the one button held until the figures are ticked |
| coverage_confirmed | Compare prices / Set the price | the coverage question beside the chosen option; the one button held until answered |
| incomplete_acknowledged | Compare prices / Set the price | "This option does not price everything" with a tick per component; the one button held until ticked |
| sanctions_match_blocks | Ask the partners (the refusal on the draft's Send); the sanctions review on Check the request, Set the price and Send the quotation | the plain refusal on the draft; the possible match read and cleared with a note |
| approval_before_send | Send the quotation | "Waiting for approval by <manager>", no Send button, the approval card (the manager decides on the read-only RFQ page, `/rfqs/<id>`) |
| no_customer_in_partner_text | Ask the partners | a draft that names the customer refused on Save, with the reason, and not kept |
| quotation_current_and_valid | Send the quotation | the validity date on the draft; Send refused in words for a replaced or withdrawn draft |
| content_hash | Send the quotation | "The message changed after you opened it. Read it again below, then press Send." and the new text |
| send_limits_and_mailbox | Send the quotation | Send refused in words when the mailbox may not send |
| reefer_fields_set | Check the request | "The container type says it is a reefer": the set temperature is asked in the temperature question; the readiness list names the missing temperature and commodity; "Looks right" refused until both are filled |
| cargo_flag_answered | Check the request | "Answer these before the partners are asked": dangerous goods yes / no, a reefer with its temperature / not a reefer, with which reading found it; the readiness list names it; "Looks right" refused until answered |
| no_send_without_person | Check the request, then Ask the partners | "Looks right" makes drafts only ("one goes only when you press Send on it"); one mail per press |

The four After Won checks (`protection_document_current`, `protection_resolved_before_booking`, `booking_reply_read`, `booking_parties_complete`) are shown on the pane's won steps (Protection document, Booking confirmation, Hand-over) by the Booking card, unchanged (`e2e/specs/after-won.spec.ts`).

## Not a check (no block, on purpose)

Warnings that never block: the partner's rate was valid until a date that has passed when the booking is made (a plain line on the Booking card, round 2.3; never advice, never a block), stale exchange rates, the credit-limit warning (decision 20; `packages/quoting/test/payment-terms.db.test.ts`), a markup below the company's minimum ("you can still go on"), the unsent-footer notice. Each shows; none refuses.

**Round 2.1 (7 Dec 2026, decisions 55 and 56): two inputs the server now REQUIRES of the person before a quotation draft is made** (no new check id: both are refusals of the draft route, enforced in `packages/quoting/src/quotation/service.ts` and `terms.ts`, with the screen mirroring them). (1) `validUntil`, with `marginPct`, must be in the draft body, be a real date and not be in the past (400 in plain words); a date later than the partner's earliest validity is only a notice. Tests: `apps/api/test/pricing-round-api.db.test.ts`, `packages/quoting/test/quotation.db.test.ts`. (2) While the company's payment-terms switch is on, the `terms` key must be present (`null` is "No payment terms"); nothing is pre-selected. Tests: `packages/quoting/test/payment-terms.db.test.ts`, `apps/api/test/payment-terms-api.db.test.ts`. The credit-limit warning (decision 20) is unchanged.

## The ways a review is answered without a new click (decisions 43, 44, 45; round 1.2)

The fifteen checks above are unchanged: each still blocks when nothing is known (their `[check:id]` tests are untouched and pass). A review may be answered WITHOUT a new click only by the paths below, each with its own `[answered:id]` test (strict, like the checks: `apps/api/test/checks-inventory.unit.test.ts` reads this second block, finds the exact id in the title of exactly one test, and requires an assertion). Every path is **server** work (`packages/kernel/src/confirmations.ts` decides what is carried), writes a row marked with its `basis` in the review log (`carried`, `matched`, `customer_answer`, `copied`; never counted as an agreement, see `docs/records/REVIEW-LOG.md`), points at its source, and shows on the page tagged with an Undo that asks again.

**Never carried, matched, copied or answered by someone else, whatever the path:** Send itself, a sanctions decision, a manager's approval, anything about price (the option chosen, what is not priced, the markup), a number read from an image (the customer's request or a partner's quote). The code refuses them (`NEVER_CARRIED`, test `[answered:never_carried]`).

```json
[
 { "id": "coverage_carried", "basis": "carried", "check": "coverage_confirmed", "what": "The same coverage question on the same RFQ (same destination, same partner words) is answered by the person's earlier answer", "where": "packages/quoting/src/compare/choose-coverage.ts (coverageQuestion, settleCoverage)", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:coverage_carried]" } },
 { "id": "carry_stops_on_other_words", "basis": "carried", "check": "coverage_confirmed", "what": "Different words, a partner that says nothing, another partner, another RFQ: asked as before", "where": "same", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:carry_stops_on_other_words]" } },
 { "id": "undo_and_edit_ask_again", "basis": "carried", "check": "coverage_confirmed", "what": "An Undo, or an edit of the destination, asks again; the same words never carry to an undone target", "where": "packages/kernel/src/confirmations.ts (undoConfirmation, invalidateFor)", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:undo_and_edit_ask_again]" } },
 { "id": "coverage_matched", "basis": "matched", "check": "coverage_confirmed", "what": "The partner's mail names the very place the customer's mail asked for, in words with no limit, and the two are different mails from different parties", "where": "choose-coverage.ts (independentSources), kernel independent()", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:coverage_matched]" } },
 { "id": "matched_needs_independent_sources", "basis": "matched", "check": "coverage_confirmed", "what": "Two readings of one mail, one party, or a typed request match nothing", "where": "same", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:matched_needs_independent_sources]" } },
 { "id": "second_lane_carried", "basis": "carried", "check": null, "what": "A second-lane review with the same words as one a person answered on this RFQ is answered the same way", "where": "packages/kernel/src/confirmations.ts (carryLaneReview)", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:second_lane_carried]" } },
 { "id": "never_carried", "basis": "carried", "check": null, "what": "Send, sanctions, approval, price and image numbers are refused for every basis but a person's own act", "where": "packages/kernel/src/confirmations.ts (NEVER_CARRIED, rememberConfirmation)", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:never_carried]" } },
 { "id": "place_customer_answer", "basis": "customer_answer", "check": "lane_places_equipment", "what": "The customer's own clear answer to the place question MARSA drafted, with the answering sentence in their mail, confirms that place", "where": "packages/answers/src/service/question-answers.ts", "proof": { "file": "packages/answers/test/confirmed-once.db.test.ts", "testId": "[answered:place_customer_answer]" } },
 { "id": "unclear_answer_goes_to_person", "basis": "customer_answer", "check": "lane_places_equipment", "what": "An unclear answer changes nothing and waits for the person", "where": "same", "proof": { "file": "packages/answers/test/confirmed-once.db.test.ts", "testId": "[answered:unclear_answer_goes_to_person]" } },
 { "id": "revision_asks_dependents", "basis": "carried", "check": "coverage_confirmed", "what": "After a customer's revision only what depends on the changed fact is asked again (the dependency map)", "where": "packages/answers/src/service/amend.ts, packages/kernel/src/confirmations.ts (DEPENDENCY_MAP, closureOf)", "proof": { "file": "packages/answers/test/confirmed-once.db.test.ts", "testId": "[answered:revision_asks_dependents]" } },
 { "id": "same_as_copies_own_only", "basis": "copied", "check": "lane_places_equipment", "what": "Same as RFQ-n copies places, cargo, equipment and Incoterm from the caller's own earlier RFQ of the same customer, as one confirmation; never a price, partner, quote, name or address", "where": "packages/intake/src/service/repeat-order.ts, POST /rfqs/:id/copy-from", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:same_as_copies_own_only]" } },
 { "id": "claim_on_action", "basis": "person", "check": null, "what": "Acting on an unassigned RFQ by a review action claims it, once, by the claim service; a lost race gets the existing 409", "where": "apps/api/src/modules/quotation/rfq-access.ts (claimIfUnassigned)", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:claim_on_action]" } },
 { "id": "undo_asks_again", "basis": "carried", "check": null, "what": "POST /rfqs/:id/confirmations/undo reopens the question, logs a person's correction, and blocks the same words for that target", "where": "apps/api/src/modules/rfqs/undo-auto.ts", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:undo_asks_again]" } },
 { "id": "send_all_each_checked", "basis": "person", "check": "no_send_without_person", "what": "Send all is each partner request through the ONE Send route, separately, with the hash fetched at the press (it must equal the text on screen) and every check; a blocked mail stays behind", "where": "apps/web/lib/send-all.ts (the button), apps/api/src/modules/send/send.controller.ts (the one route)", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:send_all_each_checked]" } },
 { "id": "question_must_have_been_sent", "basis": "customer_answer", "check": "lane_places_equipment", "what": "The customer's answer counts only when the question was SENT (status sent, sent_at before the mail), is in the sent text, and the mail replies to that message when it says what it replies to; a draft, an older mail or another thread goes to the person", "where": "packages/answers/src/service/question-answers.ts", "proof": { "file": "packages/answers/test/confirmed-once.db.test.ts", "testId": "[answered:question_must_have_been_sent]" } },
 { "id": "carry_stops_after_edit", "basis": "carried", "check": "coverage_confirmed", "what": "Every path that edits a fact of the map (a second lane added or removed, a customer picked, the RFQ edited, an amendment, a copy, an image correction) ends what rested on it; the second-lane key includes the lanes", "where": "packages/intake/src/service/lanes.ts, customer-name.ts, repeat-order.ts, packages/kernel/src/confirmations.ts", "proof": { "file": "packages/quoting/test/confirmed-once.db.test.ts", "testId": "[answered:carry_stops_after_edit]" } },
 { "id": "image_confirm_ends_carry", "basis": "carried", "check": "image_read_confirmed", "what": "Correcting a field read from an image ends the answers that rested on it", "where": "apps/api/src/modules/rfqs/rfqs.controller.ts (imageStep)", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:image_confirm_ends_carry]" } },
 { "id": "same_as_fills_only_empty", "basis": "copied", "check": "lane_places_equipment", "what": "Same as fills only what is still empty, reports what it skipped, is refused once the partners were asked or a quotation was sent, and its Undo empties exactly what it filled", "where": "packages/intake/src/service/repeat-order.ts, undo-auto.ts", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:same_as_fills_only_empty]" } },
 { "id": "customer_answer_undo", "basis": "customer_answer", "check": "lane_places_equipment", "what": "Undo of the customer's answer empties the place and opens the question again", "where": "apps/api/src/modules/rfqs/undo-auto.ts", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:customer_answer_undo]" } },
 { "id": "undo_withdraws_the_draft", "basis": "carried", "check": "coverage_confirmed", "what": "After an Undo of a coverage answer a quotation draft that rested on it is withdrawn and cannot be sent", "where": "apps/api/src/modules/rfqs/undo-auto.ts, send route (quotation_not_current)", "proof": { "file": "apps/api/test/confirmed-once.db.test.ts", "testId": "[answered:undo_withdraws_the_draft]" } },
 { "id": "send_hash_covers_all", "basis": "person", "check": "content_hash", "what": "What Send checks covers every recipient, the subject, the text and the file, so Send all holds each draft to all four", "where": "packages/quoting/src/send/hash.ts", "proof": { "file": "packages/quoting/test/send-hash.unit.test.ts", "testId": "[answered:send_hash_covers_all]" } },
 { "id": "coverage_carried_into_revision", "basis": "carried", "check": "coverage_confirmed", "what": "On a revised quotation the coverage answer a person gave on the same RFQ still stands when the changed fact is not one it rests on (the dependency map: closureOf): version 2 is made without asking it again, shown with its tag and Undo", "where": "packages/answers/src/service/amend.ts (invalidateFor), packages/quoting/src/compare/choose-coverage.ts", "proof": { "file": "apps/api/test/revised-quotation.db.test.ts", "testId": "[answered:coverage_carried_into_revision]" } },
 { "id": "sent_quotation_locks_until_change", "basis": "person", "check": "no_send_without_person", "what": "While a quotation that went out stands and no customer change was applied, comparing, choosing, the lanes and a new version are refused; only an applied change opens a revision (rfq.revision_opened_at)", "where": "packages/kernel/src/revision.ts (quotationStands, openRevision), compare.ts, lanes.ts, rates quotes.ts, quotation service.ts", "proof": { "file": "apps/api/test/revised-quotation.db.test.ts", "testId": "[answered:sent_quotation_locks_until_change]" } },
 { "id": "revised_version_standing_until_sent", "basis": "person", "check": "no_send_without_person", "what": "A new version is made beside the sent one, which stays untouched (the one the customer holds); a withdrawn new draft leaves it valid and standing; a version number is never reused", "where": "packages/quoting/src/quotation/service.ts (makeQuotation)", "proof": { "file": "packages/quoting/test/quotation.db.test.ts", "testId": "[answered:revised_version_standing_until_sent]" } },
 { "id": "revised_version_replaces_on_send", "basis": "person", "check": "no_send_without_person", "what": "The earlier sent version is marked replaced (status superseded, replaced_by_version, replaced_at) only when the new version is SENT through the one Send route, in the same step; it stays on record and can be opened read-only", "where": "packages/quoting/src/send/prepare.ts (markQuotationSent), apps/api/src/modules/quotation/quotation.controller.ts (GET version)", "proof": { "file": "apps/api/test/revised-quotation.db.test.ts", "testId": "[answered:revised_version_replaces_on_send]" } },
 { "id": "revised_version_send_checks_again", "basis": "person", "check": "quotation_current_and_valid", "what": "The new version is checked again at Send like any quotation: its own validity (the person enters it), the content hash, the manager's approval asked again (never carried), the sanctions check, and its option must still be current", "where": "packages/quoting/src/send/prepare.ts, packages/quoting/src/approval/", "proof": { "file": "apps/api/test/revised-quotation.db.test.ts", "testId": "[answered:revised_version_send_checks_again]" } },
 { "id": "withdrawn_revision_leaves_earlier_standing", "basis": "person", "check": "quotation_current_and_valid", "what": "A withdrawn new draft, or a draft that rests on options set aside by a later change, leaves the earlier sent version standing; a stale draft is refused at Send (quotation_not_current)", "where": "packages/quoting/src/send/prepare.ts (stale option), quotation service (withdrawQuotation)", "proof": { "file": "apps/api/test/revised-quotation.db.test.ts", "testId": "[answered:withdrawn_revision_leaves_earlier_standing]" } },
 { "id": "revised_version_says_it_replaces", "basis": "person", "check": null, "what": "The mail and the PDF of a new version say that it replaces the earlier quotation (its date and version), in English and Arabic; the company's wording keeps {{replaces}} or gets the line after its first paragraph", "where": "packages/quoting/src/quotation/templates.ts (replacesLine), pdf/html.ts, quotation service", "proof": { "file": "packages/quoting/test/quotation.db.test.ts", "testId": "[answered:revised_version_says_it_replaces]" } },
 { "id": "revised_version_validity_again", "basis": "person", "check": null, "what": "The new version's validity is the person's own date (decision 56), worked out from the NEW chosen option, past and far dates refused", "where": "packages/quoting/src/quotation/service.ts", "proof": { "file": "packages/quoting/test/quotation.db.test.ts", "testId": "[answered:revised_version_validity_again]" } },
 { "id": "answer_to_replaced_version_goes_to_person", "basis": "customer_answer", "check": null, "what": "The customer's answer to an OLD (replaced) version is attached to the latest version, flagged (this answers version n-1; version n was sent after) and never accepted by itself; an answer to the latest, or to no named thread, is read as before", "where": "packages/answers/src/service/record.ts (versionAnswered)", "proof": { "file": "packages/answers/test/answers.db.test.ts", "testId": "[answered:answer_to_replaced_version_goes_to_person]" } },
 { "id": "outcome_on_latest_version", "basis": "person", "check": null, "what": "Won, lost and expired are recorded against the LATEST sent version; the replaced one keeps its mark and is never brought back by the undo of an outcome", "where": "packages/outcome/src/service/outcome.ts", "proof": { "file": "packages/outcome/test/outcome.db.test.ts", "testId": "[answered:outcome_on_latest_version]" } }
]
```

**Round 2.2 (7 Dec 2026, decision 53, the revised quotation): no check changed.** The fifteen `[check:id]` tests are untouched and green. After a customer's change is applied to an RFQ with a SENT quotation, the new version goes through every check at Send again (name and address confirmed, sanctions, a manager's approval, validity, the content hash, limits and mailbox); the paths are listed in the second block with `[answered:...]` ids (`coverage_carried_into_revision`, `sent_quotation_locks_until_change`, `revised_version_standing_until_sent`, `revised_version_replaces_on_send`, `revised_version_send_checks_again`, `withdrawn_revision_leaves_earlier_standing`, `revised_version_says_it_replaces`, `revised_version_validity_again`, `answer_to_replaced_version_goes_to_person`, `outcome_on_latest_version`). One server refusal is new and narrow: a draft that revises a sent quotation is refused at Send (409 `quotation_not_current`) when its option was set aside by a later change.

**Round 2.3 (7 Dec 2026, After Won): four checks added** (`protection_document_current`, `protection_resolved_before_booking`, `booking_reply_read`, `booking_parties_complete`), each enforced by the Send route (`prepare.ts`) and by the draft route, each with its own `[check:id]` test in `apps/api/test/booking-api.db.test.ts`. The fifteen earlier checks are unchanged and green; `no_customer_in_partner_text` now covers the two new partner kinds (the booking confirmation through `assertNoCustomerBooking`, which takes out only the party lines Spot itself rendered from person-checked parties), `sanctions_match_blocks` applies to them unchanged (the party is screened with the RFQ), and `no_send_without_person` holds: Won, an answer and a draft send nothing.

**Round 5.0 (9 Dec 2026, batch 5, the cargo part): one check added, `cargo_flag_answered`** (the owner's order: "When the model and the rules disagree on dangerous goods or temperature, the person must answer on 'Check the request' before partners are asked"). The read's `check_dangerous_goods` / `check_reefer` flag (round 4.0, `mergeCargoFlags`: only one of the two readings found it) now blocks partner requests at the same gate as the other Check-the-request checks (`rfqReadiness`, 409 `not_ready`, fields `cargo_dangerous_goods` and `cargo_reefer`); the quotation gate is unchanged. The person answers it once on Check the request (`POST /rfqs/:id/check-request`, `cargo`; `answerCargoFlag`): the answer sets `rfq.dangerous_goods` / `rfq.reefer` (a reefer "yes" needs the temperature, written as the RFQ's temperature fact), the check flag leaves `rfq.flags`, and it is recorded like the other check answers (timeline `cargo.flag_answered`, audit `rfq.cargo_flag_answered`, one review row kind `cargo_fact`, no customer sentence). Tests: `[check:cargo_flag_answered]` in `apps/api/test/cargo-flag-check-api.db.test.ts`, the service in `packages/intake/test/cargo-flag-check.db.test.ts`, the screen `[screen:cargo_flag_answered]` in `e2e/specs/review-screens.spec.ts`. The nineteen earlier checks are unchanged.

**Round 6.4 (9 Dec 2026, batch 6, reefers): one check added, `reefer_fields_set`** (decision 72, the owner's order: "When the equipment is a reefer, the set temperature and the commodity must be filled before partners are asked"). A reefer container with no set temperature (a number) or no commodity is held at the partner-request gate; the temperature question is derived from the lanes each time (nothing stored), so it cannot go stale. The quotation gate holds the same two (a reefer cannot be quoted without them). Ventilation, humidity and "power needed on the road leg" are optional and block nothing.
