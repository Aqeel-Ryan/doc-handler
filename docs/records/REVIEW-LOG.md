# The review log (learning, round L1), 6 Dec 2026

Table `review_log` (migration 0049, append-only, RLS), `recordReview` in `@spot/kernel` (`packages/kernel/src/review-log.ts`), accuracy report `GET /reports/accuracy` and the Owner's "How right Spot's own answers were" table on the Reports page. **Round L1 changed nothing a person sees; round L2 (below) adds the entries and the suggested stage.** Reconciliation with DECISIONS.md: `docs/records/LEARNING-RECONCILE.md`.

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
| R22 protection document: send or skip (round 2.3) | `answerProtection` (`outcome/service/booking.ts`) | `protection_choice` / `send_document`, `skip` (system answer: the cases that applied; person answer: yes, or no with the reason code). Log only, never learned or pre-filled (`KIND_RULES`: the protection policy is never a choice) |
| R22b after the partner replied (round 2.3) | `markReplyRead`, `recordProtectionDeclined`, `recordBookingDeclined`, `markBookingSentByHand` (`outcome/service/booking.ts`) | `booking` / `reply_read`, `document_declined`, `booking_declined`, `sent_by_hand` (codes only, never text) |
| R30b parties checked on the Booking card (round 2.3) | `confirmParties` | `parties` / `confirm` |
| R36 Undo of a carried answer (a person's correction) | `undoAutoAnswer` (`apps/api/src/modules/rfqs/undo-auto.ts`) | `coverage`, `second_lane` / `carried_undo` |

## Review points of LEARNING.md section 2 with no hook, and why

- **R12a, R12b** (sheet layout, row): `packages/rates` has no person-confirmed step; upload and activate only list problems. Nothing to compare with a system answer.
- **R21** (a repeat sanctions match): "stays as it is, not a learning entry".
- **R22** (protection document) is built in round 2.3 (hooks above). **R23** (the manager's approval of a skip) is NOT a review row (the approval table holds it; decision 15: approvals are always a person; owner question Q16, default taken). The 'passed on' move (decision 38) is a system event, not a review, and an ask-once answer is never logged (decision 18).
- **R11** (dotted figure): no step of its own; it is settled through R10 or R29, which log it.
- **Ask-once choices** (decision 18) and **mail the user writes himself** (decision 42): not review points.
- **"Not for us" on a Possible RFQ that has no stored mark** (live signs only) writes no row: the service cannot tell a plain mail from a Possible RFQ without fetching the mail, and a plain mail must write nothing (decision 13). Logging live signs would need the controller to fetch headers and run the sorter. Not done.

## Limits, said plainly

- `via` is always `web`. A click on an Aqeel card reaches the service with no request context; recording `via = aqeel` needs a marker set by the card interceptor. Not built (the plan's default is that Aqeel clicks are not counted toward graduation, so this must be built in L2 before graduation exists).
- `place` rows carry no context (partner or customer): the place confirm route takes none today (adding ids to the body tripped the access walk).
- `setRfqParties` also logs parties typed when an RFQ is made (system answer none); a party name a person typed is the one place text a person typed goes into a row (cut to 300).
- Confirming a cancellation writes two rows (`customer_answer` and `outcome`): two review kinds.


## Learned entries and the suggested stage (round 1.3: learning L2 with decision 46; migration 0052)

**What was built.** Tables `learned_entry`, `entry_review`, `entry_use` (tenant RLS) and `learning_secret`; `company_setting.learning_paused` and `learning_trusted_kinds`; `review_log.basis` gains `accepted_as_shown`. Code: `packages/kernel/src/learning/` (`kinds.ts` the table of what may be learned, `key.ts` the HMAC key, `apply.ts` the ONE guard function and the suggestion builder, `entries.ts` the ONLY writer, `graduation.ts`, `admin.ts` the Settings list, Revoke, Pause, the per-kind switch and the 180-day job, `corrections.ts`). API: `apps/api/src/modules/learning/` (`GET /learning/entries`, `GET /learning/settings`, `POST /learning/entries/:id/revoke`, `PUT /learning/pause`, `PUT /learning/kinds`, `GET /rfqs/:id/suggestions?screen=check|price`), and `accept` / `edited` on `POST /rfqs/:id/check-request` and `POST /rfqs/:id/review-price`. Web: the box "Recommended from earlier reviews" on both screens, `/settings/learning`, and the column "Accepted as recommended" in the Owner's accuracy table.

**How an entry is made.** Only `recordReview` (the log's one writer) takes a `learn` option (the words as written, the value the person settled on, where the words came from, where on the RFQ the value goes); `entries.ts` is imported by nothing else (a scan test), and the database refuses an entry with no real `created_by`. A system actor, a review with no RFQ, a click on an Aqeel card, and a paused company make no entry and change none. The key is HMAC-SHA256 of the normalised phrase under a per-company secret (random, sealed with the kernel keyring, bound to its row); the Settings list shows partner text and short names or places only; anything else shows "a sentence, hash a1b2".

**The suggested stage.** After 3 agreeing reviews from 2 different RFQs with no correction (the first review makes the entry and counts as the first), the SERVER shows the value already filled in, marked with a text mark ("Recommended, from N earlier reviews"), an icon and a dashed outline, with an Edit button and a count ("N fields are recommended from earlier reviews"). What the server showed is recorded (`entry_use`, status `shown`): that record is what makes a later review "of a value the person saw". The screen's own button accepts only what was shown (a request that names something never shown changes nothing, and `edited` hands a field to the person). Accepting writes the review row with basis `accepted_as_shown`: `agreed` is NULL, `seen` is true, it never counts toward the accuracy bound and has its own column (`acceptedAsShown` in `reviewAccuracy`, "Accepted as recommended" in the Owner's table). Editing a shown value, or editing the applied value later on the RFQ (`noteAppliedEdit`, called by `updateLane`), is a correction: streak 0, state back to `learning`, the new value is the candidate. One use in ten (`isBlank`: a hash of the entry id and the RFQ id) nothing is shown and the person answers: that answer, and every agreement given before the stage without seeing the value, is an unseen agreement and the only thing that moves `measured_streak`. The strict thresholds (place 20, customer name and pick 30, quote and image words 50) apply to `measured_streak` from at least 2 RFQs and only when the Owner has switched the kind on (default OFF for every kind): they decide ONLY when the mark is dropped (state `trusted`); a correction or a blind-check miss demotes at once; 180 days without use demote (worker job `learning-idle`).

**Kinds wired (suggestions appear end to end and are tested):**

| Kind | What is suggested | Key (company + ...) | Where it shows and how it is accepted |
|---|---|---|---|
| `place` | a lane's written place -> LOCODE | mode + normalised phrase, COMPANY-WIDE (any person's confirmation counts) | Check the request; Looks right sets the lane (through `updateLane`) |
| `customer_name` | the confirmed name for the name as read | the sender (domain, or the whole address for webmail), hashed; two people when the company has more than one coordinator | Check the request; Looks right confirms the name |
| `customer_pick` | the customer (and contact) of a held RFQ | the requester, hashed, and the customer words as written; two people as above | Check the request; Looks right picks it |
| `image_words` | goods and container type read from the customer's request image | the customer (or the sender) and the transcribed value | Check the request; applied with the tick that the fields were checked |

**Kinds NOT wired, and why** (each stays log-only; none can ever be suggested: `KIND_RULES` and a table-driven test):

- `quote_words` (the currency and unit of a partner's quote): NOT wired because it is price-bearing: a different unit or currency changes the total the person is pricing from (decision 19). It was built and then removed in round 1.3 (review B2); the kind stays log-only and `KIND_RULES` says `learnable: false`.
- `coverage`, `markup`, `option_choice`, `incomplete_ack`, `reply_option` (R10, R11, R12b), `quote_figures`, `quote_by_hand`, `image_figures`: price or a number read from a text or an image, or a coverage answer (decision 19; plan 1; this round's order). Always an explicit answer.
- `sanctions_decision`, `send`, approvals (R23 not built): always a person.
- `customer_address`: only the verified sender confirms it (plan question 2).
- `second_lane` (R14) and `quote_lanes` (R25): they would pre-fill an answer that builds a lane or says which lane a price covers; the screens that ask them take no suggestion yet. Left for the next learning round (the threshold, 30, is already in the table).
- `parties` (R30), `duplicate_hold` (R17), `assignment` (R7, an Owner-accepted proposal only), `possible_make_rfq`, `possible_not_for_us`, `partner_reply_link`, `customer_answer`, `outcome`, `repeat_order`: log only (plan section 2 and question 12; decision 13 for the non-RFQ ones).
- R12a (a partner's sheet layout) and the Incoterm of an image: no person-confirmed step / price-adjacent.

**What changed for the person (and is easy to miss).** A place confirmed on an RFQ (the lane's places, the hub, where a quote stops short) no longer writes a company-wide alias at once; it is one more review of the entry and is suggested company-wide after 3 agreeing reviews from 2 RFQs. A company-level confirmation with no RFQ, the Settings list, the starter names and aliases confirmed before this round behave as they did. The sentence in `PlaceField` ("Saved: next time ... means ...") still reads as before; its wording is a text change for the owner.

**Limits, said plainly.** Aqeel card clicks are logged with `via = aqeel` and never feed an entry. Customer names are unique per company and a known sender is matched to its existing customer, so a `customer_name` suggestion can only appear for a sender whose customer row is made again; it is wired as ordered and will fire rarely. A revoked entry stays revoked (a later review does not bring it back). "Undo and stop doing this" on the RFQ itself (plan 3.9) is not built: Revoke is in Settings and Edit is on the screen. Learned entries are never in a prompt: nothing under `packages/kernel/src/learning/` imports a model client and no file that calls a model mentions learning (scan test).


### Changes after review (round 1.3, W3 review: B1 to B4 and the non-blocking items)

- **B1 reading writes nothing.** `GET /rfqs/:id/suggestions` is read-only (no shown record, no `unresolved` counter, and no `learning_secret` is made: with no secret or no key there are simply no suggestions). The screen reports what it drew with `POST /rfqs/:id/suggestions/shown` (the targets only; the server rebuilds the values itself and records only what it would have shown). `entry_use.shown_to` binds a shown record to the person: only that person's button accepts it, and only that person's review is of a value they saw. `accepted_as_shown` compares the answer with the value that was SHOWN (`entry_use.value`), and the button applies a value only when the shown value is still the entry's; what was shown and could not be applied is counted and said ("n recommended values were not applied", `notApplied` in the response).
- **B2 `quote_words` removed.** The apply path from the price button, the suggestions on the price screen, the learn hook in `correctQuote` and the web list there are deleted. The currency and unit of a quote are in the never-suggested table (`KIND_RULES.quote_words`: `learnable: false`).
- **B3 a later edit is a correction for every wired kind.** `noteAppliedEdit` now finds the entry the server applied on that RFQ (accepted `entry_use`) by its id, for any kind: place (`updateLane`), container type (`updateLane`), customer name (`noteCustomerNameEdit`, from the customer edit), customer pick (`pickCustomer`), goods (`noteGoodsEdit`, from the RFQ edit). A test per kind.
- **B4 asked once per RFQ for places.** Decision 43: a place confirmed on an RFQ no longer writes a company-wide alias, so without more the same written words on the same RFQ (a second lane, where a quote stops short, a re-read) would have been asked again. Found and fixed: `rfq_confirmation` rows of the field `place_text` (not a field of the dependency map, because what words mean does not change when the lane's facts do) are read by `loadPortResolver(tx, { rfqId })`; the lane service and the coverage answer use it, and `POST /rfqs/:id/places/resolve` (used by the place field on every RFQ screen) answers `known` for words already confirmed on that RFQ. Tests: `apps/api/test/learning-api.db.test.ts` ("asked once per RFQ"). The place note and the Settings lead text were reworded (English and Arabic).
- **Non-blocking.** Learning fails soft (a savepoint around its step in `recordReview`; no learning key means nothing is learned or suggested and nothing fails) and has its own key purpose `LEARNING_KEY` in the keyring. `setKindTrusted` is refused while paused. One RFQ counts once toward agreeing reviews. The customer pick shows the customer's name in Settings. For every kind but place the Settings list shows a value label and the hash and no longer stores the words that were read (`display: none`).

## Round 2.2 (revised quotation, decision 53)

No new kind. The new version writes the rows of R13, R15, R16 and R26 through the same functions (`markup` with field `revise` for every new version over a sent one, also through Review the price; `option_choice`; `coverage` and `incomplete_ack` when asked; carried coverage answers as `carried` rows), and `send` at its Send. The decision to apply the customer's change is the existing `customer_answer` row (`amend_apply`). The accuracy report counts as before.
