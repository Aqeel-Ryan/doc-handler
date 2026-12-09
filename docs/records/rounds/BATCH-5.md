# Batch 5 report (9 Dec 2026): finishing work and proof

Rounds 5.0 to 5.4 are committed on `main` (reports `ROUND-5.0.md`, `ROUND-5.1.md`, `ROUND-5.1b.md`, `ROUND-5.2.md`, `ROUND-5.3.md`, `ROUND-5.4.md` in this folder); round 5.5 (this report, `docs/FINAL.md`, `docs/FIRST-DAY.md`, the restructured `docs/END-CHECKLIST.md`, the ROADMAP) is documents only and is committed by the main session. Every round had a fresh read-only review agent (W3): 5.0 four passes (the first three blocked), 5.1 two (the first blocked), 5.1b one (pass), 5.2 two (the first blocked), 5.3 one (pass), 5.4 one (pass); every blocking finding was fixed and reviewed again before its commit; one pipeline run per commit tree (earlier failed runs are named in the round reports). Pipeline at the last round commit (`47dfaa3`): db 1649 tests, browser 429 passed (English full; Arabic short check), evals OK; the unit count is not stated in the 5.4 report (3432 at round 5.3, Arabic gate 8). The owner's working rule W12 was named in the batch's orders but its text was never given: the session worked under W1 to W10 and decided, logged and went on where the owner's words said so (open question 1).

## Each round in five lines
- **5.0 Follow-ups from batch 4** (`798c8b3`). A name in a sign-off ("Regards, Khalid Mansour") and the signature block below it are hidden before any model reads them (mail, WhatsApp, attachments, scanned images); one table decides destination charges from the Incoterm, where the rate ends, the partner's words and our tariff, asking by name when it cannot tell; the "far from earlier quotes" flag is worked out per viewer; a cargo check holds partner requests until a person answers when the readings differ or only one found dangerous goods or a temperature; WhatsApp: the alert switches are 15 ask-once choices (planner v8), a Manager sees only the reference, markup, selling price and credit days, a number record is deleted 90 days after its last message, a STOP kept as a keyed hash only, neither line can be switched on until the sign-off fix has passed (migration 0073 switched every line off). 308 calls, USD 0.34.
- **5.2 One sealing for all stored files** (`33760e3`, committed before 5.1 because 5.1 waited on an owner ruling). A `FILE` key ring seals every stored file (partner-reply files, quotation and hand-over PDFs, logos, the protection document, WhatsApp files); `pnpm files:seal` for files stored earlier; `pnpm keys:rotate` (`status`, `new-key`, `run`, `retire`) covers MFA, MAIL, LEARN, WA and FILE; a structural test fails if product code touches a raw store; migration 0074. Never run against a real bucket: it deletes older object versions permanently after a verified read-back, so a mirror comes first (END-CHECKLIST 1.4c, 1.4d).
- **5.1 A better local reader, restore and shield fixes** (`d27a952`). Tesseract and PP-OCRv5 together (of 91 planted names: 70 hidden, 10 partly visible, 11 still readable, against 60 / 7 / 24 with Tesseract alone; fields right 216 to 223; no money figure wrong; no name restored wrongly); three defects found by the re-measure fixed; the rate-sheet check found a **hard stop**: in the text sent today, 237 of 444 money figures on 15 table-heavy sheets did not land in their row and column. 47 calls, USD 0.83.
- **5.1b The rebuilt table text, wired in** (`bcdde5b`; the owner's ruling: "Yes. Wire in the rebuilt table text for text PDFs ..."). A per-page confidence rule: a page whose table is rebuilt with confidence goes as plain text plus the rebuilt table; any page that fails a check goes as an image through the black-out path, and then every page of that PDF does (one form per PDF); no PDF is ever sent as a document. The first form was rejected by the first paid check (it read worse than images on three sheets); the second reads as well as today's text (42 lanes: 36 right, 0 wrong, 6 blank, against images 33 / 0 / 9; the free check on the first set: 407 figures right, 0 wrong, 0 blank in the text the model receives, 190 more on image pages). 120 calls, USD 2.80.
- **5.3 The final re-recording and the WhatsApp gate marker** (`3c241a0`). Enquiry prompt v4 was rejected (cargo-facts-product fell 68 to 57: a W4 stop, diagnosed from the recordings); v5 kept (cargo-facts-product 73 of 81 with 51 shown and 0 wrong, enquiry 82/82, whatsapp-chat-read 106/119, no case lost, cb18 and cb25 gained, cb21 still unread). `SIGNOFF_PASSED` set: the switch-on gate is open in code, the lines stay off. 220 calls, USD 0.056.
- **5.4 The proof** (`47dfaa3`). The last two blind sets (sorter 32/40, partner replies 15/30, both hard rules held, cargo facts 29 of 36 right with 0 shown wrong); the blind end-to-end run (10 of 10 jobs reached their end state); the full access walk (304 routes, 36 pages, no holes); the restore drill (passed, on a local copy); speed (nothing over 2 s at 5,000 mails and 500 open RFQs); keyboard and accessibility (job one by keyboard in both languages, 124 Tab presses); the security pass (one HIGH, the production cookie name, fixed); REVIEW-LATER swept to "the 20 to look at first". 45 calls, USD 0.18.
- **5.5 The final documents** (this round, documents only): `docs/FINAL.md`, the END-CHECKLIST restructured in the order of doing (every item kept; who and how long on each; a total-time table; the batch-5 items added), `docs/FIRST-DAY.md`, this report, the ROADMAP.

## Stops and why
- **Round 5.1, hard stop on text PDFs (the order: "A wrong money figure is a hard stop").** In the text the product sent, 237 of 444 money figures on 15 table-heavy rate sheets did not land in their own row and column. The owner ruled: wire in the rebuilt table text, re-record, accept when no money figure is wrong on the 15 sheets and no existing partner-quote eval loses a money field; send a page as an image where its table cannot be rebuilt with confidence. Done in 5.1b.
- **Round 5.3, W4, once:** enquiry prompt v4 lowered cargo-facts-product from 68 to 57 of 81 (four mails stopped being read); stopped, diagnosed with no new call, v5 recorded under the owner's standing allowance of one verifying re-recording.
- **Round 5.0, W10 listed (not a stop):** planner case pe31 now opens the Possible RFQs filter (read-only, in the person's own scope); baseline accepted with that reason.
- No other stop. No cap was passed; no call was refused.

## Scoreboard (replay, no live cost; `evals/SCOREBOARD.json`, `evals/BASELINE.json`)

| eval | end of batch 4 | end of batch 5 |
|---|---|---|
| sorter A / B / C / D | 40 / 40 / 39 / 38 | 40 / 40 / 39 / 38 (pinned) |
| **sorter-final** (new, blind) | - | **32/40** (floor 32) |
| **sorter-final-cargo** (new) | - | **29/36**, 21 shown, 0 wrong |
| enquiry | 82/82 | 82/82 (prompt v5) |
| mail-classify, plain-request | 7/7, 1/1 | 7/7, 1/1 |
| customer-answer | 40/40 | 40/40 |
| mood-read | 28/29 | 28/29 |
| partner-quote (vs recorded) | 57/57 | 57/57 |
| partner-quote-fresh | 11/30 | 11/30 |
| partner-quote-heldout | 5/25 | 5/25 |
| partner-quote-blind | 16/30 | 16/30 |
| **partner-quote-final** (new, blind) | - | **15/30** (floor 15; 0 wrong money, 0 stop-short read as reaching) |
| vision-read (fields) | 142/167 | 141/167 (one field listed, round 5.1; 223 vs 216 on the local-reading measure) |
| vision-second-read | 37/48 | 37/48 |
| aqeel-plan | 133/133 (planner v7) | 132/133 (planner v8; pe31 listed) |
| aqeel-answer | 120/122 | 120/122 |
| aqeel-guide-real-wording | 3/5 | 3/5 |
| aqeel-polish | 19/20 | 19/20 |
| plain-request-aqeel | 10/10 | 10/10 |
| cargo-facts-blind (rules) | 57/81 | 57/81 |
| cargo-facts-merged | 77/81 | 77/81 |
| **cargo-facts-product** | 68/81 | **73/81**, 0 shown wrong |
| **whatsapp-chat-read** | 104/119 | **106/119** |
| local reading (91 planted names) | 60 hidden, 7 partly, 24 readable | 70 hidden, 10 partly, 11 readable |

Baseline accepted at 5.4 with the reason in `ROUND-5.4.md` ("new evals, no score lowered"). The first and last scores of every eval, with what a score below 100% means, are in `docs/FINAL.md` section 2.

## Click count and the blind jobs (one basis: the claim counts until it is truly gone; `click-count.spec.ts`)

| Case | Clicks, batch 4 | Clicks, batch 5 | Screen changes, batch 5 |
|---|---|---|---|
| (a) plain, known customer, text replies | 7 | 7 | **0** |
| (b) new customer | 8 | 8 | **0** |
| (c) reply is a scanned image | 8 | 8 | **0** |
| (d) customer revises after the first quotation | 6 | 6 | **0** |
| (e) a door rate with the destination-charges question (new in 5.0) | - | 6 | **0** |

The ten blind end-to-end jobs (`GUIDE-TEST-RESULTS.md`; the tester's own count from its reset; some were presses of Refresh forced by the screen tool's old view, fixed afterwards): 1 plain 8; 2 new customer 9; 3 scanned reply 12; 4 revision 14 then 10; 5 won, booking, hand-over 11 then 13; 6 LCL 11; 7 air 8; 8 ask a colleague 14; 9 WhatsApp customer chat 28; 10 possible RFQ 6. All ten reached their end state and the world check passed on all ten.

## Model spend (batch cap USD 10.00, a money cap; pre-flight first; W10)

| Round | Run | Calls | USD |
|---|---|---|---|
| 5.0 | the grouped run (planner v8, shield comparison, local reading, WhatsApp, cargo, mood) | 308 | 0.34 |
| 5.1 | the paid re-measure of the two-reader local reading (two runs) | 47 | 0.83 |
| 5.1b | the rate-sheet checks (three runs: 1.944 + 0.549 + 0.304) | 120 | 2.80 |
| 5.3 | enquiry prompt v4 then v5 (two runs of 110) | 220 | 0.056 |
| 5.4 | the two last blind sets, run once each (sorter 15, partner 30) | 45 | 0.18 |
| 5.2, 5.5 | none | 0 | 0 |
| **Batch 5 total** | | **740** (my sum) | **about 4.21 of 10.00** |

Over all five batches the batch reports give USD 0.047 (batch 1), 0.107 (batch 2), about 3.24 (batch 3), about 3.24 (batch 4) and about 4.21 (batch 5): about USD 10.84 by my addition, not a figure any file states, plus the recordings made before batch 1 (END-CHECKLIST 4.3 and 4.4). No live call was made in round 5.5.

## Open for the owner (full list: `docs/records/REVIEW-LATER.md`, "The 20 to look at first"; END-CHECKLIST 0.5 to 0.7)
1. **W12's text** (described, never given; one-form-per-PDF and the dependency patches were chosen under it).
2. **Decision 70's wording** against the code that sends a text page as an image when its table cannot be rebuilt (5.1b).
3. **pe31**: accept `open_screen screen=triage` as an answer, or add a `needs_me` screen value (a catalogue change and a re-recording).
4. **Cargo-check scope** (5.0): the check also holds partner requests when only one reading found dangerous goods or a temperature.
5. **cb21** stays unread (an enquiry-prompt matter; its facts are never shown).
6. **A Manager's `rfq_status` on WhatsApp** returns counts only.
7. **Reader limits** rs03, rs06, "Flat rack"; merged figure cells; the table-text cap.
8. **Security S3** (strict page scripts) and **S8** (development-only advisories); the dependency patches of 5.4.
9. **The text-field border colour** (#C9D0CE to #7F8C89) and **skip-to-list shortcuts** (decision 59); the 5,000-RFQ counts design (extrapolated 2.5 s).
10. **Manual (END-CHECKLIST, in order, with who and how long):** the production keys and the sealing with a bucket mirror first (1.4c, 1.4d), the host, the mail providers, the lawyer (5.4 to 5.6), native Arabic review, the real-world tests listed in `docs/FINAL.md` section 5 (a real mailbox, real partner replies, real Meta, a real screen reader, a real host, real load).

## Defaults
REVIEW-LATER rows dated 2026-12-09 marked 5.0, 5.0 cargo, 5.0 whatsapp, 5.1, 5.1 W3, 5.1b, 5.2, 5.3 and 5.4; the file's top section holds the 20 questions and a table of the 538 open rows by theme. Migrations 0073 (5.0) and 0074 (5.2); none in 5.1, 5.1b, 5.3, 5.4, 5.5.

Checked against DECISIONS.md: touched 5, 12, 13, 18, 19, 22, 24, 28, 32, 33, 42, 43, 44, 47, 49, 51, 52, 57, 59, 67, 70; conflicts: decision 70's wording against the code (listed above, for the owner); no test: none new (the rows of `DECISIONS-TESTS.md` were swept for decisions 1 to 70 in round 5.4); not covered by a decision: the one-form-per-PDF rule (W12, logged), the `FILE` key ring's design, the dependency patches. Nothing is sent by itself; nothing reaches a customer or partner from WhatsApp without a person's press; both WhatsApp lines ship off.

## Round 5.5 W3 review
One pass: BLOCKED on one documents-only point, fixed: END-CHECKLIST 5.1 (the privacy text) and three user guides (`check-and-price.md`, `partner-prices.md`, `new-rfq.md`) said a text PDF page is sent "never as a picture"; the code sends a page whose table cannot be rebuilt as an image after the black-out (decision 70 wording, END-CHECKLIST 0.5): both now say so, and the checklist says not to publish the privacy sentence before the owner rules. Non-blocking, handled: the baseline note in FINAL.md, the RLS table count (79, as the drill counted), a note on the two pairs of checklist items that need each other, the first-day test customer, the access walk's wording ("no hole found by the walk"). Open and listed: REVIEW-LATER's top-20 item 17 (a name after "Regards,") is answered by round 5.0's sign-off rule and can be closed by the owner; FIRST-DAY.md is dense and may print on two sides.
Pipeline [verified]: three runs, because the first stopped at browser on one timing flake of journeys spec 4 while other jobs ran on the machine (the spec passed alone in both languages), and the second stopped at lint on a scratch build folder of my own; the third, on a quiet machine and this tree: lint, typecheck, unit, Arabic gate, evals OK, db 1649 tests, browser 429 passed (en full; ar short check). PIPELINE OK. After it only `apps/web/tsconfig.json` (the generated include list put back to its original, typecheck clean) and this line changed.
