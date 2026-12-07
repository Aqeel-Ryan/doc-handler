# AFTER-WON.md reconciled with DECISIONS.md (1-57): conflicts, what exists, review hooks, corrected plan

Research only. Nothing was edited and `.env` was not read. Paths are under `/Users/saisrinath/Documents/MarsaSpot`, and `file:line` values are approximate.

I read the plan fully, `DECISIONS.md` (decisions, role definitions, accepted details), `REVIEW-LOG.md`, `REVIEW-LATER.md`, `CHECKS-INVENTORY.md`, `choices.ts`, `DECISIONS-TESTS.md` and `ALERTS-QUIET.md`. I also read the code in `packages/outcome`, the Send route, the approval engine, `rfq_party`, the visibility rules and the Aqeel catalogue.

## 0. Headline findings

1. **The plan mixes ask-once choices with Owner and Admin policy.** Only choices 1 and 2 are real process choices of the plan. Choice 3 (`plain_yes_from_customer`) is a real choice but is not an After Won item. Everything else in the plan's Q-A to Q-K is a fixed rule or Owner/Admin policy. Choice 3 should be wired as a small side item.
2. **Four new alert kinds are not allowed.** The plan adds `protection_reply_in`, `protection_unanswered`, `booking_ready` and `booking_declined`. Decision 37 item 7 and `ALERTS-QUIET.md` allow an alert only when someone is waiting. Reuse `partner_replied`, `chase_exhausted` and `draft_ready`. No new alert is needed.
3. **Decision 38 breaks the plan's flow if it removes edit rights.** With `passed_on_moment = partner_reply`, the RFQ leaves "Mine" before the booking confirmation is sent. "Passed on by me" must therefore stay editable by the same assignee. It is a list scope and a flag, not a reassignment. Today the `passed` scope means something else, lists only open or paused RFQs (`rfqs.controller.ts:227`), and a won RFQ is closed, so it would never appear.
4. **The approval engine does not handle a `protection_skip` request yet.** `approvalState` (`state.ts:44-52`) marks a request "current" and decidable only when its subject is the quotation. `needsOf` returns nothing unless the quotation is a draft. `decideApproval` re-checks terms only for markup and credit. The plan's "reuses the engine, 1.5 days" is too small.
5. **Hand-over lives in `@spot/outcome`, which imports `@spot/quoting`.** The plan has `recordSent` (in quoting) move the leg state, which would be a circular import. Use a port or hook registered by the Send controller, as `OutcomePorts` does in `packages/answers`.
6. **A plain yes already records Won by itself.** `packages/answers/src/service/record.ts:66-72` calls `recordOutcome(... 'won', how 'mail')` as `AUTOMATION`, without reading choice 3 (default `ask_me`). Starting a booking inside that transaction happens with no person present: the legs may be created, and nothing may be drafted or sent.
7. **The customer-never-to-partner exception for the parties block is a new owner ruling.** `no_customer_in_partner_text` is one of the fifteen checks. The plan's "strip the block" exception amends it.
8. **There are no UI screens for the protection pieces yet.** The Admin switches exist only in the API (`settings.controller.ts:56-58`) and the web type (`types.ts:56`); no component renders them. `TeamView.tsx` renders only the Managers switch. There is also no Owner upload screen.

## 1. Conflicts between the plan and decisions

Each row gives the decision, the plan's text or section, what the decision says, and the correction.

### 1.1 Roles and who may do what after Won (decisions 3, 12, 17, role definitions)

| # | Plan text | Decision says | Correction |
|---|---|---|---|
| R1 | §4: "Only the Owner writes (`protection.document`)"; §9: "access (ROLES)". | Owner holds the company protection document (role definitions: "uploaded once, replaced when needed"). No permission by that name exists in `permissions.ts` (`MATRIX` has no `protection.document`). | Add permission `protection.document` (owner yes; coordinator no; manager no; admin no). Add it to the permission matrix test, `access-walk` and the `PERMISSIONS` comment. An Owner who is also a coordinator holds it as Owner; that is fine. Coordinators read the current file only through the Booking card of their own RFQ. |
| R2 | §4/§5A: Admin switch plus "two ticks". | Admin holds "the partner-protection switch and its two cases (new customers; existing customers booked with a new partner)" (role definitions). Switch is off by default (decision 2). | Matches. The columns already exist (migration 0035:66-71, `settings.controller.ts:56-58`, permission `settings.system`). Missing: the Admin UI. The plan lists no Admin screen work beyond "switch and two ticks in the Admin panel": build it in `system/[section]`. The Admin sees no RFQ, so the switch page may say nothing about any RFQ. |
| R3 | §3/§5A: "No: with Managers on and a manager assigned: `skip_pending`...; otherwise the coordinator's reason (10 to 500 characters) is recorded and the leg is `ready`". | Manager approves or declines "a coordinator's choice to skip the partner protection document". Existing engine rule (`approval/context.ts:9`): with no manager, "a coordinator may skip the protection document themselves with a reason (a later round)". "Nobody approves their own work." | Consistent in principle. Corrections: (a) the engine must support a leg subject (see 1.1 note 2); (b) a skip with no manager is allowed by existing rules, but is a protection-policy item. Put it as owner question Q4 with default "allowed with a coded reason, audited, visible to the Owner's reports". (c) Use the engine's `no_manager` result rather than re-implementing "manager removed" in the leg machine. `reconcileApprovals` already cancels and moves requests; the plan's "cancelled when the manager is removed: back to `asking`" should come from that function. |
| R4 | §3: `protection_skip` hash and `subject_id` = leg. | `approval_request.subject_id` comment (`0036_approvals.sql:10`) says the booking leg; `requestApproval` is "the engine call the protection-document screens will use" (`service.ts:45`). | Needs: a leg-terms hash function (`packages/quoting/src/approval/hash.ts` has only `commercialHash`); `approvalState` current/canDecide for non-quote subjects (`state.ts:44-52`); `decideApproval` terms re-check for `protection_skip` (`service.ts:219` handles only markup and credit); `needsOf`/`ensureApprovals` stay quotation-only; the `approvals/ask` controller route extended; an RFQ that is Won (closed) must stay reachable by the manager (`rfq.view_managed`); `isOwnWork` is unchanged. Size 2.5 days, not 1.5. |
| R5 | §8/§9: "the manager's read-only RFQ page shows the Booking card without buttons except the approval". | Manager cannot "edit, send, claim, pass on, price change, customers, partners, settings or mail"; sees only coordinators' RFQs with cost and markup; "Managers do not see unassigned RFQs". | Matches. Add: a manager must not receive the accounts document's partner payables by a download route that skips the manager check. The current `GET handover.pdf|csv` uses `run(.., edit=false)`, so a manager (cost and markup are already visible to them) and the coordinator who passed it on can download. Keep that rule explicitly: downloads need `rfq.view` or `rfq.view_managed`, never Owner or Admin (they see no RFQ: 404). |
| R6 | §9: "coordinator only works the Booking card". | Coordinator (and also-coordinator Owner) works RFQs "own and unassigned". After Won the assignee is unchanged. | Booking-card actions require `mustEdit` (assignee, or any coordinator while unassigned). Acting on an unassigned won RFQ claims it (decision 44d: every review action that writes an answer claims first via `claimIfUnassigned`). The plan does not say this. Add: every booking-card action calls `claimIfUnassigned` first. |
| R7 | §9: "Owner and Admin see no RFQ so no card". | Owner "does not work on RFQs"; decision 47 gives the Owner an export of the company's dataset. | Fine. The dataset export must carry the new tables according to their export class (section 4.3). Their screens still show no RFQ. |
| R8 | §6(f), §5B: decline reasons typed free-text. | Role definitions list "lost reasons" as an Owner report; decision 47 requires coded data. | Use codes, not free text (see D47 below). |

Note 1 (Send route access): the Send route calls `visibleRfq` then `mustEdit` then `can(rfq.send)` (`send.controller.ts:100-120`). A won RFQ is closed, but `prepareSend` has no status check, so Send works on it. A test is needed that the booking confirmation sends from a won RFQ and is refused for a manager, Owner and Admin.

Note 2: the Send route also serves Aqeel's `propose_send` card, so Aqeel can show a card to send a booking draft. The plan's "Aqeel never sends or approves" (§9) is wrong wording; the person still presses the card button (decision 11).

### 1.2 Decision 5 (a person presses Send; Send route)

| # | Plan | Conflict | Correction |
|---|---|---|---|
| S1 | §5B, §3: the booking confirmation is a draft that a person sends through the Send route. | No conflict in principle. The plan does it right: `ready` creates a draft, `recordSent` moves the state. | Keep. |
| S2 | §4: `partner_protection` and `partner_booking` added to `isPartnerKind` (`quotation/templates.ts:10-11`). | `PARTNER_KINDS` is typed `readonly TemplateKind[]` and tied to `TEMPLATE_KINDS`, `ALLOWED_PLACEHOLDERS` and the Owner's template editor (`templates.manage`). | Add the two kinds to `TemplateKind` (so each has a built-in text and a template line) or split the type. Decide whether the Owner may edit these two templates (default: no, fixed text; the Owner's template locks apply otherwise). Add both writers to `apps/api/test/partner-text-writers.ts` (the structural test fails otherwise) and give each a `guard` of `generated` (protection) and `guarded` (booking, because it holds party text). |
| S3 | §9: `recordSent` "moves the leg state". | `recordSent` lives in `packages/quoting/src/send/prepare.ts:153`; outcome imports quoting (circular). | Register an `onSent` hook (port) from the Send controller or the new booking module. The leg-state change runs in the same transaction as `recordSent`. |
| S4 | §4/§9: attachments through `message_file`; `attachmentShaFor` reads it first. | `attachmentShaFor` (`send/hash.ts`) reads only `customer_quote.pdf_sha256`; `prepareSend` builds the attachment only `if (m.kind === 'quotation')` (`prepare.ts:116-119`). The hash covers the attachment sha. | Correct description. This touches `hash.ts`, `prepare.ts`, and the draft view. Add to `CHECKS-INVENTORY` `content_hash` proof a test for the protection attachment. Add the document-replaced guard as its own refusal `document_replaced` (409) with a `[check:...]` test. |
| S5 | §3: "`ready` creates or refreshes a draft only" (made by the system when a reply arrives or at Won). | A draft made by the clock is allowed (chase reminders). But a draft carries the assignee's own footer (decision 36). | For an unassigned RFQ no footer owner exists; the Won-by-mail case can be unassigned. Default: make the draft only when an assignee exists; else the person's first act on the card (claiming) makes it. State this. |
| S6 | Decision 45: one press may send all partner requests, shown together. | Plan does not use it. A two-lane RFQ has several booking drafts and possibly several protection drafts. | Reuse the web "Send all" (`apps/web/lib/send-all.ts`, each draft through the one Send route with its own hash). Not covered by decision 45 as worded ("partner requests"): add to the round report under "not covered by a decision". |
| S7 | §5B: "Booking confirmed" = the person sends via Send. | Decision 42: the mailbox is the user's own; he may send anything from it. Decision 34 says "sent outside MARSA" is recorded only where the add-in exists (not built). | A person who sends the confirmation from their own mail never reaches `confirmed`. Add a person-only action "I sent this myself" (recorded as `how = by_hand`, timeline and audit; no mail is made). Question Q10. |
| S8 | §6(f): reminder drafts to the partner by the chase. | `chaseTick` selects only `m.kind = 'partner_request' AND r.status = 'open' AND r.stage = 'sourcing'`, and `NOT EXISTS partner_reply for the partner` (`chase.ts:30`). `recordOutcome` stops chasing partner requests only (`outcome.ts:44`). | The plan says "extending it to `partner_protection` messages is new code": true, but it is more than extension. A won RFQ is `status won / stage closed`, so a new tick (drafts only) is needed for won RFQs, with its own query on the protection and booking messages, and its own stop. It must be added to the no-auto-send worker job list (`no-auto-send.unit.test.ts` "worker schedules exactly the known jobs"). |

### 1.3 Decision 12 (visibility)

| # | Plan | Conflict | Correction |
|---|---|---|---|
| V1 | §10 test 18: Booking routes 404 for another coordinator, Owner, Admin and another company. | Correct. | Keep; add to `access-walk` fixtures. |
| V2 | Not in plan: "Passed on by me". | `rfqVisibleSql` gives the person who passed an RFQ on read access (`passed_from_id`). Decision 38 changes the meaning of "Passed on by me" (see D38). | The booking card must not reuse `passed_from_id`. |
| V3 | §4: "every coordinator reads the current document". | Decision 12 concerns RFQs only. The company document is not an RFQ. | Fine. Expose the file only through the draft attachment and a metadata line (name, version, who, when) on the Booking card of an RFQ the person may see. No coordinator-wide download route. |

### 1.4 Decisions 13, 33, 42 (stored text; the user's own mail)

| # | Plan | Conflict | Correction |
|---|---|---|---|
| T1 | §4 `booking_leg`: `skip_reason`, `declined_note`, `cutoff_note`, `booking_number`, `vessel_voyage` (typed text) and the partner reply text and files. | Decisions 13 and 33: "Email text stays unstored". Accepted practice: the RFQ's own supporting sentences stay with the RFQ (REVIEW-LATER rows "accepted, decisions 13 and 33"). Typed text a person enters is not mail text. | Allowed: a person-typed field of at most 300 characters that lives with the RFQ, class `never` or `export_opt_in`. Do NOT copy any part of a partner reply into these fields automatically. The partner reply body stays where it is today (`partner_reply.body`, capped). The "documents the partner asked for (typed)" field must be person-typed only. |
| T2 | §5C/§6(e) ops document: "the partner's reply and files named (not embedded)". | Decision 33: stored text rules. | Keep filenames and scan status only; the existing `partner_reply_file` rows. Decision 33 retention on reply FILES (a signed protection PDF kept in object storage) is new: owner question Q12 (default: kept with the RFQ, like quote files). |
| T3 | Risk 4: a reply from another address "lands as 'mail that needs a person'". | That card no longer exists (decisions 13, 30, 40, 41). | Replace by: the mail is a "Partner reply, not linked" (decision 41); the coordinator uses "Link this mail to an RFQ" (`linkPartnerReply`, `inbound.ts` ~586-616). That function accepts only RFQs with `status IN ('open','paused')` and `assignee_id = person` (line ~592): a won RFQ is refused. The link action must also accept a won RFQ in its booking phase and then set `partner_reply.purpose` (see 4.2). Add `purpose` choice to the link action only when the RFQ is in booking phase. |
| T4 | §6(c): the person "pastes the reply" (existing paste route). | Decision 42: the mailbox is the user's own. The paste route is fine. | Keep; `pasteReply` (`replies.ts` ~377) must take a `purpose` so a protection or booking reply is never read for prices. |
| T5 | §5: reply text, partner declines words. | Decision 28 (name shielding, plan only in `NAME-SHIELD.md`) and decision 32 (the model reads only RFQ mail). | The price reader must NOT run on a protection or booking reply (a model call that would see the shipper and consignee names of the booking). That is a data-minimisation point in addition to the plan's "so the price reader is not run". Enforce with a structural test next to `model-call-sites.unit.test.ts`. |
| T6 | §3 states: "reply tick I have read the partner's reply". | Decision 42: "Everything is audited so the record shows what MARSA prepared and what the user wrote himself." | Fine. Audit row `booking.reply_read` (ids and codes only). |

### 1.5 Decision 16 (partner protection document)

| # | Plan | Decision says | Correction |
|---|---|---|---|
| P1 | §5A: Owner upload in "Settings > Partner protection document". | "The Owner uploads the document once for the whole company." | OK. Put the screen in the Owner's `/settings` (not `/policy`): add `apps/web/app/(app)/settings/protection` beside `email-templates`, `learning`, `sanctions`. |
| P2 | §1/§5B: "Only this message shows the shipper's details to a partner." | "A partner sees the shipper's details only in the booking confirmation." | OK, but the plan does not state the converse: no earlier partner text may carry the parties. `partner-text-writers` and `partner-text-no-customer.db.test.ts` must add: a party name placed on the RFQ appears in no partner request, reminder, follow-up, protection message, or colleague mail. Today `rfq_party` is read only in `panel.ts`, `rfq-parties.ts`, `image-rfq.ts`, `sanctions/parties.ts`, `screen.ts` (grep): correct. Add a scan test so a future writer cannot read `rfq_party`. The protection message must carry no party. |
| P3 | §5A: protection message "carries the company name, the partner, and our RFQ reference only". | Optional step before the booking confirmation. | OK. Add: not the route, not the cargo (plan says this). |
| P4 | §3: protection step a leg state machine with 11 states. | "An optional step". | Over-built for an optional step. Simplify to the states: `evaluating` (not stored), `asking`, `protection_drafted`, `protection_sent`, `reply_in`, `ready`, `confirmed`, `booking_declined`, `cancelled`, plus the two side facts `protection_declined` and `skip_pending` as flags. Keep `skip_pending` (approval). |
| P5 | §6(b): new customer if no RFQ of the customer has `booking_confirmed_at`; new partner if no protection reply or confirmed booking. | Admin holds the two cases (role definitions). | Matches the cases. Two corrections: (a) "customer is new" must use the same customer identity rule as visibility: `customer_id` only; an RFQ with no customer counts as new (plan default). (b) Decision 43 ("asked once per RFQ"): the protection answer for the same partner on the same RFQ must carry across a reopen and re-win (generation 2); the plan says "legs are regenerated" and asks again. Carry it when partner and document version are the same (an `rfq_confirmation`-style row of field `protection`, never carried to another partner or RFQ, never by someone else: add to `NEVER_CARRIED`). |
| P6 | §6(f) "Book anyway = skip". | Protection-document policy is "never a choice" (choices.ts header). | OK: it is a person's act plus the approval rules, never a switch. |
| P7 | Q-I: resend to the same partner on later RFQs; Q-J: PDF 10 MB. | Owner and Admin policy. | Not ask-once choices. Q-I is already settled by the Admin's two cases; remove the question or restate it as "Does case 1 (new customer) ask for a known partner?". Default: yes, as the plan says. |
| P8 | §4 `company_document`. | Decision 47 (data kept clean and structured). | Needs dictionary entries, export classes and a table comment (see 4.3). |
| P9 | R22/R23 "protection document, manager approval: not built" (`REVIEW-LOG.md`); LEARNING.md R22 says the choice is "pre-filled". | Protection policy is never a choice and never pre-filled; decision 46 suggested stage applies to learned kinds only. | Hook R22/R23 as log-only. Do not wire `protection_choice` for suggestions (`kinds.ts`, `learnable: false`). |

### 1.6 Decision 18 and the plan's choices

The plan has no ask-once choice list; its Q-A to Q-K are owner questions. Sorting them (a real process choice is safe in every option, inside DECISIONS, and about how a person works):

| Plan item | Real process choice? | Why / where it goes |
|---|---|---|
| Q-A shipper fields | Partly: the extent of the shipper's details is already choice 2 (`shipper_details_in_booking`: `with_contact` / `name_only`, `choices.ts:34-37`). | Required fields (name, country, address) are NOT a choice: they are a readiness check. The plan's "required: shipper name, country, address" contradicts choice 2's `name_only`, which says the partner gets "the shipper's name and nothing else". Correct: name is always required; country, address and contact are shown only under `with_contact` and only when present. Whether missing address blocks Send is owner question Q1. |
| Q-B new customer / new partner | No | Admin's two cases (policy, never a choice). |
| Q-C reply recognition and read tick | No | "the checks of what was read" is on the never-choice list. |
| Q-D what "Booking confirmed" means | No | Product definition. |
| Q-E accounts document shows markup/profit | No | Anything about price and Owner policy are never choices (decision 19). Owner ruling. |
| Q-F ops document has no money | No | Fixed rule. |
| Q-G declines and silence | No | Protection policy. |
| Q-H documents per leg or all legs | Arguable (decision 51: "differs by how a person works") | Recommend a fixed rule (per confirmed leg), not a choice, to keep the card simple (decision 29). |
| Q-I resend | No | Policy (Admin cases). |
| Q-J PDF and size | No | Fixed. |
| Q-K who is alerted | No | Fixed, and no new alert is needed. |
| Choice 1 `passed_on_moment` | Yes, real (decision 38: asked on first use, changed by asking Aqeel, applies to later RFQs only) | Consumer is After Won; see D38. |
| Choice 2 `shipper_details_in_booking` | Yes, real | Consumer is the booking draft. |
| Choice 3 `plain_yes_from_customer` | Yes, real, but not in the plan | See D18-3 below. |
| Choice 4 `partner_deadline_passed` | Yes, but it is the sourcing close, not After Won | Its consumer text says "step 4 (sourcing close)", clashing with choice 1's "step 4 (decision 38)" meaning After Won. Leave it out of 2.3; fix the comment label. |

Further decision-18 points:

- **D18-1** `choices.ts` `asked` has no value for "when a won RFQ first needs it". Choice 1 needs one asked inline on the Booking card (call it `'won'`); choice 2 needs one on the first booking draft (`'booking_draft'`). The union at `choices.ts:23` and the "Where the screen asks it" doc comment must be widened, and the `consumer` strings switched to `'built'` (until then `askable()` is false and the choice cannot be saved).
- **D18-2** Both keys are already in the planner's tool line. `PLANNER_CHOICES` filters only `planner === false`, and the catalogue doc line names all of them. So switching the consumer to `built` needs no prompt change and no new Aqeel tool.
- **D18-3** Choice 3 has a real inconsistency. Its fallback is `ask_me`, but `record.ts:66-72` records Won by itself on a plain yes. Wire `choiceValue` for the RFQ's assignee: `record_won` keeps today's behaviour, `ask_me` writes only the alert and leaves the answer for a person (existing "handled_at NULL" path). An unassigned RFQ uses the fallback (ask). The "asked" moment is the first plain yes for that user. Size 1.5 days. This changes what a person sees (the default flips for everybody: today's silent Won becomes ask-first). Owner question Q8.
- **D18-4** Choice keys and options must not match the `NEVER` regex in `choices.unit.test.ts` (`confirm_read`, `protection`, `check`...). Do not add any choice about the protection step or the reply tick.
- **D39/D51** The My choices page (Aqeel off) and `/account/...` already list all askable choices; no new page.

### 1.7 Decision 19 (no price advice)

- The accounts document shows the customer's sell price and each partner's payable. These are facts, not advice. Not a conflict.
- A rate that expired before the booking is a fact: show "the partner's rate was valid until <date>" on the Booking card as a plain warning, never a block, never advice. Add to "Not a check (no block)" in `CHECKS-INVENTORY.md`.
- `handoverFacts` prints `Terms` as `JSON.stringify(terms)` (`handover.ts:104`). Replace with the existing `termsLine` words so no internal structure leaks and so decisions 54 (no credit uplift) and 55 (terms picked by the coordinator; none pre-selected) are shown as stated: "Payment terms: not stated" when none.
- Decision 56 (validity defaults to the partner's validity): the documents print the quotation's `valid_until` as stored; no change.
- The learned-entry rule (`KIND_RULES`) already forbids pre-filling anything priced. The plan adds none.

### 1.8 Decision 28 (name shielding)

The plan reads no mail with a model, so no shielding work is needed in 2.3. Two guards: (a) the price reader must not run on protection or booking replies (T5); (b) if name shielding (batch 3) is built later, party names in the booking text are the customer's third parties, not "customer names", but the rule applies to anything sent to a model; the plan sends none. Record this as "Checked: no model call added".

### 1.9 Decision 38 ("Passed on by me")

| # | Plan | Decision says | Correction |
|---|---|---|---|
| H1 | §8, §9: the plan does not mention decision 38. It records "booking confirmed" and nothing moves an RFQ to a list. | "'Passed on by me' is the list of a user's own RFQs after hand-over. An RFQ moves there at the moment the user chose: after the partner's reply, or after sending the booking confirmation (ask-once choice 1)... a change applies to later RFQs only. (Replaces the earlier meaning, an RFQ handed to another coordinator, which is removed when step 4 is built.)" | Add to 2.3: (a) store the user's choice at Won, so a later change does not move an RFQ already won: `rfq.handover_moment` (enum copy of the choice taken at Won), and `rfq.passed_on_at` (set at the chosen moment); (b) the list scope `passed` becomes `assignee_id = me AND passed_on_at IS NOT NULL`, includes won (closed) RFQs, and `mine` excludes them; (c) remove the old meaning: the old `passed_from_id` read-only visibility and `scope=passed` at `rfqs.controller.ts:216-227`, the web label in `RfqFilters.tsx`, `Specimen.tsx`, `ar-strings.ts` ("Passed on by me"), e2e `visibility.spec.ts` and `board.spec.ts`, and the "Accepted details" line, which says it is superseded. Keep the coordinator-to-coordinator "pass on" action (decision 17 text: "coordinators pass on their own RFQs"); only the board scope changes meaning. (d) `passed_from_id` read access in `rfqVisibleSql`/`isOwnWork` stays for pass-on. |
| H2 | n/a | "after the partner's reply": which reply? | Ambiguous. Choice 1's option text says the RFQ "moves as soon as the partner has answered" and option 2 "stays with you until the booking confirmation is sent". For option 2 to be a later moment than option 1, the reply must come before the confirmation: most plausibly the partner's reply to the protection document, or, with no protection step, the partner's reply to the rate request. Owner ruling Q2. Default: the partner's reply on the booking path (to the protection document, else to the rate request already on record). |
| H3 | n/a | Won RFQs closed. | A passed-on RFQ must stay editable by the same assignee, or the confirmation could not be sent after it moved (choice 1 = partner_reply). It is a flag, not a reassignment. State this in the plan. |
| H4 | n/a | The scope list shows only `open` or `paused` RFQs (`rfqs.controller.ts:222`). | Add `won` to the statuses for the `passed` scope; limit the list for size (default last 90 days, newest first). |

### 1.10 Decisions 43 and 44 (never ask twice)

What the booking step must not re-ask:

| Item | Where it is confirmed already | Rule for 2.3 |
|---|---|---|
| Shipper, consignee, notify names and countries | Stated at intake or typed on the RFQ page: `rfq_party` (source `mail` or `person`), `setRfqParties` writes review kind `parties` (R30). `PartyFields` UI has name and country only; no address, no contact. | Booking card shows them prefilled. A party with source `person`, or confirmed by one click "Looks right", is **confirmed** and never asked again on this RFQ. A party with source `mail` (name only) is asked once with the fields to complete. Today `parties` maps to `sanctions_decision` in `FIELD_OF_REVIEW_KIND` (`confirmations.ts:139`), so the dependency map has no party field: add a field `parties` (kind `confirmation`, depends on nothing), plus a test that `rfq_confirmation` rows for it carry across a reopen and re-win and are invalidated by an edit of the party. Sanctions decisions about a party stay "never carried". |
| Customer, contact | Confirmed in "Check the request" | Not re-asked. The "Use the customer's name" shortcut copies a name already confirmed. |
| Places, cargo, Incoterm | Confirmed in Check the request | Booking text reads them; never re-asked. |
| Protection yes/no for the same partner on the same RFQ | Asked at Won | Carried across reopen and re-win (see P5). |
| Reply-read tick | Person's tick | Once per reply; not again after a reopen. |
| Coverage, option chosen, markup | Earlier screens | Not shown for confirmation again. |
| Decision 44e "Same as RFQ-n" | `copyFromRfq` copies places, mode and equipment, goods, weight, volume, pieces, DG/reefer/OOG flags and Incoterm; it does NOT copy parties (REVIEW-LATER row "44e copies..."). | A repeat order forces re-typing the shipper and consignee. Extend the copy to confirmed parties (source `person` only) and say so in the "Same as" result line, plus Undo. Owner question Q6. |
| Decision 44a (two independent sources) | Not applicable to parties | A party read from the customer's mail and also typed on a partner's booking reply is not matched; keep it a person step. |
| Decision 44b (customer's answer to a question MARSA drafted) | An answer to "who is the consignee?" is a possible later extension | Not built in 2.3; log as not covered. |

### 1.11 Decision 45

See S6: "Send all" for booking drafts and protection drafts. Not covered as worded ("partner requests").

### 1.12 Decision 47 (outcome and reason codes; data)

| # | Plan | Correction |
|---|---|---|
| D1 | `booking_leg.skip_reason text`, `declined_note text` (free text). | Codes plus an optional short note. New lists (generated from ONE list in `packages/db/src/code-lists.ts`, as `OUTCOME_REASONS`, `DECLINE_REASONS`, `PARTNER_QUOTE_REASONS` are): `ref_protection_skip_reason` (e.g. `partner_known_in_practice`, `customer_requested`, `urgent`, `other`), `ref_protection_decline_reason` (e.g. `terms_not_accepted`, `not_authorised`, `no_reply_given`, `other`). Reuse `ref_decline_reason` for a partner declining the booking (`no_capacity`, `route_not_served`, `cargo_not_accepted`, `no_reason_given`, `other`): the same code the rate reply already uses. A note field is `varchar(300)`, class `never`. The coded state keeps the Owner's future "lost reasons"-type reports clean. |
| D2 | `booking_leg.state` text. | CHECK-constrained values (the export gate requires every `export` text column to be a code or enum). |
| D3 | A partner declines the booking. | On decline, label the won partner quote `withdrawn` / `partner_withdrew` (existing code in `PARTNER_QUOTE_REASONS`, set by `replies.ts` when a partner pulls back a quote). `reopenPartnerQuotes` keeps `withdrawn` on reopen (migration 0054). The plan does not mention this. The RFQ's `rfq_outcome` stays `won` until a person reopens; the reopen's `rfq_outcome.reopened_*` history stays as it is. |
| D4 | `rfq.booking_confirmed_at`, `booking_number`, `vessel_voyage`, `sailing_date`, `cutoff_note`. | Typed text is class `never` (or `export_opt_in` for booking number; owner ruling Q14 on whether a booking number leaves the company's own dataset). Dates are class `export`. The dictionary test requires a description for every new column and the COMMENT migration generated by `tools/scripts/gen-dictionary-sql.ts`. |
| D5 | Plan lists new tables, new `rfq_message.kind` values, `partner_reply.purpose`, `rfq_party` columns, `message_file`, `company_document`. | Each must get: `descriptions.json` entry, `export-classes.json` class (`export`, `export_pseudonym`, `export_opt_in`, `never`), a `COMMENT ON` in the migration, a row in `migrations-locked.unit.test.ts`, RLS via `app_enable_tenant_rls`, and no `DELETE` for `spot_app` on `booking_leg`, `company_document`, `message_file`. |
| D6 | "history shows which file was in force". | Good. Add `provenance`: the actor, the model task (none) and `how` of each leg act, as `rfq_field_source` does for RFQ fields. Not needed for legs: the timeline plus audit suffice; say so. |
| D7 | Outcome on Won. | `recordOutcome` writes `rfq_outcome` with no reason for won: unchanged. A won RFQ whose leg later fails is not re-outcomed. |

### 1.13 Decision 53 (revised quotation)

The plan describes "the sent quotation" as one row. After a revision there are several versions of one RFQ; older ones are `superseded` and the new one goes through price review and Send again.

- `recordOutcome` already picks the latest `sent` version and allows a named earlier version (`outcome.ts:70-75`). The plan's `booking_leg` has `partner_quote_id` but no quotation id or version. Add `customer_quote_id` and `quote_version` to the leg so the documents and the booking text name the accepted version, and so a customer who accepts v1 after v2 went out is recorded against v1. Won, lost and expired are recorded against the latest sent version (decision 53 as stated for this round); `closePartnerQuotes` is unchanged.
- A revision after Won requires a reopen (amendments apply only to open RFQs: `record.ts:67`, `applyAmendment`). Reopen cancels legs (plan); sent booking mails stay. After a re-win on a revised quotation the partner quotes may differ: the booking text must show the partner rate of the NEW accepted quote. Carry protection answers only for the same partner and document version (P5).
- The ops and accounts documents list "Quotation version" and, in a plain line, "earlier versions: replaced". Decision 53: "The old one stays on record marked as replaced."

### 1.14 Decisions 54, 55, 56, 57

- 54 (markup never moves for credit), 56 (validity defaults to the partner's) and 57 ("Lowest price") touch quoting and compare, not After Won. The only After Won effect is the accounts document: print the stored `valid_until` and `sell_amount`, and never recompute a markup from credit (`markupResult` in `handover.ts:68` uses the stored cost and margin: unaffected).
- 55: print the quotation's payment terms exactly as picked, or "Not stated".

### 1.15 Decisions 2, 6, 8, 29, 52 and others

- **Decision 2** (optional features are switches, off by default): the protection switch is off by default and the whole Booking card hides the protection part when off. State this in the UI plan.
- **Decision 8/29** (simple, step by step; one obvious next step): the plan's Booking card shows up to 11 states and 8 UI steps. Show one question or one next button at a time (`nextStep` in `packages/intake/src/inbox/todo.ts`), and add booking reasons to "To do" only for work that waits on the person (the question, the reply to read, the details needed, a draft to send).
- **Decision 52** (Arabic: the screen option and Arabic from images; everything else English first): the plan says "All text in English and Arabic". Correct: screen strings get a first plain Arabic translation (parity test), the mail texts to partners are English first; the partner's own saved language `freight_partner.language` (en/ar) selects the existing generated text only if a built-in Arabic exists. Default: English text for these two kinds in 2.3 and write it in REVIEW-LATER (as round 1.5 did for the colleague mail).
- **Decision 9** native review waits (END-CHECKLIST).
- **Decision 10** (manual steps wait until the end): the Owner's act of uploading the real protection document is a manual step; add it to `docs/END-CHECKLIST.md`. Also the Owner must supply a legal text; Spot reads none (plan risk 6).
- **Decision 22** (sanctions): the existing sanctions guard runs at Send for every kind (`prepare.ts` `sanctionsGuard`). Parties are screened with the RFQ. The plan relies on this: keep. The booking confirmation is a message of a party with an uncleared match = blocked; test it for the new kind.
- **Decision 24/11 Aqeel**: no new Aqeel tools (section 5).

### 1.16 Smaller factual corrections to the plan

- §1 says "Partner replies... [verified migration 0007]": correct. `chase.ts` pattern: correct, but see S8.
- §4 says "`alert.kind`: `protection_reply_in`... " and `timeline kinds: booking.*`: the timeline kind is free text and is classed in `apps/web/lib/rfq.ts` (timeline words, with Arabic); new kinds need strings. The audit action prefixes need `AUDIT_AREAS` lines (`booking.`, `protection.`, `company_document.`): `audit-area.unit.test.ts` fails otherwise (default is "none"). `handover.` is already `business`; the audit action names for the new documents must stay under `handover.` (e.g. `handover.operations`, `handover.accounts`) and `reopenRfq` must keep reading `kind = 'handover.sheet'` plus the new two (the plan says so).
- §9: `OutcomeState.handoverAvailable` is at `outcome.ts:187/206`; the web uses it at `Outcome.tsx:62`; `apps/web/lib/outcome.ts:11`. e2e `outcome.spec.ts` and `journeys.spec.ts` (5 hits) mention hand-over; both change.
- §4: `message_file`, `company_document`, `booking_leg` need tenant RLS and the `migrations-tenant-data` test.
- §12 risk 1: `components.legs` is read only in `handover.ts` (plan says so); `laneLabel` is the reader.
- Round naming: the plan says "ROLES items 1 to 3 and 6 first" and "assumes ROLES items exist". They exist (migrations 0035, 0036; approval engine; permissions). Confirmed by code.

## 2. What already exists in code, per plan item (and what is missing)

| Plan item | Exists today | Missing |
|---|---|---|
| Won records the outcome | `recordOutcome` `packages/outcome/src/service/outcome.ts:50-103` (won branch 70-83, rfq update 89-92, outcome row 94-96, timeline 99, audit 100, review `outcome` 101). Also reachable by Aqeel card `@ViaAqeel('outcome')` (`outcome.controller.ts:46`), by auto from a plain yes (`answers/src/service/record.ts:66-72`, actor `AUTOMATION`). | `startBooking` hook, leg creation, `passed_on` snapshot. |
| Won sends nothing | True | Unchanged (must stay true). |
| Hand-over sheet | `handover.ts` (`handoverSheet` 39-83, `handoverFacts` 88-107 incl. the five money figures 103, `handoverCsv` 110, `handoverHtml` 120, `handoverPdf` 130, `noteHandover` 133; won-only check line 45); routes `GET rfqs/:id/handover.pdf|csv` (`outcome.controller.ts` ~60-90); UI `Outcome.tsx:62-66`; reopen note reads `kind = 'handover.sheet'` (`outcome.ts:161`). | Split into operations and accounts documents; `Terms` as words; per-leg availability; money rules. |
| Reopen | `reopenRfq` 154-178 | Cancel legs, clear `booking_confirmed_at`, `passed_on_at`. |
| Protection switches (Admin) | Columns `company_setting.partner_protection_enabled`, `protection_case_new_customer`, `protection_case_new_partner` (migration 0035:66-71); API `PATCH /settings/system` fields (`settings.controller.ts:56-58`, read at line 86); permission `settings.system` (`permissions.ts:49`); web type `types.ts:56`; Arabic strings. | The Admin UI (only the Managers switch exists in `TeamView.tsx`); a read-only note for coordinators. |
| Protection document store | None (no `company_document`, no upload). `ObjectStore` and `MalwareScanner` exist in `packages/storage/src` (`object-store.ts`, `malware.ts`) and partner reply files already use them. | Table, upload, replace, versions, Owner screen, permission `protection.document`. |
| Skip approval | Engine tables and functions: `approval_request` (0036, kind includes `protection_skip`, subject = leg), `requestApproval` (`approval/service.ts:46-73`), `decideApproval` (`service.ts:206-230`), `reconcileApprovals`, `cancelWhere`, alerts, `approvalState`, web `approval.ts` strings for `protection_skip`, Arabic strings, access-walk fixture row (`access-walk.db.test.ts:379`). | Leg subject support in `approvalState`/`decideApproval`/`approvals/ask`, a leg hash, UI, and a stop on closed RFQs. |
| Partner kinds, no-customer guard | `PARTNER_KINDS` (`templates.ts:9`), `isPartnerKind` (line 11), `assertNoCustomer` and `findForbidden` (`customer-guard.ts`), `prepareSend` checks it at write and send (`prepare.ts:53-72`), writer registry `partner-text-writers.ts`. | Two new kinds; the structural exception for the parties block. |
| Attachments in Send | Quotation PDF only: `attachmentShaFor` (`send/hash.ts`), `prepare.ts:116-119`, `recordSent` for quotation `prepare.ts:160`. | `message_file`, generalised attachment, document-replaced guard. |
| Parties | `rfq_party` (0025: name, country, address_text, source), `setRfqParties` (`sanctions/src/service/parties.ts`, screens, audit, timeline, review `parties`), API `PUT /rfqs/:id/parties`, UI `RfqParties.tsx` (name and country only), image confirm path writes parties. | `contact_name`, `phone`, `email` columns; an address field in the UI; confirm-once for parties; copy in "Same as". |
| Partner reply recording | `partner_reply` (0007: `request_id`, source `mail` or `pasted`), `partner_reply_file`, `recordPartnerReply`, `pasteReply` (`replies.ts` ~369-380), `linkPartnerReply` (`inbound.ts` ~586-616, open/paused RFQs only, assignee only). | `purpose` column and the branch that skips the price reader; link for won RFQs. |
| Chase | `chaseTick` (`chase.ts:20`) for open sourcing RFQs only; `chase_stopped_at`. | A won-RFQ reminder pass for protection and booking messages. |
| Booking mail text | None in Spot. Plan section 2 describes the old export only. `docs/DRIFT-AUDIT.md` row 12: "no code found". | All of it. |
| Booking confirmed state | None (grep "booking" in packages returns only unrelated reader code and the choices text). | `booking_leg`, state machine, `rfq.booking_confirmed_at`. |
| Ask-once choice 1 and 2 | Defined in `choices.ts:30-37`, consumer `later`, so `askable()` is false (`choices.ts:75`); the choices API (`choices.controller.ts`), `cards.ts:50` refuse them; Aqeel tool line already names them (`catalogue.ts:~53`); "My choices" lists only askable ones. | Flip `consumer` to `built` when code reads them; widen `asked`; read with `choiceValue`. |
| Choice 3 | Defined `choices.ts:38-41`; the reader (`answers/src/read`) sets `plainYes`; `record.ts` records Won on a plain yes without reading the choice. | Read `choiceValue` for the assignee. |
| "Passed on by me" | Old meaning only: list scope `passed` = `r.passed_from_id = me AND assignee_id IS NOT NULL`, open/paused only (`rfqs.controller.ts:216-227`); label in `RfqFilters.tsx`; `pass-on` action `intake/service/rfq.ts:137-140` (review `assignment`/`pass_on`); read access via `passed_from_id` in `visibility.ts`. | New meaning (decision 38), the moment, `passed_on_at`. |
| Alerts | Existing: `partner_replied`, `chase_exhausted`, `draft_ready`, `approval_*` (see `ALERTS-QUIET.md`). | None (reuse; see 4.1). |
| Review log hooks | `outcome` hooks in `recordOutcome` (line 101), `pauseRfq`, `resumeRfq`, `reopenRfq`; `parties` hook in `setRfqParties`; `send` hook in `recordSent` (R24); `partner_reply_link` in `linkPartnerReply`. | `protection_choice`, `booking` kinds (section 3). |
| Learning R22/R23 | "not built" in `REVIEW-LOG.md`; LEARNING.md R22 planned. | Log-only hooks. |
| Dictionary and exports | Classes in `packages/db/dictionary/export-classes.json`; `dictionary.db.test.ts`; export gate. | New tables. |
| Aqeel | 26 tools; relevant: `propose_outcome` (won|lost), `propose_send`, `propose_pass_on`, `list_my_choices`, `propose_choice_change` (enum of all choice keys). `ui-names.ts:168-169` names the two hand-over buttons; `guides` per screen. | Guide text; new screen names in `ui-names.ts` if the guide test requires them. |

## 3. The plan's review points and the review-log kinds needed

Rules to keep (from `REVIEW-LOG.md`): one row per review, written by the service function that does the person's act, in the same transaction; only a person (`user:<uuid>`) is logged; strings cut to 300; never mail that is not an RFQ (decision 13); never an ask-once choice (decision 18); price points are logged only (decision 19). `FIELD_OF_REVIEW_KIND` in `confirmations.ts:139` must list every new kind or the build fails.

| Review point | Add kind `REVIEW_KINDS` (`kernel/src/review-log.ts:13`) | Service function to hook | Field values | System answer / person answer | Learnable? |
|---|---|---|---|---|---|
| R22 protection choice (Yes/No) | `protection_choice` | `answerProtection` (new, `packages/outcome/src/service/booking.ts`) | `send_document`, `skip` | system: the cases that applied (codes); person: yes/no | No: `KIND_RULES` `learnable: false`; protection policy is never a choice; also add to `NEVER_CARRIED` |
| R23 manager approval of the skip | none new | already logged? the approval engine has no `review_log` write (REVIEW-LOG: "R22, R23: not built") | | | Log-only. If wanted, hook `decideApproval` with kind `approval` field `protection_skip`: ask the owner (Q16). Decision 15's list names approvals as always-a-person. |
| R24 send of a protection or booking message | existing `send` | `recordSent` (`prepare.ts:153`) | message kind | | No |
| Parties confirmed on the booking card | existing `parties` | `setRfqParties` (already hooked, R30); the new "Looks right" one-click calls a new `confirmParties` that writes a `parties` row with field `confirm` | `consignee`, `shipper`, `notify`, `confirm` | | No (log only: a wrong party is a wrong screening) |
| Reply read | `booking` | `markReplyRead` (new) | `reply_read` | | No |
| Partner declined the document | `booking` | `recordProtectionDeclined` (new) | `document_declined` | person answer: reason code | No |
| Partner declined the booking | `booking` | `recordBookingDeclined` (new) | `booking_declined` | reason code | No |
| Booking details typed (number, vessel, sailing) | none | `saveBookingDetails` | | | No log (typed facts, not a review). Say so explicitly. |
| "I sent it myself" (S7) | `booking` | `markBookingSentByHand` | `sent_by_hand` | | No |
| Won (existing) | existing `outcome` | `recordOutcome` | | | No |
| Passed on (decision 38 move) | none (the moment is a system event) | the move itself is not a review. The ask-once answer is not logged (decision 18). | | | n/a |
| Link a protection or booking reply (decision 41) | existing `partner_reply_link` | `linkPartnerReply` | `linked`, `not_for_us`, `undo` | add `purpose` as `personAnswer` detail | No |
| Choice 3 effect | none | recorded as the existing `outcome` row when the person records Won | | | n/a |

Also required by the existing structure: update `docs/records/REVIEW-LOG.md` hooks table (and the test `[hook:<kind>]` naming in `apps/api/test/review-log.db.test.ts`); add `booking` and `protection_choice` to `REVIEW_KINDS` and to the dependency map (`FIELD_OF_REVIEW_KIND`: `protection_choice: 'protection'` (new field), `booking: null`).

## 4. Proposed corrected plan: round 2.3

### 4.0 Scope and principles

- Booking drafts and protection drafts are drafts made by Spot and sent by a person through the one Send route. No send by the worker or by Aqeel's own action.
- No new alert kind. No new Aqeel tool. No model call. No change to any prompt.
- "Booking confirmed" means "a person sent the confirmation (or recorded having sent it)". Say so on the card.
- Order below builds the pure and data parts first, the UI last.

### 4.1 Build list, in order, with sizes (one developer, days, including tests)

| # | Work | Size | Days |
|---|---|---|---|
| 0 | Owner rulings Q1-Q18 (below); write the amendment lines into `DECISIONS.md` (the owner does it); update `CHECKS-INVENTORY.md`, `DECISIONS-TESTS.md` row 16 and 38 headers | S | 0.5 |
| 1 | Migration 0062 (next after 0061): new tables and columns (4.3), code lists, dictionary comments, export classes, pins | M | 2 |
| 2 | Permission `protection.document` plus access-walk and matrix tests; audit-area lines `booking.`, `protection.`, `company_document.` | S | 0.5 |
| 3 | Company protection document: upload (PDF, scan, 10 MB), versions, replace; Owner screen `/settings/protection`; Admin UI for the switch and two cases (new `system/[section]` card); read-only "current document" line for coordinators | M | 3 |
| 4 | Parties: `rfq_party` contact fields; address and contact in `RfqParties.tsx` and the new-RFQ form; `parties` as a confirmable field in `DEPENDENCY_MAP` (confirm-once, carried across reopen); "Same as RFQ-n" copies confirmed parties; "Use the customer's name" | M | 3 |
| 5 | Booking core (`packages/outcome/src/service/booking.ts`): `booking_leg` creation from the accepted quote (`customer_quote_id`, `quote_version`, `partner_quote_id`, `lane_ids`), case evaluation (frozen), state machine, `startBooking` called from `recordOutcome` (won branch, also for `how: mail` by the system), `reopenRfq` cancel and clear, `onSent` port, `rfq.booking_confirmed_at`, `passed_on_at` and `handover_moment` | L | 4.5 |
| 6 | Protection message: kinds `partner_protection` and `partner_booking` in `TemplateKind`, built-in English text, `message_file` and attachment in `prepareSend`, document-replaced guard, writer registry entries, no-auto-send test additions, CHECKS-INVENTORY row `protection_document_current` | M | 3.5 |
| 7 | Reply handling: `partner_reply.purpose`, no price read on protection/booking replies (structural test), `linkPartnerReply` for won RFQs with a purpose, `pasteReply` purpose, reply-read tick, decline records (coded), reminder drafts for won RFQs (new tick, drafts only), reuse of `partner_replied`/`chase_exhausted`/`draft_ready` alerts | M | 3.5 |
| 8 | Skip and approval: leg hash, `approvalState`/`decideApproval`/`approvals/ask` for `protection_skip`, `reconcileApprovals` cases, coded skip reason; manager read-only card | M | 2.5 |
| 9 | Booking confirmation draft: text builder (partner's own rate, carrier, departure; route, equipment, cargo; parties block under choice 2), readiness guards (shipper and consignee name, plus what Q1 says), structural exception in `assertNoCustomer` for the Spot-rendered block (subject to Q3), the `[check:...]` tests, "I sent it myself" | M | 3.5 |
| 10 | Choices: choice 1 and 2 `consumer: built`, widen `asked`, read by `choiceValue`; choice 3 wired in `record.ts` (side item, Q8); "Passed on by me" new meaning (scope, flag, old meaning removed), `/my choices` text | M | 3.5 |
| 11 | Hand-over split: operations and accounts documents, PDF and CSV from one fact list each, `Terms` in words, per-leg availability, download routes `handover/operations.pdf|csv`, `handover/accounts.pdf|csv`, logs; keep old routes answering 404 | M | 2.5 |
| 12 | Review-log hooks and dictionary of review kinds (section 3), REVIEW-LOG.md table | S | 1 |
| 13 | UI: Booking card (replaces `handover-links` in `Outcome.tsx`), one question at a time, "To do" reasons and next step, board/inbox row chip (`Booking`), timeline words, English first with first-translation Arabic strings, parity test | L | 4.5 |
| 14 | Guides (see Aqeel part): write `docs/guides/booking.md` and edit `outcome.md`, `rfq-page.md`, `choices.md`, `approvals.md`, `settings.md`, `system.md`; or exempt (default) | S | 0.5 |
| 15 | Tests and e2e: DB tests (section 4.6), access walk, `no-auto-send`, writers, e2e specs | M | 3.5 |
| | **Total** | | **≈ 43.5** (plan said 27.5) |

If the owner wants the 27.5-day scope, cut: item 10's choice 3 (1.5), item 4's "Same as" copy (0.5), item 7's won-RFQ reminder tick (1.5), items 13's board chip (0.5). Defaults are listed in 4.5.

### 4.2 Data: schema changes (migration 0062; dictionary class for each)

Dictionary classes: `export`, `export_pseudonym`, `export_opt_in`, `never` (`export-classes.json`). Every column needs a description and a class; every `export` text column must be a code or enum or an actor.

1. **`company_setting`**: no change (columns exist).
2. **`company_document`** (new): `id`, `tenant_id`, `kind` CHECK `partner_protection`, `version int`, `filename varchar(200)`, `mime` CHECK `application/pdf`, `bytes int`, `sha256 char(64)`, `object_key`, `uploaded_by uuid`, `uploaded_at`, `replaced_at`, `replaced_by`. Unique partial index (tenant, kind) WHERE `replaced_at IS NULL`. No DELETE grant. Classes: `id`, `kind`, `version`, `mime`, `bytes`, `uploaded_at`, `replaced_at`: `export`; `uploaded_by`, `replaced_by`: `export` (actor); `filename`: `export_opt_in` (Owner-typed words); `sha256`: `export`; `object_key`: `never`.
3. **`booking_leg`** (new): `id`, `tenant_id`, `rfq_id`, `generation int`, `partner_id`, `lane_ids uuid[]`, `customer_quote_id`, `quote_version int`, `partner_quote_id`, `state` CHECK (enumerated), `cases text[]` CHECK (subset of `new_customer`, `new_partner`), `protection_answer` CHECK (`yes`,`no`), `answered_by`, `answered_at`, `skip_reason_code` FK `ref_protection_skip_reason`, `skip_note varchar(300)`, `skip_approval_id`, `protection_message_id`, `protection_document_id`, `reply_id`, `reply_read_by`, `reply_read_at`, `protection_decline_code` FK `ref_protection_decline_reason`, `booking_decline_code` FK `ref_decline_reason`, `confirmation_message_id`, `confirmed_at`, `confirmed_by`, `confirmed_how` CHECK (`sent`,`by_hand`), `booking_number varchar(60)`, `vessel_voyage varchar(120)`, `sailing_date date`, `cutoff_note varchar(300)`, `created_at`, `updated_at`. Unique `(rfq_id, generation, partner_id)`. RLS; no DELETE. Classes: ids, states, codes, dates, actors: `export`; `skip_note`, `cutoff_note`: `never`; `booking_number`, `vessel_voyage`: `export_opt_in` (default ruling Q14).
4. **`message_file`** (new): `message_id`, `company_document_id`, `filename`, `sha256`. Classes: ids and sha `export`; filename `export_opt_in`. No DELETE.
5. **`rfq`**: `booking_confirmed_at timestamptz`, `passed_on_at timestamptz`, `handover_moment text` CHECK (`partner_reply`,`confirmation_sent`). `export`.
6. **`rfq_message.kind`** CHECK widened to add `partner_protection`, `partner_booking` (as 0059 widened for `colleague_question`), plus `leg_id uuid` (`export`).
7. **`partner_reply.purpose text DEFAULT 'quote'`** CHECK in (`quote`,`protection`,`booking`), class `export`.
8. **`rfq_party`**: `contact_name varchar(120)`, `phone varchar(40)`, `email varchar(200)`: class `never` (personal; the dictionary tags personal data) or `export_opt_in`; default `never`. Add `confirmed_at`, `confirmed_by` if the party confirm is stored on the row instead of `rfq_confirmation` (default: in `rfq_confirmation`, field `parties`; no column).
9. **Code lists** (generated from `packages/db/src/code-lists.ts`): `ref_protection_skip_reason`, `ref_protection_decline_reason`. `ref_decline_reason` reused.
10. **Alert and timeline kinds**: no alert kind added. Timeline kinds are text (`booking.cases`, `booking.protection_asked`, `booking.protection_yes`, `booking.protection_skipped`, `booking.protection_sent`, `booking.reply_in`, `booking.reply_read`, `booking.confirmed`, `booking.declined`, `booking.rfq_confirmed`); add words and Arabic in `apps/web/lib/rfq.ts` and `ar-strings.ts`. Audit actions use the `booking.` and `protection.` prefixes; add to `AUDIT_AREAS`: `business`.
11. **Generate**: `COMMENT ON` for every new column; `descriptions.json`; `export-classes.json`; pin 0062 in `migrations-locked.unit.test.ts`.

Do not edit applied migrations. If another round takes 0062, rename the newer one and re-pin.

### 4.3 Routes (all on `rfqs/:id`, all `run(... edit)` so visibility and `mustEdit` apply; none sends mail)

- `GET booking`: the card state (legs, cases, parties readiness, document name and version, approval state). Manager: read-only.
- `POST booking/legs/:leg/protection` `{answer: 'yes'|'no', reasonCode?, note?}`: yes drafts `partner_protection` (document attached); no: with manager `requestApproval` kind `protection_skip`, else records the coded reason (Q4).
- `POST booking/legs/:leg/reply-read`; `POST booking/legs/:leg/protection-declined` `{code}`; `POST booking/legs/:leg/booking-declined` `{code}`; `POST booking/legs/:leg/details` (booking number, vessel and voyage, sailing date, cut-offs, typed); `POST booking/legs/:leg/sent-by-hand`; `POST booking/legs/:leg/refresh-draft` (document replaced).
- `POST booking/parties/confirm`: "Looks right" for shipper, consignee, notify.
- `GET handover/operations.pdf|csv`, `GET handover/accounts.pdf|csv` (replace the two old routes, which answer 404).
- Owner: `GET|POST /settings/protection-document` (upload, replace; permission `protection.document`; 403 for others; 404 not applicable).
- Existing routes reused: `POST rfqs/:id/messages/:mid/send` (the one Send route), `PATCH .../messages/:mid` (edit; `to` fixed to the partner's addresses as for other partner kinds), `PUT parties`, `POST outcome`, `POST reopen`, `POST approvals/ask`, the paste route (with `purpose`), the inbox link action.
- `PUT /me/choices/passed_on_moment` and `shipper_details_in_booking` (existing choices routes; become askable).

### 4.4 Screens

1. **Booking card** on the RFQ page, below Outcome (replaces `handover-links`): one block per leg, one question or one button at a time; protection part hidden when the switch is off or no case applies.
2. **Inline asks** on the card: choice 1 (at Won), choice 2 (at the first booking draft).
3. **Parties form** (address, contact; "Looks right"; "Use the customer's name" under the structural rule).
4. **Draft view** for protection and booking drafts: shows the attached file name and version, the party block, "A newer version of the document exists" with the refresh button.
5. **Owner**: `/settings/protection` (upload, replace, history of versions).
6. **Admin**: protection switch and two cases card in `system/[section]`.
7. **Manager**: approvals card (existing component) extended to show the leg.
8. **Documents**: four links when the legs allow.
9. **Lists**: "Passed on by me" scope (new meaning); a "Booking" state chip on the inbox row and board (quiet); "To do" reasons for the person's own waiting work only.
10. **My choices page** (Aqeel off): shows choices 1 and 2 once asked. `/account/...` unchanged.

### 4.5 Questions that need an owner ruling, each with a proposed default

| Q | Question | Default |
|---|---|---|
| Q1 | Which party fields are required before the booking confirmation can be sent? Choice 2 says `name_only` gives the partner the name and nothing else. | Required: shipper name and consignee name. Country, address and contact are added to the text only under `with_contact` and only when present; a missing address warns, never blocks. Notify optional. |
| Q2 | Decision 38, option "after the partner's reply": which reply? | The partner's reply on the booking path: to the protection document, else the reply to the rate request on record. |
| Q3 | May the customer's name appear to the partner in the booking confirmation, inside the parties block, when the customer is the shipper or consignee and a person copied it in? (This amends the check `no_customer_in_partner_text`.) | Yes, only inside the Spot-rendered block, only when a person typed or copied it (source `person`), recorded on the timeline; every other place in the text is still refused. If the owner says no, the structural exception is removed and the person types the real shipper. |
| Q4 | With no manager (Managers off, none assigned), may a coordinator skip the protection document with a coded reason and no approval? | Yes (existing rule in `approval/context.ts`), audited, counted in the Owner's reports. |
| Q5 | After a partner declines the protection document, may a person "book anyway"? | Yes, as a skip with the approval rules. |
| Q6 | "Same as RFQ-n" copies the confirmed parties for a repeat order? | Yes, person-confirmed parties only, one confirmation, with Undo. |
| Q7 | Does the accounts document show markup, profit and margin? | No (plan Q-E). The Owner and manager already see them in the app. |
| Q8 | Choice 3 (`plain_yes_from_customer`): today a plain yes records Won by itself. Make the default `ask_me` (the coded fallback) as decision 18 and 51 imply, and let the person say `record_won`? | Yes: fallback `ask_me`; a person who chooses `record_won` keeps today's behaviour. This changes today's behaviour for everybody (a visible change). |
| Q9 | Documents available only when every leg is confirmed, or per confirmed leg? | Per confirmed leg (shown with the leg's label); the card says which are open. |
| Q10 | A person sends the confirmation outside MARSA: may they record it ("I sent it myself")? | Yes, as a person-only click, recorded `confirmed_how = by_hand`, no mail made. |
| Q11 | "Book anyway" and skip need a manager's approval when a manager exists; confirm the approval is per leg and per document version. | Yes. |
| Q12 | Retention of a partner's reply FILES (a signed protection PDF) under decision 33. | Kept with the RFQ like quote files; Owner may delete nothing; removed when the RFQ is removed. |
| Q13 | Protection and booking texts in Arabic for an Arabic-speaking partner (decision 52: English first). | English only in 2.3; screens in Arabic. |
| Q14 | Is a booking number company data that may leave in the Owner's dataset export? | `export_opt_in` (leaves only when the Owner ticks the option). |
| Q15 | A unit of rate validity: warn on the card when the partner's rate has expired before booking? | Yes: a plain warning, never a block. |
| Q16 | Should the manager's approval of a skip be an entry in the review log (R23)? | No: always a person; the approval table holds it. |
| Q17 | When Won comes by the customer's mail (no person), who is asked the protection question and where? | The assignee, by the quiet "To do" reason and the Booking card; the customer-answered alert already tells them. An unassigned RFQ waits for a claim. |
| Q18 | Should the old read-only `passed_from_id` visibility (the person who passed an RFQ on can still read it) stay? | Yes (unchanged); only the board scope's meaning changes. |

### 4.6 Tests

New or changed (names follow the existing conventions):

- **Unit:** case evaluation; state machine transitions and refusals; party block renderer and the exception (strips only the Spot-rendered block); protection text holds no customer, route, cargo or party; `FIELD_OF_REVIEW_KIND` complete; code lists equal their SQL; choices unit tests (keys and options pass the `NEVER` regex).
- **DB (`packages/outcome/test/booking.db.test.ts`):** switch off gives `ready` and a draft; each case alone and both; new customer asks once; existing customer plus known partner no question; Yes drafts with attachment and records document id and sha; No with and without manager; decline returns to `asking`; manager removed cancels (via `reconcileApprovals`); no document uploaded makes Yes refused (422); Owner replaces the document and the old draft is refused (`document_replaced`) until refreshed; reply moves state and sends nothing; tick enables Send; the price reader never runs on a protection or booking reply; booking refused without shipper and consignee; no cost, markup, sell price in the text; two lanes: two legs, independent; one partner on two lanes: one document message; decline of a booking labels the partner quote `withdrawn`; reopen cancels legs and re-win carries the protection answer for the same partner and document version; the typed-free-text fields cap at 300; won by the customer's mail makes legs and drafts nothing without an assignee.
- **API:** access walk (Booking routes 404 for another coordinator, Owner, Admin, another company; manager 403 on writes; the Owner's document route 403 for coordinator, manager, Admin); Send route: booking confirmation sends from a won RFQ; refused for manager/Owner/Admin; sanctions block on the new kind; hash covers the attachment.
- **Structural:** `partner-text-writers.unit.test.ts` (two new writers); `no-auto-send.unit.test.ts` (worker job list, no send door in the new reminder tick); `model-call-sites.unit.test.ts` (no model call in the new code); `alerts-quiet.unit.test.ts` (no new alert kind); `audit-area.unit.test.ts`; `checks-inventory.unit.test.ts` (new checks: `protection_document_current`, `booking_parties_complete`, `protection_resolved_before_booking`, `booking_reply_read`; each with its own `[check:id]` test; the document says "fifteen checks": update the count); dictionary and export gates; a scan test that only the booking module reads `rfq_party` for partner text.
- **Review log:** `[hook:protection_choice]`, `[hook:booking]` tests; `REVIEW-LOG.md` table.
- **e2e:** Won with switch off; a case with Yes through Send and reply; a case with No and skip (with manager); no document uploaded; the Owner replaces the document; two lanes; the four downloads; "Passed on by me" with both choices; `outcome.spec.ts` (second test changes) and `journeys.spec.ts`; Arabic check list (`e2e/arabic-check.json`) gets the Booking card as one spec, per decision 52 default (English full, Arabic screens only).

## 5. Aqeel part (no new tools unless the fixed catalogue allows)

- **The plan asks for no new Aqeel tool.** Plan §9 says "Aqeel is not decorated on them except nothing". That is consistent with the fixed catalogue of 26 tools (`packages/aqeel/src/catalogue.ts`; the planner's tool line is a recorded prompt, changed only in a recording run, and the grouped recording run is stopped: `ROADMAP.md`).
- **What already reaches the new work through existing tools:** `propose_outcome` (won) starts a booking through `recordOutcome`; `propose_send` shows a card whose button is the one Send route (so a person can send a booking draft from Aqeel's card: correct the plan's "Aqeel never sends"); `propose_pass_on` is the unrelated coordinator pass-on; `list_my_choices` and `propose_choice_change` already name choices 1 and 2 and all choice keys (`PLANNER_CHOICES`), so flipping `consumer` to `built` makes them changeable by Aqeel with no prompt change.
- **What Aqeel must not get:** tools to answer the protection question, record a decline, tick "I have read the reply", or confirm parties. These are person acts on screens (decisions 5 and 11: job actions by card; the protection policy and approvals are person-only).
- **Guides.** A guide for every screen is required by the guide test; a guide enters an Aqeel answer prompt, so adding or editing one changes a prompt and forces a re-recording. Default: follow round 1.5: list the new Booking card and the Owner and Admin screens as exempt in the guide test and write `docs/guides/booking.md` in a later recording batch; record this in `REVIEW-LATER.md` and `RECORDING-PLAN-BATCH2.md`. If the owner wants Aqeel to answer questions about the Booking card now, count the recording cost (the planner run is about USD 0.04; the answer cassettes are separate) and take it in the grouped recording run.
- **UI names.** `ui-names.ts` already names the two old hand-over buttons; add names for the new documents only if Aqeel must point at them (low priority; same recording caveat).
- **WhatsApp** (decision 27) is not built; nothing here.

## 6. Checked against DECISIONS.md (suggested line for the round report)

Conflicts found in the plan: R1, R3, R4, S2-S8, V2, T3-T5, P2, P5, P8-P9, D18-1 to D18-4, H1-H4 (decision 38), 43/44 (parties, protection answer carried), 45 (Send all), 47 (codes, dictionary), 52 (English first), plus the alert rule of decision 37 item 7.

Not covered by a decision (to accept or remove): the structural exception for the customer's name inside the parties block (Q3); "Send all" for booking drafts (S6); "I sent it myself" (S7); the rate-validity warning (Q15); a won RFQ's reminder tick for protection and booking messages; `passed_on_at` and `handover_moment` on `rfq`.
