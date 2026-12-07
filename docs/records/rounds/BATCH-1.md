# Batch 1 report (6 and 7 Dec 2026)

Rounds 1.0 to 1.6 are committed on `main` (reports `ROUND-1.0.md` to `ROUND-1.6.md` in this folder). Pipeline at the last commit (`fba525e`): unit 147 files 2373 tests, evals OK, db 127 files 1316 tests, browser 602 passed 16 skipped (English-first specs skip in the Arabic project by design). One pipeline run per round, not per commit where two rounds shared files (rounds 1.0 and 1.1). Each round had a fresh read-only review agent (W3); every round's review had blocking findings except none: all blocking findings were fixed before the commit and re-reviewed.

## Each round in five lines
- **1.0 Setup and evals.** `CLAUDE.md`; four skills and two agents (the blind-set writer cannot read the rules module or earlier sets: enforced by a fail-closed hook, tested through symlinks, spaces and a missing script; limits stated); `evals/` with one eval per model task plus the sorter and the planner, one command (`pnpm evals`), a scoreboard and a baseline, and a pipeline gate that fails on a fall, a lost score or a shrunk total; 12 prompts as versioned files (no text changed); `PROMPT-AUDIT.md` (report only; changes wait for name shielding). Review blocked once (hook off-switch, gate passing on a lost score): fixed.
- **1.1 Fixes.** No built-in markup (decision 19; migration 0050 clears a stored 12 where never changed, with an audit entry per company); To do evaluates every open RFQ, pages beyond 100, shows the true count; place rows get their context from the route; Aqeel card clicks logged `via aqeel`; the compare pill says what is true. Review blocked the migration's undo claim: fixed.
- **1.2 Never ask twice.** A confirmation remembered per RFQ and carried (same RFQ, field and words), with Undo; matched to the customer's request from independent mails; the customer's reply to a sent question answers a place question; one dependency map; claim on action; "Same as RFQ-n"; Send all through the one Send route. Review blocked three points (question never sent, a carry surviving an edit, an independence check that could not work): fixed.
- **1.3 Learning L2 and the suggested stage.** Entries, settings list, Revoke, Pause, silent measurement, the "Recommended, from N earlier reviews" stage with Edit and `accepted_as_shown`; wired for places, customer name and pick, image words; never price, coverage, sanctions, approval or image numbers; entries never reach a prompt. Review blocked four points (a GET that wrote, a price-bearing suggestion, edits not resetting, a false note): fixed.
- **1.4 Data.** Outcome and reason on every closed RFQ and partner quote, code lists as tables, a data dictionary for 96 tables and 1130 columns with a gate test, provenance, duplicate flags (never merged), the Owner's dataset export (no mail text; canary test). Review blocked five points over two reviews (a GET that wrote, mail text in the export classes, an unknown currency able to break intake, a time-zone check, rate-sheet words): fixed.
- **1.5 Colleagues, cargo fit, LCL digest, switches.** Ask a colleague (inside addresses only; no model reads the reply; a Manager sees none of it); cargo facts read by rules and flagged as plain facts against one table of limits with honest sources; a weekly LCL text per user, no prices or customer words, opened as a draft in their own mailbox; one new per-user ask-once switch. No model prompt changed. Review blocked three points (a colleague's reply could reach the customer-answer reader; a Manager could read the questions; the digest could carry typed place text): fixed.
- **1.6 Report only.** `docs/records/PRICE-PROPOSALS.md`: 30 rows, every place a price or markup is proposed or defaulted, with where each figure comes from. Nothing built.

## Stops and why
- **STOP (W4): the grouped recording run.** Evals fell after the planner was re-recorded with the new choice (`aqeel-plan` 121/122 to 125/128, `aqeel-answer` 89/90 to 99/102). Details, the three planner misses and the options: `RECORDING-RUN-BATCH1.md`. The baseline was not accepted; the work is on `wip/batch1-recording-run`; `main` is as committed after round 1.5. The enquiry recording (cargo facts by the model) was not run.
- No other stop. Items judged not to need one are in REVIEW-LATER (defaults chosen) and below.

## Scoreboard (replay, no live cost, `main` at fba525e; baseline equal)
sorter A 40/40, B 40/40, C 39/40, D 38/40 (pins); enquiry 82/82; mail-classify 7/7; plain-request 1/1 and 10/10 (Aqeel); customer-answer 40/40; mood-read 29/29; partner-quote 57/57; partner-quote-fresh 9/29 (31%, a baseline, 1 pending re-record); partner-quote-heldout pending (25 pending re-record, no score); vision-read 141/167 fields (84.4%, 22 cases, English and Arabic); aqeel-plan 121/122; aqeel-answer 89/90; aqeel-polish 20/20.

## Click count (one basis: the claim counts until it is gone; measured by `click-count.spec.ts`)
| Case | Before (53a9311, claim pressed) | After |
|---|---|---|
| (a) plain, known customer, text replies | 8 | 7 |
| (b) new customer | 9 | 8 |
| (c) reply is a scanned image | 9 | 8 |
| (d) customer revises after the first quotation | 7 (carry off) | 6 |
Case (d) is measured with a test-only set-up because a sent quotation cannot be replaced after a customer revision (open item below).

## Model spend
Batch 1 live calls: **140, USD 0.047** (the Aqeel recording above; stopped). Cap was 800 calls or USD 3.00. No other live call this batch (evals replay at no cost).

## Open for the owner (full list: `docs/records/REVIEW-LATER.md`, 110 rows; the OWNER DECISION rows are)
1. The recording run (above): accept lower scores, improve and record again, or wait for name shielding; whether the model should read cargo facts at all.
2. A sent quotation cannot be replaced after a customer revision (touches Send and price): a new decision is needed. **Resolved in round 2.2 of batch 2 by decision 53** (a revision opens on the RFQ when the customer's change is applied; the new version is made through Review the price and sent; the earlier one is marked replaced): see `docs/records/REVIEW-LATER.md` rows of 2.2.
3. The customer's answering sentence (300 characters) is stored with the RFQ (decisions 13, 33); a coverage answer carries across partners when the sentence is identical; carry rules.
4. The Settings list of learned entries: default now a label and a hash, no customer or partner words.
5. The Owner's export: business names exported by default (contact names opt-in); the `UK` to `GB` rewrite has no per-row audit; a non-ISO currency (RMB) in a partner mail drops the quote to "needs a person" (an alias map is a product choice); the colleague answer figure and person ids are class `export`.
6. `/account/lcl-digest` is a settings-like page (decision 18 says ask-once answers are not in settings); the stop-gap that lets a `planner: false` choice be changed while Aqeel is on (decisions 39 and 51); no guide written for the new features until the recording run.
7. `docs/records/PRICE-PROPOSALS.md`: rule on each row before the pricing round (rows 8, 20 and 3 especially).
8. Manual: `LEARNING_KEY` for the real host (END-CHECKLIST 1.4b).

Checked against DECISIONS.md: decisions 43 to 52 are added and built (45 Send all, 46 suggested stage, 47 data and export, 48 colleague, 49 cargo flags, 50 LCL digest, 51 switches; 44(c) only what changed is re-asked, with the sent-quotation gap above; 52 English first applied to new specs; the pipeline itself still runs the full suite in both languages: [unverified] that the owner wants it changed). Nothing is sent by itself; no mail text is stored or read by a model that decisions 13 and 33 forbid; nothing about price is learned, carried or suggested. The one stop (evals) is reported.
