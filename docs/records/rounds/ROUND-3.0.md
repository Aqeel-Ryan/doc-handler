# Round 3.0: follow-ups from batch 2

8 Dec 2026, batch 3. Decisions 58 to 66 were added before the round (commit `ca23f90`). The project's own agents (the review agent and the permission-enforced blind-set writer) are available in this session; no restart was needed.

## What was done
- **Cargo rules, negations** [verified: `packages/intake/test/cargo-facts.unit.test.ts`, 30 tests; blind report run before and after]. "Stackable: NO.", "stackable? nope", "Stackable - no", "Stackable: N" read as not stackable; "no reefer needed", "Reefer: no", "not temperature controlled", "no refrigeration needed", "not frozen" give no temperature; "not DG", "DG: no", "Hazardous: No", "No hazmat" give no dangerous-goods fact. A negation counts only for the fact it binds to (before the word in the same clause, or the forms "X not required / needed / allowed", "X: no"). **A fact the rules are unsure of is not shown** (a negation in a stackable clause that no pattern settles gives no stackable fact, never "true"). Blind set (rules, no model): **55 to 57 of 81**; stackable wrong 2 to 0; temperature false positives 2 to 0; the floor of `cargo-facts-blind` raised to 57.

  | Fact | Before: caught / wrong / false pos. | After |
  |---|---|---|
  | Piece size | 20 / 0 / 0 | 20 / 0 / 0 |
  | Piece weight | 6 / 0 / 0 | 6 / 0 / 0 |
  | Stackable | 14 / 2 / 0 | 16 / 0 / 0 |
  | Dangerous goods | 10 / 0 / 0 | 10 / 0 / 0 |
  | Temperature | 5 / 3 / 2 | 5 / 3 / 0 |
  | Total | 55 of 81 | 57 of 81 |

- **Decision 64, one rule in every reader** [verified: kernel and sourcing unit tests, the db tests of tariff, rates, partner-outcome, sourcing-api]. A kernel list `ASSUMED_CURRENCY_WORDS`: `$` is USD; `dirham(s)`, `Dh`, `Dhs`, bare `درهم` are AED. `canonicalCurrency` applies it, so the quote rules, the model's currency field, the image tables, the hand-typed price and charge lines, the option currency box, the rate sheets and the tariff all follow it. `US$`, `USD$` and "UAE dirham" name the currency and are not marked; a mail that names USD or AED anywhere marks none of its figures. **Other ambiguous words still go to a person**: a bare "dollar(s)" and a bare Arabic "دولار" are no longer read as USD (they were, by the older reader); `A$`, `C$`, `HK$`, `S$` and a "$" right after another code ("CAD $1,450") are never an assumed USD. The mark is set at one place (`packages/sourcing/src/quote/assumed.ts`, applied in `readPartnerReply` and to image readings), stored as evidence key `currency_assumed` (no migration), removed when a person changes the currency; the price step shows **"(read from $)"** or **"(read from dirham)"** beside the figure in Prices received, the options list and the Compare row; no new click; the currency stays editable.
- **A plain "yes"** [verified: `packages/answers/test/answers.db.test.ts`]: recorded as Won by itself only when its thread headers name the LATEST version's sent quotation, choice 3 is "record as won", and the RFQ is open and unchanged since; otherwise it goes to a person, whatever choice 3 says (one version included).
- **Choice 3 "ask me first" and "Clear sign-in limits" Admin only**: accepted by the owner; nothing changed.
- **Decision 65** accepted as built (no markup, profit or margin figure in the accounts document; asserted). **Decision 66** [verified: `apps/api/test/booking-api.db.test.ts`; `e2e/specs/after-won.spec.ts` 18 passed, en and ar]: beside each hand-over download, **Prepare mail** makes a draft to one address inside the company (the "Ask a colleague" inside check), with the PDF attached (made at draft time and stored, so Send carries the bytes read), template words, the sender's footer, timeline and audit; sent only when the coordinator presses Send, through the one Send route (`prepare.ts` branch). An outside address is refused at draft, at a Cc edit and at Send. Migration `0066_handover_mail.sql` (message kind `handover`; an attachment may be a generated PDF), pinned.
- **Charge lines** [verified: `quote-read.unit.test.ts`, `compare.db.test.ts`, `rates/test/price.unit.test.ts`, `quoting/test/tariff.unit.test.ts`]: per container, per kg, per pallet and per truck with no RFQ figure are not worked out and a sentence asks a person ("Handling: the RFQ has no pallet count, so this charge is not worked out: ask the customer or enter it."); per cbm with neither volume nor weight likewise. The LCL minimum of 1 cbm stays and is shown as a note on read quotes, rate-sheet steps and destination-tariff lines. An option with such a charge is **never marked Lowest price** (W3 blocking fix).
- **Guide cases** [verified: `packages/aqeel/test/replay.unit.test.ts`]: the real wording of the five reworded questions is back as `GUIDE_REAL_WORDING_CASES` (eval `aqeel-guide-real-wording`, 0/5, known misses until recorded in round 3.3). The two Arabic questions were written anew: the original Arabic wording was never committed. **254 orphaned planner recordings deleted** (122 of prompt v1, 132 of v2); the 133 the cases use stay.
- **DECISIONS.md wording** corrected (Owner's list without "quote validity"; the "Passed on by me" line points at decision 38 as built), dated. **LCL digest spec**: Aqeel is switched back on in `finally`.
- Rows for decisions 58, 64, 65, 66 added to `DECISIONS-TESTS.md`; the data dictionary regenerated.

## Evals (replay, no live cost)

| eval | before (batch 2) | after | note |
|---|---|---|---|
| partner-quote | 57/57 | 57/57 | two case expectations corrected to decision 64 |
| vision-read | 141/167 (84.4%) | 134/160 (83.8%) | `wa-arabic`: 9 compared fields become 2, all still right; no other case moved |
| cargo-facts-blind | 55/81 | 57/81 | floor 57 |
| aqeel-guide-real-wording | - | 0/5 | new, known misses |
| every other eval | | unchanged | sorter A 40, B 40, C 39, D 38; enquiry 82/82; customer-answer 40/40; aqeel-plan 132/133; aqeel-answer 120/122 |

**W4 item for the owner (an eval score fell and the baseline was accepted):** decision 64 names only "$" and "dirham", and the order says other ambiguous currency words still go to a person, so a bare Arabic "دولار" (the word "dollar") now goes to a person. Three cases encoded the old USD reading: `unit-ar-single`, `unit-ar-indic` (truth and the recorded expectation changed to "one option, currency blank"; the rules alone now read nothing there) and `wa-arabic` (truth: options). The fall of vision-read is arithmetic (fewer fields compared, every one still right). Both review passes agreed it is the ordered rule, not a worse reading. I did not stop, because the change is the order's own words; **you may rule otherwise**: "دولار" is how "$" is written in Arabic text. Undo: add `دولار` to `ASSUMED_CURRENCY_WORDS` and restore the three cases from `ca23f90`. Side effect: on the options path the partner's transit days and unit are not carried when the person picks the figure.

## W3 review
First pass: **BLOCKED**, one finding: an option with a charge whose quantity is not stated could still be marked Lowest price (the charge simply left out). Fixed (`build.ts`: never marked, reason "A charge in it has no quantity in the RFQ, so its price is not complete: it is never marked Lowest price until the quantity is entered.", en and ar; test). Non-blocking, all fixed or logged: model currency through `canonicalCurrency` (fixed); "CAD $1,450" read as an assumed USD (fixed, tested); cargo negations bound to the wrong fact and far negations missed (fixed, five tests); a Manager saw hand-over mail addresses (fixed); migration 0066 not pinned (fixed); W/M with one figure (owner question); retention of the stored hand-over PDF (owner question); "euro(s)" read only next to a figure; the Arabic "real wording" written anew; `observed.json` edited by a script of this round (round 3.3 rewrites it).
Second pass: **PASS**, no blocking finding. Non-blocking, logged in REVIEW-LATER: an option with a missing quantity is still `complete` (can be chosen without an acknowledgement, still ranked; owner question, price); the note is raised for lines in sections the option does not price; "we can try $1,450" loses the price (nothing wrong read); the kernel's assumed-mark keeps its own `$` pattern; no Manager assertion; "AED $" now reads AED. The two-space and lower-case "cad $" case was fixed and tested.

## Click counts (W8: the claim counts until it is gone)
No flow changed in this round; `click-count.spec.ts` ran in the pipeline [verified]: (a) 7, (b) 8, (c) 8, (d) 6, as in batch 2. Screen changes are measured from round 3.2.

## Defaults and questions
`docs/records/REVIEW-LATER.md`, rows dated 2026-12-08 (3.0, 3.0 W3 review, 3.0 W3 re-review): the W4 judgment above; decision 64 defaults; the plain-yes rule; charge quantities; hand-over mail defaults; cargo negation; guide cases; **owner decisions**: W/M with one figure; the hand-over PDF's retention; an option with a missing quantity counted complete. New Arabic (AI-written) listed in `docs/LATER-ARABIC.md`. No manual step added to END-CHECKLIST.

Checked against DECISIONS.md: touched 5, 12, 13, 19, 36, 42, 47, 48, 49, 52, 53, 57, 58, 64, 65, 66 and the Manager role definition; conflicts none; no test: 58 (a statement of scope), 19 (an absence, by nature); partial: 64 (the "read from $" mark has no browser assertion); not covered by a decision: none (the plain-yes rule and the charge quantities are the owner's order of this round).

Pipeline [verified, one run on this tree]: lint, typecheck, unit 2433 tests (154 files), Arabic gate 8, evals OK, db 1396 tests (133 files), browser 392 passed 5 skipped (en full; ar short check of 9 specs). PIPELINE OK.
