# MARSA Spot: Learning (plan; L1 built; L2 built with the suggested stage of decision 46)

> **Reconciled with DECISIONS.md on 6 Dec 2026** (decisions 17 to 42 came after this plan was written). The conflicts found and how each was settled are in `docs/records/LEARNING-RECONCILE.md`. Where this file and DECISIONS.md differ, DECISIONS.md wins. The corrections are marked **[reconciled]** in the text below.
> **Status (6 Dec 2026, round 1.3):** L1 (the review log) and L2 (entries, the settings list with Revoke, Pause all learning, silent measurement, thresholds per kind, the 180-day job, the blind check) are BUILT, and so is the early "suggested" stage of decision 46 (after 3 agreeing reviews from 2 different RFQs a value is shown filled in, marked recommended, and accepted by the screen's own button; accepted values are logged as basis `accepted_as_shown`). The strict thresholds of 3.4 now decide ONLY when the "recommended" mark is dropped, per kind, only when the Owner switches the kind on (off by default). Wired kinds: place (company-wide), customer name, customer pick, image words, partner quote words. What is built and not built is in `docs/records/REVIEW-LOG.md` ("Learned entries and the suggested stage"). L3 (`company_port_alias` migration, second lane R14 and R25 pre-fill, the strict count for the rest) and L4 (image rule 7, the three-group panel, the assignment proposal, the rest of section 8) are NOT built. Section 10 questions: the defaults taken are listed in `docs/records/REVIEW-LATER.md`.
> **Status (8 Dec 2026, round 3.5):** see `docs/records/LEARNING-L3-L4.md`. Built: 'Stop recommending this' on the pane, image rule 7 (a) for the customer's request image and the three-group panel in the pane's Check the request step, the assignment proposal (R7, shown to the Owner), section 8 tests 7, 9, 16. NOT built (W4 items): the `company_port_alias` migration, R14 and R25 pre-fill, rule 7 (b), the second image read, the past-rates flag. **R13 (coverage) is REMOVED by the owner's order of 8 Dec 2026.**
> The plan is built in FOUR rounds (section 6): L1 review log and accuracy report; L2 entries, settings list, pause, silent measurement, thresholds; L3 applying recognition entries and judgement pre-fill; L4 image rule and three-group panel, proposed rules, the tests of section 8.
> **Learned entries never go into a model prompt.** Code applies them after the reading, so learning forces no re-recording of model recordings.

Written 5 Dec 2026. Plan against the owner's spec (kept in section 1 in short form). Built **after hardening and after the roles round, review log first**.
Tags: **[verified]** = read in the code named. **[unverified]** = inferred or not read. Line numbers are from today's tree; other agents are editing, so they will drift (route and function names are the anchor).
`docs/plans/ROLES.md` and `docs/records/DRIFT-AUDIT.md` did not exist when this was written; roles below use the four definitions (Owner = policy and reports, Admin = technical setup, Manager = approvals only, Sales coordinator = RFQ work). **[reconciled]** All four roles now exist in the code (decisions 3 and 17). The accuracy report goes to the Owner only; a coordinator sees only their own counts; the Admin and the Manager see nothing of it.

## 1. Principle (the owner's words, short)

A per-company memory of explicit, narrow entries built only from what signed-in users did. No model training, no free generalisation, nothing learned from the content of mail or files. Every entry visible, reversible, audited, tied to the context it was learned in (partner or customer, field, exact text) and never applied outside it.
Classes: **Recognition** (what did this text mean) may reach *automatic*. **Judgement** (what should we do) may reach *pre-filled, one click*. **Never learned** (always a person): send, a new sanctions match, manager approval, numbers and dates read from an image (except rule 7).
**[reconciled] Decision 19: the product does not advise on pricing, so NOTHING about price is learned, pre-filled or proposed.** The price-bearing review points (R15 markup, R16 option choice, R10 which price of several, R11 a dotted figure, R12b which row of a sheet) are **logged only**; their log rows still feed the accuracy report. R25 (which lane a price covers) and R13 (what a coverage sentence means) are not about the amount and stay as planned.
**[reconciled] Decision 13: mail that is not an RFQ is never stored.** The log holds no sender, subject or text of such mail. **Decision 42:** mail the user writes himself is not a review point and is never logged. **Decision 18:** an ask-once answer (a process choice) is not a review of a system answer and is not logged as one.

## 2. Every review point in the code (31)

Columns: where (route, function, web file) / the system's own answer at that moment / key an entry would have / class / highest level.
Key notation: `ctx` = the partner, customer, sender or mailbox the text came from. Every key also carries the company (tenant) and the field name. "Phrase" = normalised exact phrase as read (section 7 says what is stored).

| # | Review point | Where | System's own answer now | Key | Class | Ceiling |
|---|---|---|---|---|---|---|
| R1 | Place (what a written place means) | `POST /places/confirm` `apps/api/src/modules/places/places.controller.ts:39`; `saveCompanyAlias` `packages/kernel/src/ports/port-aliases.ts:32`; `PlaceField.tsx:58`; resolver `POST /places/resolve` `:28` | Resolver returns known / several / unknown with suggestions; "never picks a place when there is doubt" (`PlaceField.tsx:21`) [verified] | ctx + mode + phrase -> LOCODE | Recognition | Automatic |
| R2 | Customer name ("this name is right" or a corrected one) | `POST /rfqs/:id/customer-name` `rfqs.controller.ts:531`; `confirmCustomerName` `packages/intake/src/service/customer-name.ts:42` | The name as read; a quotation cannot be drafted until confirmed [verified] | sender (contact email or domain) + name as written -> confirmed name | Recognition | Automatic |
| R3 | Customer address ("this address is right") | `POST /rfqs/:id/customer-address/confirm` `rfqs.controller.ts:550`; `confirmCustomerAddress` `packages/intake/src/service/customer-address.ts`; `RfqActions.tsx:159` | Confirmed by itself only if it is the verified sender; otherwise "address not confirmed" and the send route refuses (409 `address_not_confirmed`) [verified, plan Owner items 2 and 6] | none | Never learned | Log only |
| R4 | Inside-request customer match (and contact) | `POST /rfqs/:id/customer` `rfqs.controller.ts:505`; `matchCustomer` `packages/intake/src/read/customer-match.ts:33` (hold reasons `no_email`, `no_name`, `several`); `sameDomainCustomers` | A clear match by normalised name or email, else held: "pick the customer" [verified] | the requesting colleague + customer phrase as written -> customer id (+ contact id) | Recognition | Automatic |
| R5 | **[reconciled: decision 40]** Possible RFQ: "Make an RFQ from it" (the "Not read as RFQs" list is gone) | `POST /triage/:id/make-rfq` `triage.controller.ts:87`, `/triage/ignored/:id/make-rfq` `:58`; `makeRfqFromCard` `packages/intake/src/service/inbound.ts:429`; `TriageList.tsx:114` | The mail was not made an RFQ by itself; the ledger holds the reason [verified] | none (no sender address: decision 13); the sign codes only | Judgement | Log only |
| R6 | **[reconciled: decision 40]** Possible RFQ: "Not for us" (in the common mailbox it removes the card for everyone; any coordinator can undo for 12 hours) | `POST /triage/:id/not-for-us` `triage.controller.ts:100`, `reopen` `:116`; `TriageList.tsx:116` | Card stays open for a person; ledger reason | none (no sender address: decision 13); the sign codes only | Judgement | Log only. **The "always not for us" proposal is removed** (it would keep a sender of mail that is not an RFQ) |
| R7 | Claim, pass on, reassign | `POST /rfqs/:id/claim` `rfqs.controller.ts:475`, `pass-on` `:484`, `reassign` `:494`; `RfqActions.tsx:36`; `decideAssignment` `packages/intake/src/service/assignment.ts:36` | Assignee by `allotted / own_mailbox / account_owner / lane_rule / manual`; unclaimed alert [verified] | mode + origin country + dest country + cargo type (+ customer) -> assignee (the fields of `AssignmentRule`, `assignment.ts:17`) | Judgement | Proposed rule only |
| R8 | Partner-reply fields, words and labels (currency, unit, basis, routing, via, coverage words) | `PATCH /rfqs/:id/sourcing/quotes/:qid` `sourcing.controller.ts:196` -> `correctQuote` `packages/sourcing/src/service/replies.ts:480`; `reread` `:135`; hand entry `:169` -> `enterQuoteByHand` `replies.ts:400`; web `Sourcing.tsx` | The reader (rules first, model next, `read_by`) with the sentence it read from (`evidence`, `packages/sourcing/src/contracts.ts:11,33`) | partner + field + phrase -> value | Recognition | Automatic |
| R9 | Partner-reply fields, numbers and dates (amount, total, validity, transit, weight, dates) | same routes as R8 | the reader's figure | none | Never learned | Log only |
| R10 | **[decision 19: log only]** Options in a reply ("the reader found several prices, pick one") | `POST .../sourcing/replies/:rid/pick` `sourcing.controller.ts:142` -> `pickReplyOption` `replies.ts:442`; `Sourcing.tsx:380` | `kind: 'options'` list, nothing taken (`contracts.ts:41`) [verified] | none (price-bearing) | Judgement | Log only |
| R11 | **[decision 19: log only]** Dotted figure ("3.700" is 3.7 or 3,700) | `ambiguousFigure` `packages/sourcing/src/quote/rules.ts:26`; `dottedToken` `quote/ground.ts:41`; picked through R10 or typed (R29) | Both readings offered, neither taken (`contracts.ts:43`) | none (price-bearing) | Judgement | Log only |
| R12a | A partner's sheet layout (column headings, where currency/unit sit) | rate-sheet preview/import `POST /rates/sheets/preview` `rates.controller.ts:49`, `/rates/sheets` `:57`; image tables `packages/vision/src/tables.ts` | Header and caption ground the cells; no currency in the header means rows offered and the person asked (plan Round 9) | partner + hash of the heading row -> column roles | Recognition | Automatic |
| R12b | **[decision 19: log only]** Table row (which row of a partner's sheet is our lane) | the row is "taken when exactly one matches", else options (R10) (plan Round 9 [verified in plan, code not read]); `Sourcing.tsx` | one row or none | none (price-bearing) | Judgement | Log only |
| R13 | Coverage ("does this rate cover delivery to X?") | `POST /rfqs/:id/compare/choose` `compare.controller.ts:63`; `packages/quoting/src/compare/choose-coverage.ts:16-20` (`CoverageAsk`, `preAnswer`, `coverage_override`); `chooseOption` `packages/quoting/src/service/compare.ts:55`; web `CoverageDialog.tsx` | Pre-answer yes / no(+place) / null; null when the sentence has limiting words or another place (plan Round 9) [verified] | partner + the coverage sentence exactly as read + the destination asked -> yes, or no+place | Recognition | Automatic |
| R14 | Second-lane review (one lane enough? which lane to add) | `POST /rfqs/:id/reviews/:rid/answer` `rfqs.controller.ts:662`, `reopen` `:677`; `answerReview` `packages/intake/src/service/lanes.ts:238`; `Lanes.tsx:58` | No pre-answer; "add a lane" pre-fills the new lane's "from" with where the rate stops | partner + the stop-short place + destination -> one_lane_enough / add_lane (+ lane-2 mode) | Judgement | Pre-filled, one click |
| R15 | **[decision 19: log only]** Markup | `POST /rfqs/:id/quotation` `quotation.controller.ts:58`, `revise` `:65`; `suggestMargin` `packages/quoting/src/margin/suggest.ts:12` (first enabled `margin_rule`, else company default 12%); `Quotation.tsx` | Suggested percent, minimum-margin warning only; "the default is never applied silently" [verified] | none | Judgement | **Log only. No pre-fill, no margin-rule proposal.** |
| R16 | **[decision 19: log only]** Option choice (which compared option goes into the quotation) | `compare/choose` `compare.controller.ts:63`; `Compare.tsx:61` ("the suggestion is only a tick: you choose") | a tick on the suggested option | none | Judgement | Log only (the compare suggestion that exists today is the system's own answer and stays) |
| R17 | Duplicate hold ("not a duplicate, go ahead") | `POST /rfqs/:id/release-hold` `rfqs.controller.ts:561`; `releaseHold` `packages/intake/src/service/readiness.ts:67`; `likelyDuplicate` `packages/intake/src/read/duplicate.ts:41`; a note of 3+ characters is required | partner requests held | customer + the shape of the match | Judgement | Log only until the report shows a safe rate; then pre-filled at most |
| R18 | Image-read confirmation, words (places, incoterm, goods, equipment, carrier, partner and customer names, units, currency, consignee/shipper/notify) | `POST /rfqs/:id/confirm-image` `rfqs.controller.ts:578`; `confirmImageRfq` `packages/intake/src/service/image-rfq.ts:85`; `ImageRead.tsx:33`; `POST .../quotes/:qid/confirm-image` `sourcing.controller.ts:189`, `confirmImageQuote` `replies.ts:531` | The transcribed value with its sentence (<=300 chars); partner requests blocked until confirmed | ctx + field + transcribed phrase -> value | Recognition | Automatic |
| R19 | Image-read confirmation, numbers and dates (rate, total, validity, transit, weight, counts, volumes) | same routes as R18 | the read figure | none from history; rule 7 only | Never learned | Skips only by rule 7 (a) or (b) |
| R20 | Sanctions: a new match | `POST /sanctions/hits/:id/decide` `sanctions.controller.ts:106`; `decideHit` `packages/sanctions/src/service/decisions.ts:40`; `SanctionsReview.tsx:94`; Owner or named reviewer only | blocked send; 10-character note | none | Never learned | Log only |
| R21 | Sanctions: a match already decided before (same fingerprint) | the hit fingerprint includes a hash of the list entry (plan, Decisions of 3 Dec); how a repeat is treated in code [unverified, not read] | as today | stays as it is, not a learning entry | Never learned | Unchanged |
| R22 | Protection-document choice (planned, not built) | none yet | none | customer + mode + cargo phrase -> send the document or not | Judgement | Pre-filled; the send of it is R24 |
| R23 | Manager approval (planned) | none yet | none | none | Never learned | Log only |
| R24 | Send | `POST /rfqs/:id/messages/:mid/send` `apps/api/src/modules/send/send.controller.ts:56` (needs the content hash the person read) | none | none | Never learned | Log only |
| R25 | "Which lane does this price cover" | `POST .../sourcing/quotes/:qid/lanes` `sourcing.controller.ts:177` -> `assignQuoteLanes` `replies.ts:557` | none: waits for a person (reader not taught, plan Round 8) | partner + request shape (one or both lanes) + reply phrase -> lane ids | Judgement | Pre-filled, one click |
| R26 | Acknowledging an incomplete option | `acknowledgedReasons` in `compare/choose` `compare.controller.ts:63` | 422 listing what is not priced | none | Never learned | Log only (a person ticks every time) |
| R27 | After sending: customer answer handled, amendment apply/dismiss, cancellation confirm/resume | `answers.controller.ts:42,45,48,51,54` | the read answer | none in v1 | Judgement | Log only |
| R28 | Outcome (won / lost + reason), pause, reopen | `outcome.controller.ts:46,54,60,65` | none | none in v1 | Judgement | Log only |
| R29 | A quote typed by hand (including the dotted-figure reading) | `POST .../sourcing/quotes` `sourcing.controller.ts:169` | none | none | Never learned (numbers) | Log only; also the "reader was wrong" signal for R8 and R9 |
| R30 | Consignee / shipper / notify party edits | `PUT /rfqs/:id/parties` `rfqs.controller.ts:342`; `RfqParties.tsx` | read by rules when stated; screened by sanctions | partner or customer + field + name phrase | Recognition (ceiling lowered: a wrong name is a wrong screening) | Log only until reported, then pre-filled |

| R31 | **[reconciled: decision 41]** "Link this mail to an RFQ" on a partner reply the sorter could not link (the coordinator picks one of their own RFQs), and the same panel's "Not for us" | the inbox routes `link-rfq` and `not-for-us` | the sorter's sign codes (`known_partner`, `partner_reply_unlinked`); no RFQ chosen | partner + the RFQ chosen: ids only, no mail text | Judgement | Log only |

**[reconciled] The merged screens (decision 23):** "Check the request" and "Review the price" post several answers in one request (`POST /rfqs/:id/check-request`, `POST /rfqs/:id/review-price`) and the server runs the existing service function of each answer in one transaction, all or nothing. **One log row per underlying review** is written by the service functions, in that transaction, so a refused or rolled-back request writes no row. The screens and controllers never write the log.

**Count by class (before the corrections above; the corrected reach is in the next paragraph):** Recognition 9 (R1, R2, R4, R8, R11, R12a, R13, R18, R30); Judgement 13 (R5, R6, R7, R10, R12b, R14, R15, R16, R17, R22, R25, R27, R28); Never learned 9 (R3, R9, R19, R20, R21, R23, R24, R26, R29). 31 points: the 22 the owner named (two are planned) plus 9 found in the code (R12a/b split, R21, R25, R26, R27, R28, R29, R30).
**Reach [reconciled]:** Automatic is possible for 7 (R1, R2, R4, R8, R12a, R13, R18); pre-filled for 3 (R14, R22 when built, R25); proposed rule only for 1 (R7, accepted by the Owner); every other review point, including every price-bearing one, is log only.
Other things that touch these points: the Aqeel confirm cards (`@ViaAqeel` on create_rfq, claim, pass_on, send, extend, outcome [verified: `rfqs.controller.ts:268,475,484`, `send.controller.ts:56`, `sourcing.controller.ts:119`, `outcome.controller.ts:46`]) reach the same routes. A click on an Aqeel card is a signed-in user's action and is logged with `via = aqeel`, but see question 8.

## 3. Design

### 3.1 Review log (built first, no behaviour change)
Table `review_log` (tenant_id, RLS like every table [verified pattern: `app_enable_tenant_rls`, plan section 2]). One row per review: `kind` (R-code as a stable word, e.g. `place`, `coverage`), `key_hash`, `key_display` (null for customer-derived text, see section 7), `field`, `ctx_type`, `ctx_id`, `system_answer` (value, small json, never mail text beyond 300 chars), `person_answer`, `agreed` (bool or null when the system had no answer), `seen` (bool), `via` (web / aqeel), `rfq_id`, `user_id` (NOT NULL, a real `app_user`), `at`. Append-only (no UPDATE grant), like the audit table.
Where it is written: **inside the service functions** (`saveCompanyAlias`, `confirmCustomerName`, `pickReplyOption`, `chooseOption`, `answerReview`, `confirmImageRfq`, `confirmImageQuote`, ...), one call `recordReview(tx, {...})` from a small module in `@spot/kernel` (so no package cycle), in the same transaction as the person's action. Not in the controllers and not in the web: the future review-merge screen then needs no change to the log.
`seen` is decided **by the server**: it is true only when the response that built the screen carried the system's answer (for example `preAnswer` in the coverage question). The client does not report it (a client claim could inflate agreements). In shadow mode (3.3) the server leaves the answer out of the response, so `seen = false` by construction.
Accuracy report per kind in the Owner's reports: reviews, share with a system answer, agreed seen, agreed unseen, corrected, and the 95% upper error bound (section 3.4). **[reconciled] Owner only; a coordinator sees only their own counts; the Admin and the Manager see nothing.**

### 3.2 Entries
Table `learned_entry` (tenant_id, RLS): `kind`, `field`, `ctx_type`, `ctx_id`, `key_hash`, `key_display` (as 3.1), `value` (what to apply: a LOCODE, a customer id, a yes/no, a percent), `state` learning / trusted / revoked, `agreements`, `agreements_unseen`, `corrections`, `streak`, `agreed_by` (set of user ids), `last_used_at`, `created_by` (NOT NULL `app_user`), `revoked_by/at`. `entry_review(entry_id, review_log_id)` lists the reviews that made it.
Creation only from `recordReview` called with a human actor: the function refuses an actor that is not a real user id (the `system:*` actors, e.g. `system:starter` in `starter-aliases.ts:36` [verified], never qualify), and the foreign keys make a row without a user impossible. No code path from a reader, a mail, a file or a model result reaches it.
Events in the audit log (`audit()` `packages/kernel/src/audit.ts`, same pattern as `places.controller.ts` [verified]): `learning.entry_created`, `.trusted`, `.demoted`, `.revoked`, `.applied` is not audited per use (volume): it is counted on the entry and shown on the RFQ.

### 3.3 Shadow measurement
- Yes/no and choice questions (R13, R14, R10, R16, R4 ...): in state *learning* the entry's answer is recorded but **not shown**; the person answers unseen. Agreement counts only on these unseen answers. A correction is any difference.
- Extracted fields (R2, R8, R18, R30): the field is shown as read; unchanged = agreement, edited = correction. Unseen cannot be arranged (the person must see the value to confirm), so these use a **higher threshold** (section 3.4) because an unchanged field can be inattention.
- The reader's own answer (`preAnswer`, the rules/model reading) is shown as today; the entry is the *second* answer being measured. Do not change what the person sees today in this phase.

### 3.4 Graduation: what a streak supports
With no errors in n independent checks, the one-sided 95% upper bound on the error rate is 1 - 0.05^(1/n), close to 3/n:

| n (agreements, 0 errors) | 10 | 20 | 30 | 50 | 100 | 200 | 300 | 500 | 1000 |
|---|---|---|---|---|---|---|---|---|---|
| upper bound | 25.9% | 13.9% | 9.5% | 5.8% | 2.95% | 1.49% | 0.99% | 0.60% | 0.30% |

With one error in n the bound is roughly 4.7/n (about 9% at n=50, 4.7% at n=100) [approximation; exact needs the beta quantile]. The bound is only honest if the checks are independent and the person really looked; hence unseen answers for choices and the higher threshold for fields.
Proposed thresholds (n in a row without a correction, from at least 2 distinct RFQs; the streak resets on any correction). Chosen by the cost of a wrong automatic answer: who sees it, how late, how much it costs.

| Kind | Cost of an error | n | Bound at n | Unseen needed |
|---|---|---|---|---|
| R1 place | wrong lane; visible on the RFQ and in the partner request | 20 | 13.9% | choice: yes |
| R2 customer name, R4 customer match | wrong customer on a quotation | 30 | 9.5% | yes (R4) |
| R8 words, R12a layout, R18 words (fields) | wrong unit/currency before a person confirms the figures | 50 | 5.8% | no, higher n |
| R13 coverage | a rate that stops short taken as reaching; the dangerous one | 100 | 2.95% | yes; only "yes" answers with a clean sentence, "no" with a place that resolves |
| R10, R11, R12b, R25 pre-fill | a pre-filled choice still needs one click | 30 (R11: 100) | 9.5% (2.95%) | yes |
| R14 second lane | wrong lane structure | 30 | 9.5% | yes |
| R15 markup | wrong price, always visible and edited | 20 | 13.9% | yes (pre-fill, not automatic) |
| R16 option choice, R22 | a tick that moves | 30 | 9.5% | yes |

These are defaults for the owner to change (question 3). Real counts will show whether a phrase ever repeats 20 times for one partner: **[unverified]**, probably not for most partners; this is the main reason the log is built first and read before anything is turned on.

### 3.5 Trusted entries
- Blind spot check: about 1 use in 10 (chosen by a deterministic hash of the entry and RFQ id so a test can force it), the entry's answer is withheld and the person asked as in *learning*; agreement is counted, one correction demotes to *learning* (streak reset, counts kept).
- No use for 180 days demotes to *learning* (a daily job, no mail read).
- Any correction anywhere (the person changes an applied value on the RFQ) demotes at once.

### 3.6 Guards on every entry (all checked at apply time, in one function, with tests)
1. Same company, same ctx (partner or customer or sender), same field, same phrase as read. No fuzzy match, no stemming, no translation.
2. Not applied when the text has limiting words or a flag (the existing list: only, up to, excl., excluding, exclusive of, and others [verified in plan Round 9]; reuse the same function so the two lists never differ [unverified where that list lives]) or any reader warning on the field.
3. The learned value must resolve to a known item today (LOCODE in `ref_unlocode` and visible to the company, a customer the viewer may read, a partner that is switched on, a unit and currency in the allowed lists, a carrier in the list); else the entry is skipped and counted `unresolved`.
4. Higher-impact entries (coverage, customer name, customer match, markup, second lane) need agreement from **two different users** where the company has more than one active coordinator; with one coordinator one user suffices. An entry learned from a card in a personal mailbox stays private to that mailbox's user (and the Owner) until a second user agrees: this follows the visibility rules of the object it came from.
5. Never applied for kinds in "Never learned", for `system:` actors, or when the company is paused.

### 3.7 Numbers and dates from an image (rule 7)
Never learned from history. A figure may skip the person's confirmation **only** when:
- **(a)** the same figure, with its currency or unit, stands in the mail's text, in one sentence (a bare number elsewhere, a phone number or a date does not count). Evaluated at read time while the mail is in hand (`ground.ts` already grounds against text [verified `packages/sourcing/src/quote/ground.ts`]); only the result (matched yes/no, the figure and the sentence <= 300) is stored, never the mail. Expect this to be rare: today the text is read first and the image only when the text gave nothing (plan Round 8), so (a) mostly applies when the text has the amount but not the rest **[unverified, measure in the log]**.
- **(b)** an arithmetic identity read from the same image holds: rate x quantity = the stated total, or the parts add up to the total, to the cent after rounding each line to 2 places. The data for this exists on `QuoteCharge` (`qty`, `stated_total`, `total`, `part`; `contracts.ts:11` [verified]). Only rate and total qualify; validity, transit and weight have no identity and need (a) or a person.
Otherwise a person confirms. A broken identity forces review and shows "does not add up".
Two signals shape review and never skip it:
- **Two readings: check.** A second independent read of the image; if the figures disagree the value is marked "two readings: check". Cost: one more model call per image, about USD 0.020 an image (USD 0.0197 per file, 0.0241 per call, `docs/records/IMAGE-RECORDING-RUN2.md` [verified]); it doubles the image spend. Default: the second read is its own count under its own cap equal to `image_reads_per_day` (default 50, `packages/vision/src/cap.ts`), so the worst case is 100 calls a day, about USD 2.4; a reached cap means no second read and no mark, never a block. Run only when the first read is not already confirmed by (a) or (b) (saves most of the cost).
- **Rate far from this partner's past rates.** Proposed rule: flag when the figure differs by more than 35% from the median of the partner's last 5 or more **person-confirmed** quotes on the same lane, unit and currency; never flags with fewer than 5; never blocks. Past rates come from confirmed quotes only (unconfirmed image figures are not history). Owner sets the percent.

### 3.8 The image confirmation panel
Three groups: **applied from memory** (words, with "from N earlier reviews" and Undo), **confirmed by text or arithmetic** (figures with the proof shown: the sentence or the sum), **still need you** (checked by the person). The person checks only the last group; the first two are collapsed but one click away. Built on `ImageRead.tsx` (90 lines) and `Sourcing.tsx` confirm-image (`:567`); the server returns the three groups, the web only draws them (so the review-merge screen can reuse them). "Confirm" confirms all three groups as a record of what was on screen.

### 3.9 Showing and stopping
On the RFQ every automatic decision carries "from N earlier reviews" and **Undo and stop doing this** (demotes the entry to *revoked*, undoes the value on this RFQ, audited). In Settings (next to `PlaceAliases.tsx`, `AssignmentRules.tsx`): the list of entries (kind, key shown as allowed in section 7, value, state, agreements, corrections, last used) with Revoke, and **Pause all learning** for the company (Owner only, `company_setting.learning_paused`). Paused: nothing is applied, no entry changes state or counts; the review log keeps recording (default, question 9).

### 3.10 Proposed rules (never applied silently) and who is asked

| Proposal | Shown to | Accepted by | Why |
|---|---|---|---|
| Assignment rule (R7) | the coordinator who claimed or reassigned | Owner (`AssignmentRules` is company policy) | policy |
| **[reconciled]** "Always not for us" (R6) and the margin rule (R15) are removed: decisions 13 and 19 | | | |
| Anything else | not offered | | |
Admin is never asked (technical setup, no RFQ work). Accepted proposals become ordinary rules in their existing tables (`assignment_rule`, `margin_rule`, the ignored-senders list) with their own audit; they are not learning entries and are not counted as learning.

## 4. Existing "memory" in the code: what happens to it

| Existing | Verdict | Why |
|---|---|---|
| `company_port_alias` (`port-aliases.ts`, source `starter` / `confirmed` / `manual`) | **Keep the table as the company's dictionary.** `starter` and `manual` stay exactly as they are (a person or the system set them, listed and deletable in Settings). `confirmed` rows (made by one click at `POST /places/confirm`, applied at once everywhere) become learning entries: migrated as *trusted, grandfathered* with 1 agreement, so no behaviour changes on the day, and a blind spot check and demotion then apply. New confirmations create *learning* entries keyed by context. | Today one click makes a company-wide, context-free rule; the spec wants a context and a graduation. Grandfathering avoids silently changing quotes already in flight. See question 4. |
| Customer matching `matchCustomer` (`customer-match.ts:33`) | **Stays as is.** Deterministic rules (normalised name, email), not memory; "two different companies are never merged". Learning only adds R4: what a person picked when the rules held. | The rules are the system's own answer and the baseline we measure against. |
| Starter aliases (`starter-aliases.ts`) | **Stay as is.** Not learned: a seed, source `starter`, actor `system:starter`. | Cannot be a learning entry (no signed-in user). |
| Coverage pre-answer (`choose-coverage.ts`) | **Stays as is.** It is the reader's reading, the "system's answer" column of R13; the entry is a second answer layered on top and never replaces it. `coverage_override` already records disagreement and is the source for the first accuracy figures. | Keeps today's recorded behaviour; limiting words already give `null`. |
| Sanctions decision fingerprint (R21) | **Stays as is** [unverified how a repeat is treated]. | Never learned. |
| `partner_quote.evidence`, `image_read_fields.*.evidence` (<=300) | Stay; they are the short supporting sentences the log may point to. | Customer-mail rule, section 7. |

### Review-merge screen (built in the decision 23 round) and this plan
- The log hooks sit in the **services**, one per kind, so a merged screen that calls the same services needs no new logging. If it posts one request for several reviews, it must call `recordReview` once per underlying review (one row per kind per point), not one per screen.
- `seen` stays server-decided: the merged screen must get its pre-answers from the same builders (`CoverageAsk`, image panel groups) so shadow mode hides them in one place.
- The three-group panel (3.8) is the natural shape of the merged screen; build it as a server-composed view model so both use it.
- Risk: a merged screen that shows system answers for many reviews at once raises rubber-stamping; shadow measurement and the 1-in-10 blind check must still work there (the server withholds answers per review).
- **[reconciled]** Built: the merged screens call the existing services through two batch routes in one transaction (`docs/records/REVIEW-SCREENS.md`); the DRIFT-AUDIT section 2 flow is the accepted one. Nothing in the web or the controllers writes the log.

## 5. Privacy and tenancy
- `review_log`, `learned_entry`, `entry_review` carry `tenant_id` with RLS (`app_enable_tenant_rls`, composite FKs `(tenant_id, id)` as the other tables [verified pattern]); the app role is non-owner so RLS applies. Nothing shared between companies, no global entry, no cross-company statistics. A test reads as company B and finds none of company A's.
- Visibility follows the source object: an entry learned from a customer is visible to those who may read that customer (every sales user reads customers, plan Round 11); from an RFQ, to those who may see the RFQ; from a personal-mailbox card, to that mailbox's owner and the Owner only. Applying an entry never reveals the object it came from (the RFQ screen says "from N earlier reviews", not which RFQs, unless the viewer may open them).
- Backups carry the tables like any other (`docs/ops/BACKUP-RESTORE.md`); nothing here needs a new key.

## 6. Cost and size

Sizes in working days for one person plus this assistant (rough, like the other rounds). No migration numbers are fixed: the next free number at build time (last seen 0033 [verified: `packages/db/migrations`]); migrations are locked, so each is a new file.

**[reconciled] Four rounds** (the eight steps above of the first draft, regrouped; sizes in working days as before). The old step 6 (judgement pre-fill) keeps only R14, R22 (when built) and R25: every price-bearing point is log only (decision 19). The old step 7 (proposed rules) keeps only the assignment rule (R7).

| Round | Contents | Size | Forces re-recording of model recordings? |
|---|---|---|---|
| **L1** | Review log (`review_log`, `recordReview` in `@spot/kernel`, a hook in each service function), `seen` decided by the server, accuracy report (Owner) and own counts (coordinator). Changes nothing a person sees. | M (5-6d) | No |
| **L2** | Entries (`learned_entry`, `entry_review`), the settings list, Pause, silent measurement (answers withheld, unseen counting), thresholds per kind, the 180-day job, the blind check. **[built, with the suggested stage of decision 46: values are shown recommended and accepted by the screen's button; migration 0052]** | M (7-9d) | No |
| **L3** | Applying recognition entries (R1, R2, R4, R8, R12a, R13, R18) and judgement pre-fill (R14, R25): guards, "from N earlier reviews" + Undo, two-person rule, `company_port_alias` migration. | L (10-13d) | No: applied by code after the reading, never in a prompt |
| **L4** | The image rule 7 and the three-group panel; the one proposed rule (assignment); the tests of section 8; no-auto-send scan; journeys in both languages. | L (10-13d) | The second image read is a new model call: a new recording of it (one recording, not a re-recording of existing ones) |

Total about 32-41 days. L1 can ship alone; **stop after L1 and read the report for at least a few weeks of real use** before L2 or L3.
Model cost: only the second image read (3.7), about USD 0.02 per image it runs on. Nothing else calls a model.

## 7. The "exact text" key and its privacy consequence
Customer mail is not stored in full; only short sentences (<=300 chars) that support a value are (plan Owner items 2 and 6: `image_read_fields.*.evidence`, notes, `lane_review.evidence_text`). The log and the entries must not widen that.
Proposed key = **HMAC-SHA256(per-company secret, normalised phrase)** stored as `key_hash`, and used to match. The normalised phrase is the unit the field holds (a place word, a name, a heading row, a coverage sentence), not the whole sentence around it.
- **Partner text** (partner mail is not customer mail, not capped by the 300 rule; `partner_quote.evidence` is already stored up to 400): `key_display` stores the phrase (<=300) so the Owner can read the entry.
- **Customer-derived text** (customer name phrase, a place a customer wrote, an image phrase): `key_display` stores only the short value phrase when it is a name or a place (<=120 chars, the same size as today's `alias_norm`, a value and not a sentence) and nothing for a sentence; a sentence is kept as hash only.
- Consequence of a hash: matching works and no new copy of text exists, but for a hashed entry Settings can show only "a sentence from <customer>, hash a1b2, used 7 times, value yes". The Owner can revoke it but cannot read it; the review row it came from may still hold its <=300-character evidence while the RFQ exists, so it can be looked up there. A leaked database shows hashes, not mail. The per-company secret must be backed up like `MFA_KEY` (`BACKUP-RESTORE.md`): lose it and every hashed entry stops matching (safe: falls back to *learning*), so it is a restore item, not a security hole.
- Without a hash (storing the phrase) entries would be readable but would copy customer wording into a new table; with a hash they are not. Default: hash everything, display only what is already allowed to be stored (question 6).
- Not stored, ever, in these tables: the mail body, an attachment, the model's raw output.

## 8. Tests to build
1. An entry cannot be created from mail text, a file or a model's output: only through `recordReview` with a real user id; a `system:*` actor and a null user are refused; no import or reader module can reach the entry writer (a dependency test like the no-auto-send scan).
2. A correction demotes a trusted entry to *learning* and resets its streak; one miss on a blind spot check does the same; 180 days unused demotes.
3. A paused company applies nothing and changes no entry.
4. Another company's entries and log rows are never read (RLS test with two tenants, both via direct query and via the apply function).
5. A learned word is not applied for a different partner or customer (same phrase, other ctx).
6. A learned value that resolves to nothing (deleted customer, unknown LOCODE, partner switched off) is not applied.
7. A number from an image is never auto-confirmed from history alone (history of 1000 agreeing reviews, no text or arithmetic: still "needs you").
8. A broken arithmetic identity (rate x qty != total, parts != total) forces review; a holding identity moves the value to "confirmed by arithmetic".
9. A figure matching the mail's text with its currency or unit is accepted; the same digits elsewhere in the mail (a phone number, a date) are not.
10. Limiting words block an otherwise trusted coverage entry (and an entry never applies when the reader flagged the field).
11. Send (R24), manager approval (R23), sanctions decisions (R20) and a new match need a person in every case, with a trusted entry present for the same context.
12. The no-auto-send test (`apps/api/test/no-auto-send.unit.test.ts` [verified exists; how it lists packages not read]) covers the new learning package, and Aqeel cards cannot create entries or graduate them (question 8).
13. Shadow: the server leaves the system's answer out of the response in *learning*; `seen` is false; a client claiming otherwise changes nothing.
14. Two-person rule: with two coordinators an entry of a higher-impact kind does not become trusted on one user's agreements; with one coordinator it does.
15. Visibility: an entry from a personal-mailbox card is not applied for another user until a second user agrees.
16. "From N earlier reviews", Undo and stop, Settings revoke: each audited and reversible; browser test in English and Arabic.
17. Normalisation: Arabic and Latin phrases, case, diacritics, whitespace give the same key where meaning is the same and different keys otherwise (no fuzzy match).
18. The review log has a row for each of the 31 points (a table-driven test over the list in section 2; the 9 never-learned still log).

## 9. Risks
- **Sparse repeats.** Exact-phrase keys per partner may rarely repeat; thresholds of 20 to 100 may never be met. The log will show it; the plan survives by simply not graduating (nothing breaks).
- **Rubber-stamping.** Agreement on a shown value can be inattention (higher threshold for fields; unseen answers for choices; the blind check; a 1-in-10 spot check costs 10% more reviews).
- **Client-asserted `seen`.** Avoided by building it on the server.
- **Aqeel.** A card summary is model-written text; counting its click as an agreement would let a model's wording train the memory (question 8).
- **Hash unreadable** (section 7) and a lost secret.
- **Cost doubling** of image reads with the second read (3.7).
- **Grandfathered aliases** may hold wrong places already; the blind check is the only net (question 4).
- **Review-merge screen** could bypass the shadow rules if it builds its own pre-answers (section 4).
- **Roles.** Settings rights depend on the roles round; until then Owner is the only one who sees the report, revokes, pauses or accepts a proposal.
- **Migrations are locked** and numbers collide with parallel rounds: take the number at build time.

## 10. Questions for the owner (each with my default)
1. **Is a context-free place word allowed?** The spec keys every entry to a partner or customer; a place word like "Jebel Ali" means the same for everyone. Default: key places to the sender context (partner, customer or mailbox) anyway; `starter` and `manual` aliases stay global as they are today.
2. **Customer address (R3):** never learned. Default: yes, never; verified sender stays the only automatic confirmation.
3. **Thresholds** in 3.4 (20 / 30 / 50 / 100). Default: as in the table; the Owner can raise or lower each per kind in Settings, never above "automatic" for a Judgement kind.
4. **Existing confirmed aliases:** grandfather as trusted (default) or restart them in *learning* (safer, but places already confirmed stop applying until re-learned and quotes in flight change).
5. **Dotted figures (R11):** exact token per partner (default, rarely repeats) or partner + format "d.ddd" + unit (learns "this partner's dots are thousands": wider than the spec's exact-text rule, more useful). Default: exact token.
6. **Hash vs readable key** (section 7). Default: hash everything, readable display only for partner text and short customer names or places.
7. **Two-person rule scope:** coverage, customer name, customer match, markup, second lane. Default: those five; one coordinator companies exempt.
8. **Aqeel card clicks:** logged but not counted toward graduation (default), or counted like any click.
9. **Paused company:** keep writing the review log (default) or stop all recording.
10. **Second image read:** its own cap equal to the daily image cap, run only on figures not already proved by text or arithmetic (default); or off by default and the Owner turns it on.
11. **Far-from-past-rates flag:** more than 35% from the median of at least 5 confirmed quotes, flag only (default).
12. **Duplicate hold (R17), parties (R30), outcome and answers (R27, R28):** log only (default), re-decided after the report.
13. **Mail-card "not for us" rule:** exact sender address (default) or the whole domain; accepted by the Owner (default) or by the Manager.
14. **Who may revoke an entry:** the coordinator who may see its source RFQ or customer, and the Owner (default); Admin cannot.
15. **When may anything be turned on?** Default: the log runs for at least four weeks of real use, the Owner reads the accuracy report, and each kind is switched on by the Owner one at a time; nothing is on by default.
