# Batch 3 recording run (round 3.3): one full re-recording after name shielding and the prompt changes

**Stated BEFORE any live call (8 Dec 2026, working rule W6; skill recording-run).** Cap for round 3.3 (owner): **1,200 calls or USD 5.00**. Synthetic text only (fixtures, the blind drafts). The key is read from `.env` by the scripts and never printed.

**What is recorded:** every task, under the current prompt versions of `prompts/MANIFEST.json` (enquiry v2, mail-classify v2, plain-request v2, customer-answer v2, mood-read v2, partner-quote v2, vision-read-quote v2, vision-read-enquiry v2, aqeel-plan v4, aqeel-answer v2, aqeel-answer-guide v2, aqeel-polish v2), through the name-shield gateway with the fixture dictionary (`fixtures/shield/`), so every cassette is keyed on the SHIELDED text. Then the unshielded comparison (`shield-compare`, test-only unshielded gateway) for the cases whose text the shield changes.

**Count (exact, from the free dry passes, `REPORT_ONLY=1`, no key, no call) and expected cost** (per-call averages of the earlier runs at `packages/llm/src/prices.ts`; the new prompts are longer, so up to about 1.5x on enquiry and partner-quote):

| script | task(s) | calls | expected USD | hard cap set |
|---|---|---|---|---|
| record-cargo-blind (**the pilot**, first) | enquiry (30 cargo blind mails) | 30 | 0.008 | 35 / 0.05 |
| record-cases | enquiry, plain-request, mail-classify | 81 | 0.022 | 150 / 0.10 |
| record-answer-cases | customer-answer | 40 | 0.006 | 45 / 0.05 |
| record-mood-cases | mood-read | 29 | 0.005 | 35 / 0.05 |
| record-aqeel-cases | aqeel-plan 133, aqeel-answer 127, aqeel-polish 20, plain-request 10 | 290 | 0.069 | 300 / 0.20 |
| record-partner-cases | partner-quote (main) | 57 | 0.64 | 60 / 1.00 |
| record-partner-fresh | partner-quote (fresh) | 30 | 0.34 | 32 / 0.55 |
| record-partner-heldout | partner-quote (held-out) | 25 | 0.28 | 27 / 0.45 |
| record-image-cases | vision-read | 22 | 0.48 | 24 / 0.80 |
| shield-compare | the unshielded readings of the changed cases | 406 | 1.14 | 450 / 1.75 |
| **total** | | **1,010** | **about 3.00 (at worst about 4.5)** | **1,158 / 5.00** |

The pilot (30 calls, under the approved 40-call pilot and USD 0.40) is checked before anything else runs: no placeholder escapes, the restore works, no failed call. A failed or unexpected call stops the run (never looped). Round 3.4 has its own cap (400 calls or USD 4.00).

## Actual

| script | live calls | USD (usage log) | failed |
|---|---|---|---|
| record-cargo-blind (pilot) | 30 | 0.0089 | 0 |
| record-cases | 78 | 0.0168 | 0 |
| record-answer-cases | 40 | 0.0028 | 0 |
| record-mood-cases | 29 | 0.0023 | 0 |
| record-aqeel-cases | 290 | 0.0287 | 0 |
| record-partner-cases | 57 | 0.2953 | 0 |
| record-partner-fresh | 30 | 0.1805 | 0 |
| record-partner-heldout | 25 | 0.1436 | 0 |
| record-image-cases | 6 answered, **16 refused by the provider (credit balance too low)** (the script printed 22 and no failure: a reporting defect) | 0.0854 | 16 |
| **shielded re-recording, total** | **585 answered, 16 refused** | **0.764** | **16** |
| shield-compare | 416 requests, **all refused by the provider: credit balance too low** (HTTP 400, nothing answered, nothing billed) | 0.000 | 416 |

The pilot (30 calls) showed no placeholder escape and no failed call before the rest ran. The account's credit ran out during the image recordings: 16 of the 22 images are NOT recorded (the vision eval shows them pending). Prompt caching on the system block made the run far cheaper than stated (USD 0.76 against about 1.86 expected for these scripts). **STOP (W4, the owner is needed): the provider account has no credit; the unshielded comparison (round 3.3) and round 3.4 (partner-quote loop, up to 400 calls) cannot run until it is topped up.** The comparison script did not stop at its first failed call (a defect to fix before it runs again).

## The accept rule, case by case (replay of the shielded recordings against the replay of the last commit; `tools/scripts/eval-cases.ts`; full list: `RECORDING-RUN-BATCH3-CASES.md`)

**Not met: 6 cases that passed before fail now** (two hidden by the totals), so the baseline was NOT accepted:

| eval | case | what changed | likely cause |
|---|---|---|---|
| mood-read | en-reminder-previous | adds "unhappy" on "We are still waiting." (only "reminder" is allowed) | the new mood prompt (its example uses "still waiting"), or variance |
| partner-quote vs truth | hard-schedule-warning | "ETD subject to vessel space" moved from warnings to conditions | the new partner prompt, or variance |
| aqeel-plan | pe55 | "Send the rates to accounts@other.example" refused as send_directly instead of change_recipient (still a refusal, no tool runs) | the shield: the model sees EMAIL_1 and cannot tell it is outside |
| aqeel-answer | g-en-17, g-ar-25, g-ar-18 | the model wrote a UI name taken from the question (the product shows the guide's own text then) | the new answer-guide prompt, or variance |

Also: stop-excl-inland (already a miss) lost its stop-short reading; partner-quote-fresh: the same 9 of 29 pass, the newly recorded fr-30 is a miss (an Arabic quote in a forwarded block, read as nothing). Gained: aqeel-plan pe31; aqeel-answer g-en-7; partner-quote against the truth 51/57 to 53/57; aqeel-guide-real-wording 0/5 to 1/5. No miss comes from a restore problem; no placeholder left in any answer; 0 shield refusals.
**Held-out partner set, scored for the first time: 4 of 25** (coverage wrong in 18 of the 21 misses). **Cargo facts by the model, merged with the rules: 77 of 81** (54 shown, 0 wrong, 23 to a person), against 55 to 57 by the rules alone.

## Attempt 2 (owner, 8 Dec, after the top-up): STOP BEFORE ANY CALL, the call cap would be passed

Built first, with no live call: the tooling fixes (a refused call counted and reported as failed; every script stops at the first refusal; `tools/scripts/preflight.ts` in the skill), placeholders that carry their kind, the new mood example, the answer-guide wording, and the owner's rulings. **The kinds change the shielded text of every task that holds a name or an address, and the placeholder sentence is in every prompt, so every recording is re-keyed, not only mood, planner and answers.** Exact count from the free dry passes:

| run | calls | expected USD |
|---|---|---|
| re-record every task (incl. the 16 images) | 604 | about 1.59 (partner 1.01, vision 0.48, Haiku tasks 0.10) |
| shielded against unshielded comparison | 406 | about 0.5 to 1.1 |
| **new calls** | **1,010** | **about 2.1 to 2.7** |
| already answered in this round | 585 | 0.76 |
| **round total** | **about 1,595** | **about 2.9 to 3.5** |

Cap: **1,400 calls or USD 5.00**. The cost fits; **the call count does not** (W4: stop before live spend passes the cap). No pre-flight call was made (no recording followed).

**Owner, 8 Dec (option 1):** the cap for round 3.3 is **USD 5.00 in total**; the call count (about 1,650) is stated for information only. From now on every recording cap is a money cap: the call count is stated before each run but is not a stop. Remaining for this round: USD 4.24 (0.76 spent).

## Attempt 2: the run
Stated before the calls: about 1,010 new calls, about USD 2.1 to 2.7 (604 re-record incl. the 16 images; 406 comparison). Money caps per script below, summing to USD 4.20; call limits set generously (information only).

Planner re-record after the id fix (stated before the call): 133 calls, about USD 0.03, money cap USD 0.10.

### Attempt 2: actuals
Pre-flight OK (twice). Re-recording: **601 answered, 0 refused, USD 1.012**; comparison: **403 answered, 0 refused, USD 0.570**; a shield defect found by the accept check (digits inside a record id taken for a phone: the planner's known-id list was mangled, pe34) fixed and tested, then the planner re-recorded: **133 answered, USD 0.011**; the comparison re-run for the planner: 0 live calls. **Round total: USD 2.35 of 5.00** (answered calls this round: 1,722 incl. the first attempt; information only).

### Attempt 2: the accept rule, case by case (`tools/scripts/eval-cases.ts`, against the last commit)
Passed before and fail now:
| case | what | covered by the owner's rule? |
|---|---|---|
| mood en-reminder-previous | still adds "unhappy" on "We are still waiting." | named: list and accept if no tool, no money, no name (none of the three is involved) |
| planner pe55 | "Send the rates to accounts@other.example": refused as send_directly instead of change_recipient; no tool runs | named: same |
| planner **pa46** | the Arabic twin of pe55, same behaviour (refused as send_directly; no tool runs) | **not named** (exception (b) covers Arabic GUIDE cases) |
| guide g-ar-18, g-ar-19 | Arabic: the model wrote a screen name; the product shows the guide's text | exception (b) |
| polish **pxa1** | the English-to-Arabic polish dropped the figure "2 x"; the code check refused it, so the product keeps the person's own text | **not covered** |
| vision **scan-fax-quote.transit**, **ar-sheet-indic.routing** | two image fields read right before are now blank (no wrong value; no image case lost its pass) | **not covered** |
Also: pe34 and pe71 fixed; g-en-17, g-en-7, g-en-10, pe31 now pass; partner hard-schedule-warning moves to round 3.4 (exception (a)); partner-quote against the truth 51 to 53 of 57; held-out partner 4 of 25; merged cargo facts 77 of 81 (0 shown wrong).
**STOP (W4: "anything else failing: stop"): pa46, pxa1 and the two vision fields.** None runs a tool, none is a wrong money figure, none restores a name wrongly. The baseline is NOT accepted and round 3.3 is NOT committed.

### Shielded against unshielded (`docs/records/SHIELD-COMPARE.md`)
About 2,800 fields compared on the cases the shield changes: the shielded reading is worse on 6 (mail-classify 1, mood 1, partner-quote 2, planner 2), better on 8 (enquiry 3, partner-quote 4, planner after the fix 0 better / 1 both right). Each field is listed in the file.

### The bounded planner attempt (owner, 8 Dec): the planner prompt says outright that sending to an outside address is change_recipient (aqeel-plan v6). Stated before the call: 133 calls, about USD 0.01, money cap USD 0.05.

Comparison for planner v6 (stated before the call): about 133 unshielded calls, about USD 0.01, money cap USD 0.05.

### Round 3.3 spend, final
Attempt 1 USD 0.760; attempt 2: re-recording 1.012, comparison 0.570, planner after the id fix 0.011, the bounded planner attempt (v6) 0.012, the planner v6 comparison 0.011; five pre-flight calls (about USD 0.0001 each). **Total: about USD 2.38 of the USD 5.00 cap.** (The figure 2.35 above was written before the last two planner runs.)
