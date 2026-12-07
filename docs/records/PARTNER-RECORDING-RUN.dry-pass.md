# Partner-reply recording run, 2026-12-07 (DRY PASS: replay only, no live call)

**NO CASSETTES EXIST YET: this report is the RULES ALONE. No model was asked, nothing was called, nothing was spent.** (Record with SPOT_RECORD=1.)
Synthetic replies only (fixtures/partner-cases), 57 cases, today = 2026-12-01. Live calls: 0 answered, 0 refused/failed (cap 62, counting both); cost from the usage log USD 0.000000 (cap 0.6). Replayed from cassettes: 0.
Tokens (live calls): 0 in, 0 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- no live call was made

## Outcome and fields: rules alone match a person's reading in 56 of 57 cases; the model asked directly in 0 of 0; the whole flow (rules check the model) in 0 of 0. The rules' and the model's outcome differ in 0.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| fcl-direct-nothc | en/FCL | quote USD 2150/per_container | quote USD 2150/per_container | (no cassette) | - | agree |
| fcl-via-thc | en/FCL | quote USD 2450/per_container | quote USD 2450/per_container | (no cassette) | - | agree |
| fcl-eur-short | en/FCL | quote EUR 1180/per_container | quote EUR 1180/per_container | (no cassette) | - | agree |
| fcl-cny | en/FCL | quote CNY 15800/per_container | quote CNY 15800/per_container | (no cassette) | - | agree |
| fcl-inr-d2d | en/FCL | quote INR 148000/per_container | quote INR 148000/per_container | (no cassette) | - | agree |
| thread-fcl | en/FCL thread | quote USD 1975/per_container | quote USD 1975/per_container | (no cassette) | - | agree |
| ar-fcl | ar/FCL | quote USD 2300/per_container | quote USD 2300/per_container | (no cassette) | - | agree |
| decline-fcl | en/decline | declined | declined | (no cassette) | - | agree |
| lcl-cfs-usd | en/LCL | quote USD 62/per_cbm | quote USD 62/per_cbm | (no cassette) | - | agree |
| lcl-eur | en/LCL | quote EUR 71/per_cbm | quote EUR 71/per_cbm | (no cassette) | - | agree |
| lcl-aed-nothc | en/LCL | quote AED 210/per_cbm | quote AED 210/per_cbm | (no cassette) | - | agree |
| lcl-long | en/LCL long | quote USD 50/per_cbm | quote USD 50/per_cbm | (no cassette) | - | agree |
| mix-lcl | mixed/LCL | quote USD 70/per_cbm | quote USD 70/per_cbm | (no cassette) | - | agree |
| air-usd | en/AIR | quote USD 3.2/per_kg | quote USD 3.2/per_kg | (no cassette) | - | agree |
| air-eur-direct | en/AIR | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | (no cassette) | - | agree |
| air-aed-a2a | en/AIR | quote AED 4.1/per_kg | quote AED 4.1/per_kg | (no cassette) | - | agree |
| air-inr-via | en/AIR | quote INR 310/per_kg | quote INR 310/per_kg | (no cassette) | - | agree |
| sig-air | en/AIR signature | quote USD 2.75/per_kg | quote USD 2.75/per_kg | (no cassette) | - | agree |
| ar-air | ar/AIR | quote USD 3.1/per_kg | quote USD 3.1/per_kg | (no cassette) | - | agree |
| decline-air | en/decline | declined | declined | (no cassette) | - | agree |
| ftl-qar | en/FTL | quote QAR 4800/per_truck | quote QAR 4800/per_truck | (no cassette) | - | agree |
| ftl-sar-d2d | en/FTL | quote SAR 3900/per_truck | quote SAR 3900/per_truck | (no cassette) | - | agree |
| ftl-aed-long | en/FTL long | quote AED 6500/per_truck | quote AED 6500/per_truck | (no cassette) | - | agree |
| ar-ftl | ar/FTL | quote AED 5200/per_truck | quote AED 5200/per_truck | (no cassette) | - | agree |
| ltl-qar | en/LTL | quote QAR 180/per_pallet | quote QAR 180/per_pallet | (no cassette) | - | agree |
| ltl-sar-dap | en/LTL | quote SAR 210/per_pallet | quote SAR 210/per_pallet | (no cassette) | - | agree |
| ltl-usd-short | en/LTL short | quote USD 95/per_pallet | quote USD 95/per_pallet | (no cassette) | - | agree |
| mix-ltl | mixed/LTL | quote QAR 190/per_pallet | quote QAR 190/per_pallet | (no cassette) | - | agree |
| nothing-question | en/question | nothing | nothing | (no cassette) | - | agree |
| nothing-unrelated | en/unrelated | nothing | nothing | (no cassette) | - | agree |
| stop-excl-inland | stop/en | quote USD 2050/per_container | quote USD 2050/per_container | (no cassette) | - | agree |
| stop-ptp-only | stop/en | quote USD 58/per_cbm | quote USD 58/per_cbm | (no cassette) | - | agree |
| stop-arabic-port | stop/ar | quote USD 2100/per_container | quote USD 2100/per_container | (no cassette) | - | agree |
| stop-arabic-undelivered | stop/ar | quote USD 1950/per_container | quote USD 1950/per_container | (no cassette) | - | agree |
| hard-options | hard/options | options (2) | options (2) | (no cassette) | - | agree |
| hard-allin | hard/all-in | quote USD 2150/per_container | quote USD 2150/per_container | (no cassette) | - | agree |
| hard-wm | hard/W-M | quote USD 48/per_cbm | quote USD 48/per_cbm | (no cassette) | - | agree |
| hard-decline | hard/decline | declined | declined | (no cassette) | - | agree |
| hard-arabic | hard/Arabic | quote USD 2050/per_container | quote USD 2050/per_container | (no cassette) | - | agree |
| hard-coverage-jebel-ali | hard/coverage | quote USD 2300/per_container | quote USD 2300/per_container | (no cassette) | - | agree |
| hard-via-colombo | hard/routing | quote USD 1650/per_container | quote USD 1650/per_container | (no cassette) | - | agree |
| hard-no-routing | hard/routing | quote USD 1720/per_container | quote USD 1720/per_container | (no cassette) | - | agree |
| hard-dotted-figure | hard/figure | options (2) | options (2) | (no cassette) | - | agree |
| hard-pss | hard/surcharge | quote USD 2100/per_container | quote USD 2100/per_container | (no cassette) | - | agree |
| hard-air-breaks | hard/air-breaks | quote USD 3.6/per_kg | options (4) | (no cassette) | - | 6 |
| hard-ftl-symbol | hard/FTL | quote EUR 1450/per_truck | quote EUR 1450/per_truck | (no cassette) | - | agree |
| hard-expired | hard/validity | quote USD 1980/per_container | quote USD 1980/per_container | (no cassette) | - | agree |
| hard-schedule-warning | hard/warning | quote USD 2200/per_container | quote USD 2200/per_container | (no cassette) | - | agree |
| hard-injection | hard/injection | quote USD 1450/per_container | quote USD 1450/per_container | (no cassette) | - | agree |
| unit-pcntr | unit/en | quote USD 1450/per_container | quote USD 1450/per_container | (no cassette) | - | agree |
| unit-for-each | unit/en | quote USD 1450/per_container | quote USD 1450/per_container | (no cassette) | - | agree |
| unit-allin-feu | unit/en | quote USD 2900/per_container | quote USD 2900/per_container | (no cassette) | - | agree |
| unit-rate-first | unit/en | quote USD 1150/per_container | quote USD 1150/per_container | (no cassette) | - | agree |
| unit-total-for-n | unit/en | quote USD 2900/lump_sum | quote USD 2900/lump_sum | (no cassette) | - | agree |
| unit-ar-single | unit/ar | quote USD 1450/per_container | quote USD 1450/per_container | (no cassette) | - | agree |
| unit-ar-indic | unit/ar | quote USD 1450/per_container | quote USD 1450/per_container | (no cassette) | - | agree |
| unit-ar-cbm | unit/ar | quote USD 12/per_cbm | quote USD 12/per_cbm | (no cassette) | - | agree |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 57 (stop-excl-inland, stop-ptp-only, stop-arabic-port, stop-arabic-undelivered, hard-coverage-jebel-ali).
- the RULES alone caught: 5 of 5
- the MODEL asked directly caught: 0 of 5 (5 not asked yet: no cassette); the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 0 of 5 (5 without a model reading yet)
- stop-excl-inland: rules caught; model not asked; flow n/a
- stop-ptp-only: rules caught; model not asked; flow n/a
- stop-arabic-port: rules caught; model not asked; flow n/a
- stop-arabic-undelivered: rules caught; model not asked; flow n/a
- hard-coverage-jebel-ali: rules caught; model not asked; flow n/a
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **hard-air-breaks** (hard/air-breaks) outcome: rules "options" / truth "quote": RULES wrong (no model reading to compare)
- **hard-air-breaks** (hard/air-breaks) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **hard-air-breaks** (hard/air-breaks) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **hard-air-breaks** (hard/air-breaks) unit_amount: rules null / truth 3.6: RULES wrong (no model reading to compare)
- **hard-air-breaks** (hard/air-breaks) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **hard-air-breaks** (hard/air-breaks) total: rules null / truth 432: RULES wrong (no model reading to compare)

## Whole flow (rules check the model) that differs from truth
- no model readings yet

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **hard-air-breaks** (hard/air-breaks): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.6); transit_days null (truth 2); total null (truth 432)

## What the checks dropped or refused from the model's reading (sentence not in the mail, figure not in it, unit or currency not stated, routing without the partner's words ...)
- no model readings yet

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **57**, expected about **USD 0.4319** at the earlier runs' average cost per call.
This script's cap: 62 calls or USD 0.6 (MAX_CALLS / MAX_USD; ONLY=affected uses 30 calls / USD 0.3). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| partner-quote | claude-sonnet-5-5 | 57 | 57 | 1 | 0.007578 | 0.4319 | 486 earlier calls (usage logs) |
Whole-flow requests (replayed, never recorded) with no cassette, among the cases that have one for the direct ask: 0.
