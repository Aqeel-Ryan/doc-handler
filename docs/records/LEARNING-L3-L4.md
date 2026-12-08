# Learning L3 and L4: what they are, what is built, what remains (round 3.5, 8 Dec 2026)

Sources read: `docs/plans/LEARNING.md` (reconciled; status header, sections 2, 3, 6, 8, 10), `docs/records/LEARNING-RECONCILE.md`, `docs/records/REVIEW-LOG.md` ("Learned entries and the suggested stage"), the learning rows of `docs/records/REVIEW-LATER.md`, `docs/DECISIONS.md` (1 to 66 and the role definitions), and the code (`packages/kernel/src/learning/*`, `review-log.ts`, `apps/api/src/modules/learning/*`, the pane `apps/web/components/features/inbox/pane/*`, `CheckRequest.tsx`, `ImageRead.tsx`, `Recommended.tsx`, `Sourcing.tsx`, `AssignmentRules.tsx`).

**The owner's order for this round (verbatim):** "As in LEARNING.md as reconciled, and under decision 46: dropping the 'recommended' mark by the strict thresholds, off for each kind until the Owner switches it on; the image rule and the three-group panel, shown in the right pane; the remaining proposed rule; the tests in section 8. Nothing about price, coverage, sanctions, approval, Send or image numbers is learned, suggested or applied."

Tags: **[verified]** read in the code named; **[unverified]** inferred.

## Summary

- **Already built before this round (L2 with decision 46):** the strict thresholds decide ONLY when the "recommended" mark is dropped (state `trusted`), per kind, each kind OFF until the Owner switches it on (`setKindTrusted`, `PUT /learning/kinds`, Owner only; `graduate` in `graduation.ts`; tested in `packages/kernel/test/learning.db.test.ts` "the strict threshold only drops the mark ..." and `apps/api/test/learning-api.db.test.ts` "the strict-threshold switch is the Owner's ...") [verified]. The two-person rule, the private-mailbox rule, the guards, the blind check, the 180-day job, Pause and Revoke are built [verified]. The suggestions are shown in the right pane's "Check the request" step (`usePaneData` reads `GET /rfqs/:id/suggestions`; `StepContent` passes them to `CheckRequest`) [verified].
- **Built in this round:** "Stop recommending this" on each recommended value in the pane (plan 3.9 "Undo and stop doing this", audited); image rule 7 (a) for the CUSTOMER's request image (a figure is shown as "confirmed by the mail's text" only when the same figure with its unit stands in one sentence of the mail, evaluated at intake while the mail is in hand) and the three-group panel in the pane's "Check the request" step; the assignment proposal (R7), shown to the Owner (who owns the assignment rules) and never applied by itself; the missing tests of section 8.
- **Not built, W4 items for the main session (each conflicts with the order or a decision, or changes price, coverage or what an image number does):** the `company_port_alias` migration (W4-1), second-lane pre-fill R14 (W4-2), R25 pre-fill (W4-3), rule 7 (b) arithmetic and the partner-quote image panel (W4-4), the plan's literal "a figure may skip the person's confirmation" (W4-5), the "two readings: check" second image read (W4-6), the "rate far from past rates" flag (W4-7). R13 coverage is REMOVED by the owner's order.

## 1. What L3 and L4 are in the reconciled plan

Plan section 6, as reconciled:

| Round | Contents (plan) |
|---|---|
| **L3** | Applying recognition entries (R1, R2, R4, R8, R12a, R13, R18) and judgement pre-fill (R14, R25): guards, "from N earlier reviews" + Undo, two-person rule, `company_port_alias` migration. Status header: "L3 (`company_port_alias` migration, second lane R14 and R25 pre-fill, the strict count for the rest)". |
| **L4** | The image rule 7 and the three-group panel; the one proposed rule (assignment, R7); the tests of section 8; no-auto-send scan; journeys in both languages. Status header: "L4 (image rule 7, the three-group panel, the assignment proposal, the rest of section 8)". |

Decision 46 and reconciliation row 12 changed the shape: there is no separate "automatic" stage switched on by weeks; a value is suggested after 3 agreeing reviews from 2 RFQs, and the strict thresholds of 3.4 only decide when the mark is dropped, per kind, only after the Owner switches the kind on.

## 2. Item by item: built, remaining, and how it reconciles with DECISIONS.md as it now stands

Decisions 58 to 66 matter here as follows: 60 (all RFQ work in the right pane, step by step; no separate review screens: the "Check the request" and "Review the price" pages are steps of the pane), 59 (only the right pane is MARSA's), 61 (status tag), 64 (assumed currency: price), 65 and 66 (hand-over: not touched). Nothing in this round touches 58, 61 to 66.

### L3

| # | Item | Built before? | This round | Reconciliation |
|---|---|---|---|---|
| L3-a | Strict thresholds drop the "recommended" mark, per kind, OFF until the Owner switches it on | **Yes** (L2, round 1.3) [verified `graduation.ts`, `admin.ts setKindTrusted`, `kinds.ts SWITCHABLE_KINDS`] | Nothing to build. A trusted value is shown WITHOUT the mark, still with "From N earlier reviews", and still accepted only by the step's own button (decision 46: "the screen's own button accepts what is shown"). The plan's "Automatic" level (applied with no screen at all) is NOT built: it would put a value on an RFQ with no person's press; decision 46 keeps the screen's button. Logged in REVIEW-LATER (3.5). | Decision 46; role definitions ("learning settings" are the Owner's; Admin and coordinators cannot switch: `PUT /learning/kinds` is Owner only [verified `learning.controller.ts`]). |
| L3-b | Recognition kinds applied: R1 place, R2 customer name, R4 customer pick, R18 image words | **Yes** (wired kinds) | No change. | Decision 46. |
| L3-c | R8 partner-quote words (currency, unit) | Removed in 1.3 (review B2) | Stays log-only. | Decision 19 (price-bearing). The owner's order: nothing about price. |
| L3-d | R12a a partner's sheet layout | Not wired (no person-confirmed step) | Stays log-only. | Price-adjacent (decides where the currency and unit sit); the order: nothing about price. |
| L3-e | **R13 coverage ("Recognition, Automatic")** | Never learnable (`KIND_RULES.coverage`) | **REMOVED by the owner's order** ("Nothing about ... coverage ... is learned, suggested or applied"). Not built, never to be built under this order. The plan's R13 row, its threshold (100) and the coverage line of 3.4 are void. | Owner's order 8 Dec 2026; decision 19 for its price effect. |
| L3-f | "From N earlier reviews" + Undo and stop (plan 3.9) | Partly: the count and Edit were built; Revoke only in Settings | **Built:** "Stop recommending this" on every recommended value in the pane (revokes the entry, marks its uses on RFQs undone, audited `learning.entry_revoked`; the value is not on the RFQ yet, so nothing on the RFQ changes). Same rights as Revoke: the Owner, or a coordinator who may see the entry; never the Admin or a Manager. | Decision 46, plan 3.9, question 14 default. |
| L3-g | Two-person rule | **Yes** | No change. | |
| L3-h | `company_port_alias` migration (confirmed aliases become entries, grandfathered as trusted) | No | **Not built: W4-1.** | See W4-1. |
| L3-i | R14 second-lane pre-fill | No (`second_lane` learnable, not wired) | **Not built: W4-2.** | Coverage; decision 7. |
| L3-j | R25 pre-fill ("which lane a price covers") | No (`quote_lanes` learnable, not wired) | **Not built: W4-3.** | Price and coverage. |
| L3-k | "The strict count for the rest" | Applies to every wired kind with a threshold (`SWITCHABLE_KINDS`) | Nothing left: the only other kinds with a threshold are `second_lane` and `quote_lanes`, which stay unwired (W4-2, W4-3). | |

### L4

| # | Item | Built before? | This round | Reconciliation |
|---|---|---|---|---|
| L4-a | Rule 7 (a): an image figure stands with its unit in one sentence of the mail's text | No | **Built for the customer's request image only** (counts, pallets, trucks, weight, volume; not dates: a date has no unit to tie it). Pure function `proveFigureByText` (`packages/intake/src/read/image-proof.ts`); evaluated in `markImageRead` at intake while the mail is in hand; stored on the field in `rfq.image_read_fields` (existing column): the figure is not stored again, only the sentence (300 characters at most, the same class as the field's evidence) and `how: 'text'`. Never from history. Shown only to people who may edit the RFQ (like the evidence). **The confirmation is NOT skipped** (see W4-5): the one tick and "Looks right" still confirm every field. | The order: "the image rule ... if it is a rule about when to ask, not a learned number". As built, rule 7 (a) is a rule about WHAT the person is asked to look at first; it learns nothing and applies no number (the figure on the RFQ is the one the reader put there, as before, and stays unconfirmed until the person ticks). Decision 52 (image reading). |
| L4-b | Rule 7 (b): arithmetic identity (rate x quantity = stated total; parts add up to the total) | No | **Not built: W4-4.** Only a partner's rate and total qualify (plan 3.7), so every figure it touches is a price. | Decision 19; the order. |
| L4-c | Three-group panel (plan 3.8): applied from memory / confirmed by text or arithmetic / still need you | No | **Built in the right pane, "Check the request" step, for the customer's request image** (decision 60: no separate screen). The server marks each field `group: 'proved' | 'need'` with its proof; the web puts a field with a recommended image word (an `image_words` suggestion the server sent) in the "From earlier reviews" group with its mark, Edit and Stop; "Confirmed by the mail's text" is collapsed, one click away, with the sentence; "Still need you" is the rest. The one tick "I checked these fields against the attachment" and the step's button confirm all three groups as a record of what was on screen, unchanged. The partner-quote image panel (on "Review the price") is not changed: W4-4. | Decision 46 (the memory group is the suggested stage, accepted by the step's button), 60, 52. |
| L4-d | Two readings: check (a second model read of the image) | No | **Not built: W4-6.** | A new model call; this round forbids any live call and any recording. |
| L4-e | Rate far from this partner's past rates (35% from the median of 5 confirmed quotes) | No | **Not built: W4-7.** | Decision 19; the order. |
| L4-f | The remaining proposed rule: the assignment proposal (R7, "Proposed rule only") | No | **Built.** `assignmentProposals` (`packages/intake/src/service/assignment-proposals.ts`): from the review log's `assignment` / `claim` rows (web only, not Aqeel; last 180 days): when ONE active coordinator claimed at least 5 different unassigned RFQs whose first lane has the same mode, origin country and destination country, and nobody else claimed one of that kind, and no assignment rule names that mode and those countries yet, the proposal "mode, from, to -> that person (N claims)" is shown to the **Owner** on the Policy page under the assignment rules ("Proposed from your team's claims"), with "Add to the rules". Pressing it only adds an unsaved row to the Owner's list; nothing changes until the Owner presses "Save the rules" (the existing audited save). Paused learning: no proposals. It is not a learning entry and is not counted as learning (plan 3.10). | Role definitions: "The Owner also holds assignment rules"; the order: "a proposal shown to the person who owns that setting, never applied by itself" (this round's own reading of the order, not the owner's words). The plan's table said "shown to the coordinator who claimed, accepted by the Owner"; the order names the setting's owner, so it is shown to the Owner (REVIEW-LATER 3.5). The Owner sees names only (accepted detail) and counts, no RFQ (role definitions). |
| L4-g | Tests of section 8 | 1 to 6, 10 to 15, 17, 18 existed (see section 3) | **Built:** 7, 9, 16 (unit, db, api and browser in both languages), the assignment proposal, the three-group panel. 8 waits with W4-4. | |
| L4-h | No-auto-send scan; journeys in both languages | The scans exist (`no-auto-send.unit.test.ts`, `learning-no-writer-path.unit.test.ts`) | `learning.spec.ts` is made language-aware and runs in both projects when named (W7). | Decision 52. |

## 3. Section 8 tests: where each one is

| # | Test | Where |
|---|---|---|
| 1 | Entry only through recordReview with a real user; system actor and null user refused; no reader path | `packages/kernel/test/learning.db.test.ts` ("an entry is made only by recordReview"), `apps/api/test/learning-no-writer-path.unit.test.ts` |
| 2 | Correction demotes; blind-check miss demotes; 180 days demotes | `packages/kernel/test/learning.db.test.ts` |
| 3 | Paused company applies nothing, changes nothing | `packages/kernel/test/learning.db.test.ts`, `apps/api/test/learning-api.db.test.ts` (and the proposal: `apps/api/test/learning-l4.db.test.ts`) |
| 4 | Another company's entries and rows never read | `packages/kernel/test/learning.db.test.ts`, `apps/api/test/learning-api.db.test.ts`, `apps/api/test/review-log.db.test.ts` |
| 5 | Not applied for another partner or customer | `packages/kernel/test/learning.db.test.ts` ("a word is tied to ITS customer") |
| 6 | A value that resolves to nothing is not applied | `packages/kernel/test/learning.db.test.ts`, `apps/api/test/learning-api.db.test.ts` (customer pick) |
| 7 | **NEW** A number from an image is never confirmed from history (1000 agreeing reviews, no text: still "needs you") | `apps/api/test/learning-l4.db.test.ts` |
| 8 | Arithmetic identity | **Round 4.0:** `packages/vision/test/checks.unit.test.ts` ("rule 7 (b)"), `packages/vision/test/checks.db.test.ts` (through the reply service and the sourcing view), `packages/intake/test/image-proof.unit.test.ts` (the customer's image), `e2e/specs/image-read.spec.ts` (both languages) |
| 9 | **NEW** A figure with its unit in one sentence of the mail is "confirmed by text"; the same digits as a phone number, a date, a bare number or in another sentence are not | `packages/intake/test/image-proof.unit.test.ts`; end to end at intake in `apps/api/test/learning-l4.db.test.ts` |
| 10 | Limiting words block an entry; coverage never learnable | `packages/kernel/test/learning.db.test.ts` (guards; the table over every kind), `packages/kernel/test/learning.unit.test.ts` |
| 11 | Send, approval, sanctions need a person whatever entries exist | `apps/api/test/learning-no-writer-path.unit.test.ts` ("Send, a sanctions decision and a manager's approval never consult an entry") |
| 12 | No-auto-send covers learning; Aqeel cannot create or graduate entries | `apps/api/test/no-auto-send.unit.test.ts`, `packages/kernel/test/learning.db.test.ts` (an Aqeel card makes no entry) |
| 13 | Shadow: answer left out in learning; `seen` false; client claim changes nothing | `apps/api/test/learning-api.db.test.ts` ("shadow measurement") |
| 14 | Two-person rule | `packages/kernel/test/learning.db.test.ts` |
| 15 | Private-mailbox entry | `packages/kernel/test/learning.db.test.ts` |
| 16 | **NEW** "From N earlier reviews", Stop (Undo and stop), Settings revoke: audited; browser test in English and Arabic | `apps/api/test/learning-l4.db.test.ts`, `e2e/specs/learning.spec.ts` (both projects when named) |
| 17 | Normalisation | `packages/kernel/test/learning.unit.test.ts` |
| 18 | A log row for each review point | `apps/api/test/review-log.db.test.ts` (`[hook:<kind>]` per kind) |

## 4. W4 items for the main session (not built)

- **W4-1 `company_port_alias` migration.** The plan (question 4 default) grandfathers every `confirmed` alias as a TRUSTED place entry. A trusted entry is one whose "recommended" mark is dropped; the order says each kind is OFF until the Owner switches it on, and `place` is off: grandfathered trusted entries would contradict it. The other choice in the plan (restart them as `learning`) changes what people see on the day (confirmed places stop resolving, quotes in flight change). Technically it is also not a SQL migration: the entry key is an HMAC under the per-company learning secret (code, `LEARNING_KEY`), and an alias has no mode while a place entry is keyed by mode. Needs the owner's choice of: (i) keep the aliases as they are (today's state, REVIEW-LATER 1.3 row), (ii) adopt them as `learning` entries while the alias stays in force, or (iii) restart them. Nothing was changed.
- **W4-2 R14 second-lane pre-fill.** The two review kinds are `price_stops_short` (a partner's price stops short of the destination) and `customer_named_second_leg` [verified `lanes.ts`]. Pre-filling "one lane is enough" would learn whether a rate that stops short is acceptable: that is coverage (forbidden by the order) and decides what the quotation covers. Decision 7 also says a second lane is added by a person after a review. `second_lane` stays log-only (`wired: false`).
- **W4-3 R25 pre-fill ("which lane does this price cover").** Saying a price covers both lanes when it covers one is the "rate that stops short taken as reaching" error (coverage), and assigning a price to a lane decides which price is quoted for that lane (like R12b, which decision 19 made log-only). `quote_lanes` stays log-only.
- **W4-4 Rule 7 (b) and the partner-quote image panel.** Only a partner's rate and total qualify (plan 3.7), so the "confirmed by arithmetic" group would hold only price figures read from an image, and the panel sits on "Review the price". Both price and image numbers are named in the order. Possible owner choice: a "does not add up" flag only (it can only ask for MORE checking), with no "confirmed by arithmetic" group. Test 8 waits with it.
- **W4-5 The plan's literal "a figure may skip the person's confirmation".** Built as grouping only: a figure confirmed by the mail's text is still confirmed by the person's one tick and the step's button (plan 3.8: "Confirm confirms all three groups as a record of what was on screen"). Letting a proved figure pass with no person's act would APPLY an image number; not built.
- **W4-6 "Two readings: check".** A second model read of every image (about USD 0.02 an image, its own cap) is a new model call, a new prompt use and a new recording (plan section 6, L4 row). This round forbids live calls and recordings. Not built.
- **W4-7 "Rate far from this partner's past rates".** A flag on a partner's rate from the median of its past confirmed rates is about price and is learned from history (decision 19; the order). Not built.

## 5. What this round does not change

Send (decision 5, 45), sanctions (22), approvals, visibility (12; the role definitions), what the model reads (no prompt changes; learned entries never go into a prompt; the new proof is computed by code after the reading and is not sent anywhere), price (19). No new table or column (the proof sits in `rfq.image_read_fields`, an existing JSON column, with the same 300-character rule as the evidence beside it), so no migration and no new data-dictionary entry.

Checked against DECISIONS.md: no conflicts in what was built; the conflicts of the unbuilt items are listed as W4-1 to W4-7.


**Note (W3 review, round 3.5):** two phrases above that read as quotes of the order ("a rule about when to ask, not a learned number"; "a proposal shown to the person who owns that setting, never applied by itself") are this round's reasoning, not the owner's words. The owner's order is in the round report. Showing the assignment proposal to the Owner rests on the role definitions (the Owner holds the assignment rules), not on a quote.

## Round 4.0 (8 Dec 2026): the owner rules on W4-4, W4-6 and W4-7

The owner's order, verbatim: "Build rule 7 (b): an image-read number proved by arithmetic inside the same document goes in 'confirmed by arithmetic', with the sum shown. Build the second reading of an image, and the flag 'far from earlier confirmed quotes on this lane'. Both are reading checks on image-read figures only. They flag; they never suggest a figure and never touch the selling price. No grandfathering: no company has data yet. Second-lane and lane-cover stay log only."

- **W4-4 built** as grouping only: `quoteArithmetic` (`packages/vision/src/checks.ts`) for a partner's image price, shown in `ImageFigures.tsx` ("Confirmed by arithmetic (n)", the sum; "Does not add up"); `proveFigureByArithmetic` (`packages/intake/src/read/image-proof.ts`) for the customer's image, shown in `ImageRead.tsx`. W4-5 stands: the one tick confirms every group.
- **W4-6 built:** the second reading (`secondReadingOfQuote`, `secondReadingOfEnquiry`), task `vision-read-second`, prompts `vision-read-quote-second` v1 and `vision-read-enquiry-second` v1, its own cap. Recordings pending (17 by the dry pass of `tools/scripts/record-image-cases.ts`); the eval `vision-second-read` is pending until then.
- **W4-7 built:** "Far from earlier confirmed quotes on this lane" (`earlierConfirmedRates`, `farFrom`, `withImageChecks` in the sourcing view). A flag only: no figure, no advice, never stored, never read by the comparison or the price.
- W4-2 (second lane) and W4-3 (lane cover) stay log only. W4-1 (no grandfathering): nothing to migrate.
- The defaults are in `docs/records/REVIEW-LATER.md` (rows "4.0 learning").
