# Review screens (decision 23): S2 to S5

Built 2026-12-06. Two screens that compose the existing components; no component logic was merged or rewritten.

- `/rfqs/<id>/check` "Check the request": customer pick, name, address, image fields, readiness (places, equipment, duplicate hold), lanes, ONE button "Looks right, ask the partners", then the partner drafts.
- `/rfqs/<id>/price` "Review the price": name and address (the quotation cannot go without them), partner replies and image figures, comparison with choose / coverage / not-priced, sanctions, markup and draft, approval.
- `apps/web/lib/review.ts` `reviewAction`: the ONE function for confirm, correct and reject. It takes field, value shown, value confirmed, where the shown value came from. It stores nothing; `onReview` is the empty hook for the review log (next round). Wired so far: customer pick, name, address, duplicate release, image fields, "Looks right". NOT yet wired: choose / coverage / not-priced in the comparison, sanctions clearing, partner image figures (they still call their own routes).
- `nextStep()` points at the screens (`/check`, `/price`). The old RFQ page stays reachable; its duplicate entry points are not yet removed.

## What the screens are now (merges 1 to 3, built 2026-12-06)

- `/rfqs/<id>/check`: customer pick, name and address (one confirmation), image-read fields, places and duplicate note, who to ask, then ONE button that posts every answer to `POST /rfqs/:id/check-request` (start included). Each answer is a tick, a radio, a typed correction or a note; nothing is answered by default. A refusal shows beside the answer it names (`error.params.answer`).
- `/rfqs/<id>/price`: the comparison opens by itself (`POST compare/open`); "Compare again" stays. One screen to pick the option, answer its coverage question(s), tick what is not priced, check image figures, see the cost and the markup (field starts with the suggested percent), terms only when the switch is on, and ONE button "Make the quotation draft at X%" (`POST /rfqs/:id/review-price`). The draft, PDF and Send follow on the same screen.
- The RFQ page is the overview; it links to both screens. `lib/review.ts` (`reviewAction`) is removed; the review log goes inside the server services later.
- Suggested markup: the field starts with `GET /rfqs/:id/margin` `suggestion.pct` (the same function as `margin.suggestedPct` in GET quotation, which is null until an option is chosen). The credit-cost points are added only when GET quotation already carries `creditCostPctPer30` (an option was chosen before).

## Click count (three cases of docs/records/DRIFT-AUDIT.md section 2)

Measured by `e2e/specs/click-count.spec.ts` (English and Arabic give the same numbers): the page itself counts every real click (button, link, tick, radio) and every change of a select, from opening the RFQ to the quotation's Send inclusive. Typing and opening a screen are not counted; the claim (1 in the old count) happens before opening, so the old figures are compared without it too.

| Case | Before (old count, claim included) | Before without the claim | After (measured) | Target |
|---|---|---|---|---|
| (a) plain FCL, known customer, text replies | 12 | 11 | 7 | 7 |
| (b) new customer (name confirmed on the screen) | 13 | 12 | 8 | 8 |
| (c) reply is a scanned image | 13 | 12 | 8 | 8 |

The acts that remain, by case:

- (a) 7: Looks right (the one button of Check the request); Send of the partner request; pick the option; coverage Yes; tick "destination charges are not priced" (FOB: the quotation will say so); Make the quotation draft; Send of the quotation.
- (b) 8: the same plus the tick/choice "This name is right".
- (c) 8: Looks right; Send of the partner request; pick the option; tick "I checked these against the attachment"; coverage Yes; tick the not-priced destination; Make the draft; Send. (The Yes-answer replaces the old pick-then-confirm-then-choose chain.)

Each stays because it is an explicit act of the person that the owner's rules keep: two Sends (decision 5), the option, the coverage answer (never pre-answered), the not-priced tick, the image tick, the name tick, and the two merged buttons. Not counted: the AskOnce question of a first quotation (answered once, ever), the quotation language (default kept) and typing.

## Click count, round 1.2 (decisions 43 to 45; W8: ONE basis, the claim counts until it is truly gone)

Basis from now on: the RFQ arrives in the common mailbox UNASSIGNED and the count starts at opening it. Where the person has to claim it first, the claim press is one click. Since 44d the claim is GONE: "Looks right, ask the partners" (and every other review action, also the name tick or a coverage answer) claims the RFQ in the same request, so the separate press no longer exists. Measured by `e2e/specs/click-count.spec.ts` (English; Arabic gives the same numbers):
`CLICK_COUNT_CLAIM_BUTTON=1` makes the spec press the Claim button first (the old way, same basis, counted); `E2E_NO_CARRY=1` (test only, e2e stack only) switches carrying and matching off to measure the old behaviour of case (d).

| Case | Before: as of commit 53a9311, claim press counted | Before without the claim press (earlier table) | After 44d: claim gone | Target |
|---|---|---|---|---|
| (a) plain FCL, known customer, text replies | 8 | 7 | **7** | lower than 8: met |
| (b) new customer (name confirmed on the screen) | 9 | 8 | **8** | lower than 9: met |
| (c) the partner's reply is a scanned image | 9 | 8 | **8** | lower than 9: met |
| (d) the customer revises after the first quotation (from the revision mail to the revised quotation's Send) | 7: every question asked again (`E2E_NO_CARRY=1`) | | **6**: only what changed is asked again | lower than 7: met |

Case (d) is measured with a TEST-ONLY set-up, because a sent quotation cannot be replaced in the product (open item for the owner, below): the first quotation is set aside by a database update before the revised flow is counted. The spec asserts the number of coverage questions asked again (carry on: 0 asked, 1 carried; `E2E_NO_CARRY=1`: 1 asked), so it fails if carrying stops.

Case (d), act by act, after: Apply the amendment; Send the new partner request; choose the option; tick the destination charges that are not priced; Make the quotation draft; Send. The coverage question is not asked again: the revision changed the container count, which the coverage answer does not rest on (dependency map), and the same partner's quote says the same (nothing stated), so the answer given before is carried and shown "Confirmed by you earlier on this RFQ" with an Undo. Before, the coverage Yes was one more press.

Measured on the numbers that stay: the two Sends (decision 5), the option, the not-priced tick, the name tick and the two merged buttons are acts the owner's rules keep; the price is never carried (the option, the tick on what is not priced and the markup are asked every time).

**Found while measuring (not changed, not covered by a decision; touches Send and price, so reported):** after a quotation was SENT, a customer's revision can be applied (the RFQ changes, new partner requests are drafted and can be sent), but the product has no step that replaces the sent quotation: `runComparison` and `chooseOption` refuse while a sent quotation stands ("Replace the quotation instead"), and "Make a revised quotation" needs a chosen option, which the revision clears. Case (d) therefore sets the first quotation aside in the test (a database update, not a click: `customer_quote.status = 'superseded'`) to count the steps a replacement would need. The owner has to decide what replacing a sent quotation after a revision is (a new decision). **Resolved in round 2.2 (decision 53): see "Click count, round 2.2" below.**

Other things the new screens show (all tagged, none a click): "Confirmed by you earlier on this RFQ" (carried), "Matches the customer's request" (two independent mails agree), "Answered by the customer" with their sentence (at most 300 characters), "Copied from RFQ-n" ("Same as an earlier RFQ of this customer": one select on Check the request, only the person's own earlier RFQs of that customer), and "Send all n requests" on the drafts (one press runs each draft's own Send, one after the other; a request that is stopped stays behind with its reason).

## Click count, round 2.2 (decision 53): case (d) measured FOR REAL

Case (d) no longer has a test-only set-up. Until now `click-count.spec.ts` set the first quotation aside with a database update, because a sent quotation could not be replaced. Now the product does it: applying the customer's change opens a revision on the RFQ (the sent quotation stays what the customer holds), the partner is asked again, and Review the price makes version 2, which is sent through the one Send; Send marks version 1 replaced. The spec touches no database table (the `pg` import is gone) and, after the second Send, checks that version 1 is shown "Replaced by version 2". Same basis as before (W8: the claim counts until it is gone; typing and opening a screen are not counted; counted from the moment the revision mail is there). English and Arabic give the same numbers.

| Case | Before | After (measured, round 2.2) |
|---|---|---|
| (a) plain FCL, known customer, text replies | 7 | **7** |
| (b) new customer | 8 | **8** |
| (c) the reply is a scanned image | 8 | **8** |
| (d) the customer revises after the first quotation | 6 (with the test-only set-up); 7 with carrying off (`E2E_NO_CARRY=1`, measured again now without the set-up) | **6** (no test-only set-up) |

Case (d), act by act, after: Apply the change; Send the new partner request; choose the option; tick the destination charges that are not priced; Make the quotation draft; Send. The coverage answer is carried ("Confirmed by you earlier on this RFQ", with Undo) because the changed fact (the container count) is not one it rests on; with `E2E_NO_CARRY=1` it is asked again (one more act: 7). The spec asserts both (carry on: 0 asked, 1 carried; carry off: 1 asked, 0 carried). The option, what is not priced, the markup, the payment terms and the validity are asked every time (price is never carried). The browser spec `e2e/specs/revised-quotation.spec.ts` (English) walks the whole story: change applied, version 2 made, sent, version 1 shown as replaced and opened, a yes to version 1 waiting for a person, a yes to version 2 recorded as won on the latest.

The open item of round 1.2 ("a sent quotation cannot be replaced after a customer revision") is closed by decision 53.
