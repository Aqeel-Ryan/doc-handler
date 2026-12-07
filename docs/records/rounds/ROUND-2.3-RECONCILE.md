# Round 2.3 (batch 2): AFTER-WON.md reconciled with DECISIONS.md (1 to 57)

Step 1 of round 2.3 (7 Dec 2026). Source: the research report `docs/records/AFTER-WON-RECONCILE.md` (every conflict, what exists, the review hooks, the corrected plan) and the plan `docs/plans/AFTER-WON.md`, which was rewritten from it (each correction marked **[reconciled]**, as `docs/plans/LEARNING.md` did). Nothing here needed the owner: no conflict with a decision was left that changes Send, sanctions, visibility, what is stored, what the model reads or price and that the report could not settle (W4: none). The report's eighteen questions took its proposed default (W5); each is logged in `docs/records/REVIEW-LATER.md` as "defaults chosen: what / why / undo".

Column "status": **built** = the corrected plan was built in round 2.3 (with the test named); **not built** = settled in the plan, left for a later round and logged in REVIEW-LATER; **n/a** = the plan was already right.

## 1. Conflicts, one row each (the report's ids)

### Roles and who may do what (decisions 3, 12, 17, role definitions)
| id | decision | plan text | correction | status |
|---|---|---|---|---|
| R1 | role definitions (Owner holds the document) | "Only the Owner writes (`protection.document`)": no such permission existed | Permission `protection.document` (Owner yes; coordinator, manager, Admin no); in the matrix test, the access walk and `/settings/protection-document` (403 for the rest) | built (`permissions.unit.test.ts`, `booking-api.db.test.ts`, access walk) |
| R2 | role definitions (the Admin holds the switch and its two cases) | "switch and two ticks in the Admin panel": no screen existed (only the API) | `/system/protection` (`ProtectionSwitch`), the sidebar entry; the Admin sees no RFQ there | built (`after-won.spec.ts`) |
| R3 | role definitions; engine rule "no manager: the coordinator may skip with a reason" | `skip_pending` and a manager's approval; "the coordinator's reason (10 to 500 characters)" without one; "cancelled when the manager is removed: back to asking" re-implemented in the leg machine | The engine's own `no_manager` and `reconcileApprovals` are used; a skip with no manager is a CODED reason (decision 47) plus an optional 300-character note, audited; the state comes from the request's status | built (`booking.db.test.ts`) |
| R4 | approval engine (`approvalState`, `decideApproval` knew only the quotation) | "reuses the engine, 1.5 days" | A leg subject: `approvalState` marks a `protection_skip` request current while it is the leg's own request; `decideApproval` cancels one that no longer stands and moves the RFQ on when approved; the leg hash is per leg, per document version and per attempt; no `approvals/ask` change was needed (the booking route asks; the manager uses the existing approve and decline; the coordinator the existing withdraw); a closed RFQ stays reachable (visibility has no status filter) | built (`approval.db.test.ts` updated, `booking.db.test.ts`) |
| R5 | role definitions (manager reads, changes nothing) | "the manager's read-only RFQ page shows the Booking card without buttons except the approval" | Same, plus: the documents download for whoever may read the RFQ (a manager too), never for the Owner or the Admin (404) | built (access walk, `outcome-api`, `booking-api`) |
| R6 | decision 44d (acting on an unassigned RFQ claims it) | "coordinator only works the Booking card" | Every Booking-card action claims an unassigned RFQ first (`claimIfUnassigned`) | built (controller) |
| R7 | decision 47 and role definitions | "Owner and Admin see no RFQ so no card" | Right for the screens; the dataset export carries the new tables by their export class | built (dictionary test) |
| R8 | decision 47 (coded data) | free-text decline and skip reasons | Codes (`ref_protection_skip_reason`, `ref_protection_decline_reason`, the existing `ref_decline_reason`) | built (`code-lists.db.test.ts`) |
| note 1, 2 | decisions 5 and 11 | Send of a won RFQ untested; "Aqeel never sends or approves" | The Send route works on a won RFQ and is refused for a manager, the Owner and the Admin (tested); Aqeel's send card is the same route, a person still presses it | built (`booking-api`) |

### Decision 5 (a person presses Send; the one Send route)
| id | plan text | correction | status |
|---|---|---|---|
| S1 | the booking confirmation is a draft a person sends | kept | n/a |
| S2 | the two kinds added to `isPartnerKind` / `PARTNER_KINDS` (typed as template kinds) | A separate `PARTNER_MESSAGE_KINDS` (the three template kinds plus `partner_protection` and `partner_booking`); the Owner cannot edit these two texts (fixed words in code); both writers are in `partner-text-writers.ts` (generated / guarded) | built (writers tests) |
| S3 | `recordSent` moves the leg state (a circular import: outcome imports quoting) | `onMessageSent` (outcome) is called by the Send route in the SAME transaction as `recordSent`, and by "it went"; the leg state itself lives in the kernel | built (`booking-api`) |
| S4 | attachments through `message_file`; `attachmentShaFor` reads it | Described correctly; `hash.ts`, `prepare.ts` and the draft view changed; refusal 409 `document_replaced` | built (`[check:protection_document_current]`) |
| S5 | `ready` makes a draft (by the system) | A draft is made by a PERSON's click (also solves the unassigned Won-by-mail case, which has no footer owner) | built |
| S6 | not in the plan | "Send all" for several booking or protection drafts is not covered by decision 45 as worded | not built (REVIEW-LATER) |
| S7 | "Booking confirmed" only through Send | "I sent it myself" (decision 42), recorded `by_hand`, no mail made | built (`booking.db.test.ts`, `after-won.spec.ts`) |
| S8 | reminders for an unanswered message "by extending the chase" | The chase selects open sourcing RFQs only; a won-RFQ reminder tick is new code and a new worker job | not built (REVIEW-LATER) |

### Decision 12 (visibility)
| id | correction | status |
|---|---|---|
| V1 | Booking routes 404 for another coordinator, Owner, Admin and another company | built (access walk, `booking-api`) |
| V2 | The Booking card never reads `passed_from_id` | built |
| V3 | The company document is not an RFQ: shown only as a name and version on the Booking card of an RFQ the person may see; no coordinator-wide download | built |

### Decisions 13, 33, 42, 28, 32 (stored text, the user's own mail, what the model reads)
| id | correction | status |
|---|---|---|
| T1 | A person-typed field of at most 300 characters (booking number 60, vessel 120) lives with the RFQ, class `never` or `export_opt_in`; nothing from a partner's reply is copied into a field | built (dictionary) |
| T2 | The operations document names the protection record (document version, reply date); reply FILES stay where replies are kept (Q12). Naming each reply file in the document is not done | built in part |
| T3 | "Partner reply, not linked" and the link action: a won RFQ is refused by `linkPartnerReply` | not built (REVIEW-LATER); a reply in the thread and a pasted reply work |
| T4 | `pasteReply` takes a `purpose` | The purpose is worked out from the last protection or booking message SENT to that partner, so the paste route needs no new field | built |
| T5 | The price reader must NOT run on a protection or booking reply (decisions 32, 28) | A reply on a won RFQ skips the reader, the image reader and `applyRead`; the reader is never called (the test passes a reader that throws) | built (`booking.db.test.ts`) |
| T6 | the reply tick is audited | `booking.reply_read` audit, timeline and a `booking` review row | built |

### Decision 16 (partner protection document)
| id | correction | status |
|---|---|---|
| P1 | The Owner's screen is `/settings/protection`, not `/policy` | built |
| P2 | No earlier partner text may carry the parties; the booking text is the one place | A scan test: only the listed files read `rfq_party`, and no writer of a request, reminder or follow-up does | built (`booking-parties-scan.unit.test.ts`) |
| P3 | the protection message carries the company, the partner and our reference only | built and tested for the customer's facts, route, cargo and parties | built |
| P4 | eleven stored states for an optional step | Facts are stored; the state is worked out (section 3 of the plan) | built |
| P5 | "new" customer and partner; decision 43 (asked once per RFQ) | The identity rule is `customer_id` (none = new); the same person's answer for the same partner and document version is carried to a re-win of the RFQ; another version, partner or person asks again. The report's `rfq_confirmation` row and `NEVER_CARRIED` entry were not needed: the carry lives on the leg | built (`booking.db.test.ts`) |
| P6 | "Book anyway = skip" | a person's act plus the approval rules, never a switch | built |
| P7 | Q-I, Q-J are not ask-once choices | removed as questions; Q-I is the Admin's two cases | n/a |
| P8 | new tables need dictionary entries | comments, descriptions, export classes, the pin | built |
| P9 | R22 and R23 hooks | `protection_choice` (and `booking`) are log-only and never learned (`KIND_RULES`); the manager's approval is not a review row (Q16) | built |

### Decision 18 (ask-once choices) and 39, 51
| id | correction | status |
|---|---|---|
| sorting | Only choices 1 and 2 are the plan's; 3 is a side item; the plan's Q-A to Q-K are fixed rules or policy, not choices; choice 4 (the sourcing close) stays out | settled |
| Q-A | The plan's "required: shipper name, country and address" contradicted choice 2's `name_only` | name is required; country and address appear only under `with_contact`; a missing address warns (Q1) | built |
| D18-1 | `asked` had no value for the new places | widened with `won`, `booking_draft`, `plain_yes`; consumers set to `built` | built (`choices.unit.test.ts`) |
| D18-2 | choices 1 and 2 are already named in the Aqeel planner's tool line | flipping `consumer` needs no prompt change and no new tool; verified: `PLANNER_CHOICES` is unchanged, the tool line holds only keys and option values, no prompt text changed, `pnpm evals` unchanged | built |
| D18-3 | A plain yes recorded Won by itself without reading choice 3 | The customer-answer handler reads choice 3 for the assignee: "ask me first" (the coded fallback, and an unassigned RFQ) leaves the yes waiting; "record it as won at once" keeps the old behaviour (Q8: a visible change for everybody) | built (`answers.db.test.ts`, e2e journeys) |
| D18-4 | keys and options must not match the never-a-choice words | none added about the protection step or the reply tick | built |
| D51 | asked only when what it controls exists, enforced by the server | `not_asked_yet` (409): 1 once the person holds a won RFQ, 2 once they have a booking step, 3 once a plain yes came in on their RFQ; asked inline where they apply, saved per user | built (`choices-api`, `booking-api`) |

### Decision 19 (no price advice), 28, 53, 54, 55, 56, 57
| id | correction | status |
|---|---|---|
| 19 | The accounts document shows the sell price and each partner's payable (facts); a rate that expired before the booking is a plain warning, never a block | built |
| 19/54/55 | `Terms` printed as JSON | Printed in words ("Payment terms: Not stated" when none was picked); no credit uplift anywhere | built |
| 28 | no model call is added | recorded: "Checked: no model call added" | built |
| 53 | the plan's one "sent quotation" | the leg holds `customer_quote_id` and `quote_version`; the documents print the version and "earlier versions: replaced"; Won and the legs rest on the accepted version | built |
| 56/57 | untouched | n/a | n/a |

### Decision 38 ("Passed on by me")
| id | correction | status |
|---|---|---|
| H1 | The plan did not mention it | `rfq.handover_moment` (copied at Won) and `rfq.passed_on_at`; scope `passed` = own RFQs with the flag, won RFQs included; "Mine" excludes them; the old meaning (handed to another coordinator) removed from the list; pass-on between coordinators and `passed_from_id` read access stay | built (`booking.db.test.ts`, `booking-api`, e2e) |
| H2 | "after the partner's reply": which reply? | The reply on the booking path: to the protection document, else the rate reply already on record (Q2) | built |
| H3 | A passed-on RFQ must stay editable | a flag, not a reassignment (tested: the assignee is unchanged and sends the confirmation afterwards) | built |
| H4 | the list showed open and paused only | won RFQs, the last 90 days, newest first | built |

### Decisions 43, 44, 45 (never ask twice)
| id | correction | status |
|---|---|---|
| parties | shipper, consignee, notify | Shown prefilled; a party from the customer's mail is checked once ("Looks right": one click, `source` becomes `person`, a `parties` review row); a person's own is already checked; no re-asking after a reopen | built (the report's separate `parties` field in the dependency map: not needed, the checked `source` carries) |
| 44e | "Same as RFQ-n" does not copy parties | extend the copy | not built (REVIEW-LATER, Q6) |
| 44b | the customer's answer to "who is the consignee?" | not built | not built |
| 45 | "Send all" | see S6 | not built |

### Decision 47 (data)
| id | correction | status |
|---|---|---|
| D1 to D5 | coded reasons; CHECK on text columns; the partner's decline labels its won quote `withdrawn`; dates and typed words classed; every table and column has a comment, a description, a class, RLS and no DELETE | built (dictionary, code-lists and migration pin tests) |
| D2 | `booking_leg.state` as a CHECK-constrained text | No state column: it is worked out | built |
| D6, D7 | no provenance row per leg; Won's `rfq_outcome` row unchanged | n/a | n/a |

### Decisions 2, 8, 29, 52, 10, 22, 24 and the smaller factual corrections
| id | correction | status |
|---|---|---|
| 2 | The switch is off by default; the protection part of the card is hidden when it is off or no case applies | built |
| 8/29 | one question or one next button at a time; the card does not show eleven states | built; the board chip and "To do" reasons | not built |
| 52 | "All text in English and Arabic" | screens: first Arabic (parity test); the two partner mails: English only (Q13) | built |
| 10 | the Owner's upload of the real document is a manual step | in `docs/END-CHECKLIST.md` | built |
| 22 | sanctions at Send for every kind | tested for the booking confirmation (a shipper on a list blocks it) | built |
| 24/11 | no new Aqeel tool, no guide | none added; the screens are not in a guide (a guide change is a re-recording) | built |
| 1.16 | audit areas `booking.`, `protection.`, `company_document.`; `handover.%` for the reopen note; `OutcomeState.handoverAvailable`; the e2e specs; RLS on the new tables | all done | built |
| 8 headlines | 1 choices vs policy; 2 four alert kinds not allowed (none added); 3 the flag; 4 the engine (R4); 5 circular import (S3); 6 plain yes (D18-3); 7 the parties-block exception (Q3, below); 8 the missing screens (R2, P1) | settled above | built |

## 2. The one exception to a rule: the customer's name inside the parties block (Q3)

Decision 16 says a partner sees the shipper's details only in the booking confirmation; the check `no_customer_in_partner_text` refuses the customer's name in a partner text. A customer who is also the shipper or consignee needs both to hold. The default (taken, W5, logged): `assertNoCustomerBooking` (narrowed after the W3 review) allows ONLY the party NAME(S) of person-checked parties, as the rendered block prints them, in the body; everything else (including emails, references and margin words inside a party line, the subject and the footer) gets the full check, at write and at Send, and a party's address note must itself pass those checks. So: the customer's name inside that block is allowed; the same name typed anywhere else, any customer email, reference or margin word is refused; a party line a person retyped is not one Spot rendered and is checked; a party read from the customer's mail that IS the customer is not stripped (the person confirms it first). It is structural (no switch, no word list). Reversible: delete the `assertNoCustomerBooking` branch in `prepare.ts` and `draftBooking`; the person then types the real shipper. This is the only place the rule has an exception, and it is also listed in `docs/records/CHECKS-INVENTORY.md` and the plan. It changes no price, visibility, Send or sanctions rule, so it was not a W4 stop.

## 3. Not covered by a decision (to accept or remove)

The structural exception above; the won-RFQ passed-on moment fields; "I sent it myself"; the rate-validity warning; "Send all" for booking drafts (not built); the customer-answer default flip (a visible change for everybody); the Owner's document being sent without being read by Spot.

## 4. Checked against DECISIONS.md
Conflicts found: R1 to R8, S2 to S8, V2, T1, T3 to T5, P2, P4, P5, P8, P9, D18-1 to D18-4, H1 to H4, 43/44 (parties, protection carried), 45 (Send all), 47 (codes, dictionary), 52 (English first), decision 37 item 7 (alerts), decision 54/55 (terms in words). No owner stop (W4): none. No model prompt text, schema, guide or Aqeel tool was added or changed; `pnpm evals` is unchanged (no baseline change).
