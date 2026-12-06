# The review log (learning, round L1), 6 Dec 2026

Table `review_log` (migration 0049, append-only, RLS), `recordReview` in `@spot/kernel` (`packages/kernel/src/review-log.ts`), accuracy report `GET /reports/accuracy` and the Owner's "How right Spot's own answers were" table on the Reports page. **Nothing a person sees changes; no entry is made, nothing is applied.** Reconciliation with DECISIONS.md: `docs/records/LEARNING-RECONCILE.md`.

Rules kept: one row per review, written inside the service function that does the person's action, in the same transaction (a refused or rolled-back action leaves no row); `seen` is decided by the server (true only when the system's answer was shown; a caller cannot pass it); only a person (`user:<uuid>`) is logged; every string cut to 300 characters and the table refuses a bigger row; never mail that is not an RFQ (decision 13), mail the user wrote himself (decision 42), an ask-once choice (decision 18); price-bearing points are logged only (decision 19). The report: the Owner reads the company; a coordinator reads only their own counts (no bound); the Admin and the Manager are refused.

## Basis of a row (round 1.2, decisions 43 to 45; migration 0051)

`review_log.basis` says HOW a review was answered: `person` (a person's own click, the default and the ONLY basis the accuracy report counts as a review), `carried` (an earlier answer of the same RFQ with the same field and the same words), `matched` (two independent mails agree: different mails from different parties), `customer_answer` (the customer's own answer to a question MARSA drafted; the answering sentence, 300 characters at most, is the row's `evidence`), `copied` ("Same as RFQ-n", kind `repeat_order`, field `same_as`). Every row that is not `person` points at its source (`source_review_id` when the source was a logged review, and `source_ref`: `confirmation:<id>`, `quote:<id>`, `question:<field>`, `rfq:<id>`), has `agreed = NULL` (so it is never an agreement and never a correction), and is counted in its own columns of `GET /reports/accuracy` (`carried`, `matched`, `customerAnswered`, `copied`; shown as "Answered without a click" on the Owner's table). `basis` also has the value `carried_undo` (see below). The error bound uses only `person` rows. An Undo of a carried, matched, copied or customer-answered result is a person's act but NOT a review, an agreement or a correction: basis `carried_undo`, field `carried_undo`, `agreed = NULL`, counted in its own column (`undone`) of the accuracy report. The rows are written by the service that carried the answer, in the same transaction, with the acting person's id (for a carried second-lane review the person who gave the earlier answer; for a customer's answer the RFQ's assignee, or no row when it is unassigned).

What is remembered is in `rfq_confirmation` (same migration): a row per confirmation, with the hash of the words, its basis, its state (`live`, `undone` by Undo, `invalidated` when the words or a fact it rests on changed) and the pointer to its source. Only a `person` row is ever a source. The dependency map that decides what a changed fact invalidates is ONE typed table, `DEPENDENCY_MAP` in `packages/kernel/src/confirmations.ts` (`closureOf(changed)` computes it; `packages/kernel/test/confirmations.unit.test.ts` fails when a confirmable field is missing from it). Never carried, matched, copied or answered by someone else: Send, a sanctions decision, an approval, anything about price (the option chosen, what is not priced, the markup) and a number read from an image (the customer's request or a partner's quote): `NEVER_CARRIED`, refused by `rememberConfirmation`.

## Hooks (review point, service function, kind / field)

| Review point | Service function | Kind / field |
|---|---|---|
| R1 place confirmed | `saveCompanyAlias` (`kernel/ports/port-aliases.ts`), source `confirmed` only | `place` / `locode` |
| R2 customer name | `confirmCustomerName` (`intake/service/customer-name.ts`) | `customer_name` / `name` |
| R3 customer address | `confirmCustomerAddress` (`customer-address.ts`) | `customer_address` / `address` |
| R4 customer and contact pick | new `pickCustomer` (`customer-name.ts`; the controller is a thin wrapper) | `customer_pick` / `customer`, `contact` |
| R5 Possible RFQ made into an RFQ | `rfqFromCard` (`intake/service/inbound.ts`) | `possible_make_rfq` / `make_rfq` |
| R6 Not for us and undo | `dismiss`, `dismissCommon`, `undismiss`, `undismissCommon` (`intake/inbox/marks.ts`) | `possible_not_for_us` / `not_for_us`, `undo` |
| R31 link a partner reply | `linkPartnerReply` (`inbound.ts`); the panel's not-for-us via marks.ts | `partner_reply_link` / `linked`, `not_for_us`, `undo` |
| R7 claim, pass on | `claimRfq`, `passOnRfq` (`intake/service/rfq.ts`) | `assignment` / `claim`, `pass_on` |
| R8/R9 quote correction | `correctQuote` (`sourcing/service/replies.ts`), one row per changed field | `quote_words` / `quote_figures` (lane change: `quote_lanes`) |
| R29 quote by hand | `enterQuoteByHand` | `quote_by_hand` |
| R10 option in a reply | `pickReplyOption` | `reply_option` |
| R13, R16, R26 | `chooseOption` (`quoting/service/compare.ts`) | `coverage` (one per answer), `option_choice`, `incomplete_ack` |
| R14 second lane | `answerReview` (`intake/service/lanes.ts`) | `second_lane` |
| R15 markup | `makeQuotation` (`quoting/quotation/service.ts`) | `markup` / `draft`, `revise` |
| R17 duplicate hold | `releaseHold` (`readiness.ts`) | `duplicate_hold` |
| R18/R19 image fields (customer's request) | `confirmImageRfq` (`image-rfq.ts`), one row per field | `image_words` / `image_figures` |
| R18/R19 image figures (partner quote) | `confirmImageQuote` (`replies.ts`) | `image_words` / `image_figures` |
| R20 sanctions decision | `decideHit` (`sanctions/service/decisions.ts`) | `sanctions_decision` |
| R24 send of what the product prepared | `recordSent` (`quoting/send/prepare.ts`) | `send` |
| R25 lanes a quote covers | `assignQuoteLanes` | `quote_lanes` |
| R27 customer answers | `applyAmendment`, `dismissAmendment`, `confirmCancellation`, `resumeAfterCancellation`, `markHandled` (`answers/service/amend.ts`) | `customer_answer` |
| R28 outcome | `recordOutcome`, `pauseRfq`, `resumeRfq`, `reopenRfq` (`outcome/service/outcome.ts`) | `outcome` |
| R30 consignee, shipper, notify | `setRfqParties` (`sanctions/service/parties.ts`) | `parties` |
| R32 "Same as RFQ-n" (basis `copied`) | `copyFromRfq` (`intake/service/repeat-order.ts`) | `repeat_order` / `same_as` |
| R33 coverage carried or matched (basis `carried`, `matched`) | `settleCoverage` (`quoting/compare/choose-coverage.ts`) | `coverage` / `covers_destination` |
| R34 second-lane review carried (basis `carried`) | `carryLaneReview` (`kernel/confirmations.ts`) | `second_lane` |
| R35 customer's own answer (basis `customer_answer`) | `confirmFromCustomerAnswer` (`answers/service/question-answers.ts`) | `place` / `origin`, `destination` |
| R36 Undo of a carried answer (a person's correction) | `undoAutoAnswer` (`apps/api/src/modules/rfqs/undo-auto.ts`) | `coverage`, `second_lane` / `carried_undo` |

## Review points of LEARNING.md section 2 with no hook, and why

- **R12a, R12b** (sheet layout, row): `packages/rates` has no person-confirmed step; upload and activate only list problems. Nothing to compare with a system answer.
- **R21** (a repeat sanctions match): "stays as it is, not a learning entry".
- **R22, R23** (protection document, manager approval): not built.
- **R11** (dotted figure): no step of its own; it is settled through R10 or R29, which log it.
- **Ask-once choices** (decision 18) and **mail the user writes himself** (decision 42): not review points.
- **"Not for us" on a Possible RFQ that has no stored mark** (live signs only) writes no row: the service cannot tell a plain mail from a Possible RFQ without fetching the mail, and a plain mail must write nothing (decision 13). Logging live signs would need the controller to fetch headers and run the sorter. Not done.

## Limits, said plainly

- `via` is always `web`. A click on an Aqeel card reaches the service with no request context; recording `via = aqeel` needs a marker set by the card interceptor. Not built (the plan's default is that Aqeel clicks are not counted toward graduation, so this must be built in L2 before graduation exists).
- `place` rows carry no context (partner or customer): the place confirm route takes none today (adding ids to the body tripped the access walk).
- `setRfqParties` also logs parties typed when an RFQ is made (system answer none); a party name a person typed is the one place text a person typed goes into a row (cut to 300).
- Confirming a cancellation writes two rows (`customer_answer` and `outcome`): two review kinds.
