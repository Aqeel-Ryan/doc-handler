# DECISIONS-TESTS: the tests that hold each decision

Written 6 Dec 2026 (3d run, follow-up G1). For each decision 1 to 38 in `docs/DECISIONS.md`: the tests that prove it, or **no test** with the reason. A test is named by file; the file's own header says what it proves. "Partial" means the test proves a part of the decision, and the part left out is named.

From now on the report's "Checked against DECISIONS.md" line names every decision the round touched that has no test (or only a partial one).

| # | Decision | Tests | Note |
|---|---|---|---|
| 1 | Standalone product | no test | a statement of scope: there is nothing to run. The drift audit (`DRIFT-AUDIT.md`) is the check. |
| 2 | Optional features are switches, off by default | `packages/access/test/new-company-defaults.db.test.ts` (every boolean switch of a new company is off but Aqeel's, decision 24), `apps/api/test/roles.db.test.ts` | |
| 3 | Four roles | `packages/access/test/permissions.unit.test.ts`, `apps/api/test/roles.db.test.ts`, `apps/api/test/access-walk.db.test.ts` | |
| 4 | One common repository; allot by email | `packages/intake/test/allot.unit.test.ts`, `packages/intake/test/possible-rfq.db.test.ts` (allot line becomes an RFQ), `packages/intake/test/sort.unit.test.ts` | |
| 5 | A person presses Send | `apps/api/test/no-auto-send.unit.test.ts` (structural), `apps/api/test/send.db.test.ts`, `apps/api/test/compose-api.db.test.ts` | |
| 6 | Credit terms optional | `packages/quoting/test/payment-terms.db.test.ts`, `apps/api/test/payment-terms-api.db.test.ts` | |
| 7 | Modes FCL, LCL, air, road; second lane by a person | `packages/quoting/test/lanes.unit.test.ts`, `packages/quoting/test/compare-lanes.db.test.ts`, `apps/api/test/second-lane-api.db.test.ts` | |
| 8 | Simple, step by step UI | no test | a design aim. `e2e/specs/journeys.spec.ts` counts clicks for three journeys (a measure, not a gate). |
| 9 | Arabic built in | `apps/web/test/i18n-parity.unit.test.ts`, `apps/web/test/arabic-count-scan.unit.test.ts`, `packages/kernel/test/arabic-count.unit.test.ts`, the `ar` runs of every browser spec | native review is not a test (END-CHECKLIST). |
| 10 | Manual steps wait until the end | no test | a rule about where manual steps are written (`docs/END-CHECKLIST.md`). |
| 11 | Aqeel answers and prepares; confirm cards; job-related only | `packages/aqeel/test/aqeel.unit.test.ts`, `apps/api/test/aqeel-api.db.test.ts`, `apps/api/test/aqeel-scope-all.db.test.ts`, `apps/api/test/aqeel-tool-args.db.test.ts` | WhatsApp is not built: no test. |
| 12 | Coordinator sees own and unassigned RFQs | `packages/kernel/test/visibility.unit.test.ts`, `apps/api/test/access-walk.db.test.ts`, `apps/api/test/mail-visibility.db.test.ts`, `e2e/specs/visibility.spec.ts` | |
| 13 | Non-RFQ mail is ordinary: never grouped, never a card, never an alert, never to the model, nothing stored | `packages/intake/test/sort.unit.test.ts`, `packages/intake/test/possible-rfq.db.test.ts` (no write but codes, no model), `packages/intake/test/inbox-3b.db.test.ts` (list header: no write at all), `packages/intake/test/sent-mail.db.test.ts`, `apps/api/test/model-call-sites.unit.test.ts` (structural) | |
| 14 | "Start reading" look-back of 1, 3 or 7 days | `packages/mail/test/mailboxes.db.test.ts`, `apps/worker/test/lookback.db.test.ts`, `apps/worker/test/lookback-sorted.db.test.ts` | |
| 15 | The product learns from reviews | `apps/api/test/review-log.db.test.ts` (a `[hook:<kind>]` test per kind, RLS, append-only, 300-character limit, rollback, no non-RFQ mail), `packages/kernel/test/review-log.unit.test.ts` | **Round L1 only** (the review log and the accuracy report). Nothing is learned or applied yet (L2 to L4). The plan is `docs/plans/LEARNING.md`, reconciled in `docs/records/LEARNING-RECONCILE.md`; hooks in `docs/records/REVIEW-LOG.md`. |
| 16 | Partner protection document | `apps/api/test/access-walk.db.test.ts` (who may upload), `apps/api/test/partner-text-no-customer.db.test.ts` | the partner-sees-shipper-only-in-the-booking rule: partial. |
| 17 | The Admin is always a separate account | `apps/api/test/roles.db.test.ts` | |
| 18 | Ask-once choices | `packages/kernel/test/choices.unit.test.ts` (a choice with no consumer cannot be asked), `apps/api/test/choices-api.db.test.ts`, `apps/api/test/aqeel-api.db.test.ts` (change by card), `e2e/specs/choices.spec.ts` (a fresh user, both languages) | |
| 19 | The product does not advise on pricing | no test | an absence; the mood and signal code is checked by `packages/signals/test/mood.unit.test.ts` (no price in a label) only in part. |
| 20 | Credit-limit warning, never blocks | `packages/quoting/test/payment-terms.db.test.ts` (partial) | |
| 21 | Blocked-country list is the company's | `packages/access/test/new-company-defaults.db.test.ts` (empty by default, and no source file sets a list), `packages/sanctions/test/service.db.test.ts` | |
| 22 | Sanctions screening | `packages/sanctions/test/service.db.test.ts`, `packages/sanctions/test/parties.db.test.ts`, `apps/api/test/sanctions-api.db.test.ts`, `e2e/specs/sanctions.spec.ts` | |
| 23 | Two merged review screens | `e2e/specs/click-count.spec.ts` (measured 7, 8, 8 clicks), `e2e/specs/review-screens.spec.ts` (each of the 15 checks seen on the screens, en and ar), `apps/api/test/review-api.db.test.ts` (`check-request`, `review-price`, `compare/open`: all or nothing, each refusal named), `apps/api/test/checks-inventory.unit.test.ts` (15 `[check:id]` tests unchanged), journeys 1 to 7 on the screens | Built and tested. The old RFQ page keeps no entry point for these steps. Two exact refusals (`quotation_expired`, `quotation_not_current`) and the hourly send cap are shown only by API tests. |
| 24 | Aqeel on by default, Admin can switch off | `apps/api/test/aqeel-api.db.test.ts` (partial) | |
| 25 | Email-first | `e2e/specs/inbox.spec.ts`, `apps/web/test/inbox.unit.test.ts` | the Outlook add-in is not built. |
| 26 | Mail bunched by context, RFQs separated | `packages/intake/test/inbox-3b.db.test.ts`, `apps/api/test/inbox-3b-api.db.test.ts` | |
| 27 | WhatsApp gets the same treatment | no test | not built. |
| 28 | Name shielding | no test | not built (plan `NAME-SHIELD.md`). |
| 29 | Social intelligence and simplicity guide every screen | no test | a design aim. |
| 30 | Only RFQ mail is grouped | `packages/intake/test/inbox-3b.db.test.ts`, `apps/api/test/inbox-3b-api.db.test.ts` | |
| 31 | Reading never changes read state | `packages/mail/test/inbox-read-state.db.test.ts` (the wire: EXAMINE and PEEK only), `packages/mail/test/sync-poll.unit.test.ts` (IMAP: no STORE, no SELECT), `apps/api/test/no-auto-send.unit.test.ts` | |
| 32 | Mail is sorted by rules; the model reads only RFQ mail | `packages/intake/test/sort.unit.test.ts`, `packages/intake/test/sort-heldout.unit.test.ts` (sets A, B, C), `packages/intake/test/possible-rfq.db.test.ts`, `apps/api/test/model-call-sites.unit.test.ts` | |
| 33 | WhatsApp text kept 30 days | no test | not built. |
| 34 | Outlook add-in | no test | not built. |
| 35 | The inbox covers mail only | `e2e/specs/inbox.spec.ts`, `e2e/specs/inbox-compose.spec.ts`, `apps/api/test/inbox-api.db.test.ts`, `apps/api/test/compose-api.db.test.ts` | "no calendar, rules, contacts..." is an absence: no test. |
| 36 | Each coordinator's own footer | `packages/mail/test/footer-html.unit.test.ts`, `packages/quoting/test/footer-hash.unit.test.ts`, `apps/api/test/footer-api.db.test.ts`, `apps/api/test/footer-writers.unit.test.ts`, `e2e/specs/footer.spec.ts` | |
| 37 | Eight social-intelligence behaviours on RFQ mail | `packages/signals/test/*.test.ts`, `packages/intake/test/mood-wiring.db.test.ts`, `apps/worker/test/mood.db.test.ts`, `apps/api/test/alerts-quiet.unit.test.ts`, `packages/intake/test/sent-mail.db.test.ts` (who waits on whom) | behaviours 5 (habits) and 6 (drafts from templates) are partial. |
| 38 | "Passed on by me" | ask-once choice 1 is built in 3d; the board scope: `apps/api/test/api.db.test.ts` (partial) | the move at the chosen moment: no test (choice 1 has no consumer until step 4). |
| 39 | "My choices" page when Aqeel is off | `apps/api/test/choices-api.db.test.ts` (absent while Aqeel is on, present when off, own answers only) | the page itself has no browser test. |
| 40 | Possible RFQ only for mail that may be an RFQ; shared "Not for us" in the common mailbox | `packages/intake/test/sort-heldout.unit.test.ts` (sets A to C: no non-RFQ shown as Possible), `packages/intake/test/sort.unit.test.ts`, `packages/intake/test/common-dismissal.db.test.ts` (second coordinator, undo at 11 and 13 hours) | set D shows 3 non-RFQ mails as Possible (pinned, reported). |
| 41 | "Link this mail to an RFQ" only on an unlinked partner reply | `packages/intake/test/partner-reply-unlinked.db.test.ts`, `apps/api/test/model-call-sites.unit.test.ts` (the action exists nowhere else; the reader runs only from the link route) | |
| 42 | The mailbox is the user's own; MARSA's guarantees apply to what MARSA prepares; audited | `apps/api/test/compose-api.db.test.ts` (reply and forward on RFQ mail are plain, to anyone, notices, audit without addresses), `packages/db/test/rls.db.test.ts` (audit rows cannot be changed), `apps/api/test/partner-text-no-customer.db.test.ts` (prepared mail only) | |
| 43 | A confirmation is asked once per RFQ: same RFQ, same field, same text, nothing wider; shown tagged with an Undo that asks again; stops when the text differs or the fact is edited; the server decides | `packages/quoting/test/confirmed-once.db.test.ts` (carried, different words, other partner, other RFQ, edit, Undo, never-carried), `packages/kernel/test/confirmations.unit.test.ts` (map and closure), `apps/api/test/confirmed-once.db.test.ts` (Undo), `e2e/specs/asked-once.spec.ts` | |
| 44 | Never ask what is already known: (a) two independent sources, (b) the customer's own answer, (c) a revision re-asks only dependents, (d) acting claims, (e) Same as RFQ-n | (a) `packages/quoting/test/confirmed-once.db.test.ts`; (b) and (c) `packages/answers/test/confirmed-once.db.test.ts`; (d) and (e) `apps/api/test/confirmed-once.db.test.ts`, `apps/api/test/access-walk*.db.test.ts`; `e2e/specs/asked-once.spec.ts`, `e2e/specs/click-count.spec.ts` | A revision after a SENT quotation cannot reach a new quotation (no step replaces it): REVIEW-SCREENS.md |
| 45 | One press of Send may send all partner requests, shown together; a person still presses Send | `apps/api/test/confirmed-once.db.test.ts` (each through the one Send route; a stopped one stays behind), `apps/web/test/send-all.unit.test.ts`, `apps/api/test/no-auto-send.unit.test.ts` (unchanged), `e2e/specs/asked-once.spec.ts` | |

## Which decisions cannot be tested by nature, and which wait for a later step

- **By nature (a statement of scope, a design aim or an absence):** 1, 8, 10, 19, 29. (15, the learning from reviews, waits for its round.)
- **Wait for a later step:** 11 (WhatsApp part), 25 (the Outlook add-in), 27, 28, 33, 34, 35's absences, 38 (its choice has no consumer until step 4).
