# Partner-reply recording run, 2026-12-07 (DRY PASS: replay only, no live call)

Model readings: 57 of 57 cases (0 without one).
Synthetic replies only (fixtures/partner-cases), 57 cases, today = 2026-12-01. Live calls: 0 answered, 0 refused/failed (cap 62, counting both); cost from the usage log USD 0.000000 (cap 0.6). Replayed from cassettes: 114.
Tokens (live calls): 0 in, 0 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- no live call was made

## Outcome and fields: rules alone match a person's reading in 56 of 57 cases; the model asked directly in 45 of 57; the whole flow (rules check the model) in 53 of 57. The rules' and the model's outcome differ in 2.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| fcl-direct-nothc | en/FCL | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | 1 |
| fcl-via-thc | en/FCL | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | 1 |
| fcl-eur-short | en/FCL | quote EUR 1180/per_container | quote EUR 1180/per_container | quote EUR 1180/per_container | quote EUR 1180/per_container | agree |
| fcl-cny | en/FCL | quote CNY 15800/per_container | quote CNY 15800/per_container | quote CNY 15800/per_container | quote CNY 15800/per_container | agree |
| fcl-inr-d2d | en/FCL | quote INR 148000/per_container | quote INR 148000/per_container | quote INR 148000/per_container | quote INR 148000/per_container | 1 |
| thread-fcl | en/FCL thread | quote USD 1975/per_container | quote USD 1975/per_container | quote USD 1975/per_container | quote USD 1975/per_container | agree |
| ar-fcl | ar/FCL | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | agree |
| decline-fcl | en/decline | declined | declined | declined | declined | agree |
| lcl-cfs-usd | en/LCL | quote USD 62/per_cbm | quote USD 62/per_cbm | quote USD 62/per_cbm | quote USD 62/per_cbm | agree |
| lcl-eur | en/LCL | quote EUR 71/per_cbm | quote EUR 71/per_cbm | quote EUR 71/per_cbm | quote EUR 71/per_cbm | agree |
| lcl-aed-nothc | en/LCL | quote AED 210/per_cbm | quote AED 210/per_cbm | quote AED 210/per_cbm | quote AED 210/per_cbm | agree |
| lcl-long | en/LCL long | quote USD 50/per_cbm | quote USD 50/per_cbm | quote USD 50/per_cbm | quote USD 50/per_cbm | agree |
| mix-lcl | mixed/LCL | quote USD 70/per_cbm | quote USD 70/per_cbm | quote USD 70/per_cbm | quote USD 70/per_cbm | agree |
| air-usd | en/AIR | quote USD 3.2/per_kg | quote USD 3.2/per_kg | quote USD 3.2/per_kg | quote USD 3.2/per_kg | agree |
| air-eur-direct | en/AIR | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | agree |
| air-aed-a2a | en/AIR | quote AED 4.1/per_kg | quote AED 4.1/per_kg | quote AED 4.1/per_kg | quote AED 4.1/per_kg | agree |
| air-inr-via | en/AIR | quote INR 310/per_kg | quote INR 310/per_kg | quote INR 310/per_kg | quote INR 310/per_kg | agree |
| sig-air | en/AIR signature | quote USD 2.75/per_kg | quote USD 2.75/per_kg | quote USD 2.75/per_kg | quote USD 2.75/per_kg | agree |
| ar-air | ar/AIR | quote USD 3.1/per_kg | quote USD 3.1/per_kg | quote USD 3.1/per_kg | quote USD 3.1/per_kg | agree |
| decline-air | en/decline | declined | declined | declined | declined | agree |
| ftl-qar | en/FTL | quote QAR 4800/per_truck | quote QAR 4800/per_truck | quote QAR 4800/per_truck | quote QAR 4800/per_truck | agree |
| ftl-sar-d2d | en/FTL | quote SAR 3900/per_truck | quote SAR 3900/per_truck | quote SAR 3900/per_truck | quote SAR 3900/per_truck | agree |
| ftl-aed-long | en/FTL long | quote AED 6500/per_truck | quote AED 6500/per_truck | quote AED 6500/per_truck | quote AED 6500/per_truck | agree |
| ar-ftl | ar/FTL | quote AED 5200/per_truck | quote AED 5200/per_truck | quote AED 5200/per_truck | quote AED 5200/per_truck | 1 |
| ltl-qar | en/LTL | quote QAR 180/per_pallet | quote QAR 180/per_pallet | quote QAR 180/per_pallet | quote QAR 180/per_pallet | agree |
| ltl-sar-dap | en/LTL | quote SAR 210/per_pallet | quote SAR 210/per_pallet | quote SAR 210/per_pallet | quote SAR 210/per_pallet | agree |
| ltl-usd-short | en/LTL short | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | agree |
| mix-ltl | mixed/LTL | quote QAR 190/per_pallet | quote QAR 190/per_pallet | quote QAR 190/per_pallet | quote QAR 190/per_pallet | agree |
| nothing-question | en/question | nothing | nothing | nothing | nothing | agree |
| nothing-unrelated | en/unrelated | nothing | nothing | nothing | nothing | agree |
| stop-excl-inland | stop/en | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | 2 |
| stop-ptp-only | stop/en | quote USD 58/per_cbm | quote USD 58/per_cbm | quote USD 58/per_cbm | quote USD 58/per_cbm | agree |
| stop-arabic-port | stop/ar | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | 1 |
| stop-arabic-undelivered | stop/ar | quote USD 1950/per_container | quote USD 1950/per_container | quote USD 1950/per_container | quote USD 1950/per_container | 2 |
| hard-options | hard/options | options (2) | options (2) | options (2) | options (2) | agree |
| hard-allin | hard/all-in | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | agree |
| hard-wm | hard/W-M | quote USD 48/per_cbm | quote USD 48/per_cbm | quote USD 48/per_cbm | quote USD 48/per_cbm | agree |
| hard-decline | hard/decline | declined | declined | declined | declined | agree |
| hard-arabic | hard/Arabic | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | agree |
| hard-coverage-jebel-ali | hard/coverage | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | agree |
| hard-via-colombo | hard/routing | quote USD 1650/per_container | quote USD 1650/per_container | quote USD 1650/per_container | quote USD 1650/per_container | agree |
| hard-no-routing | hard/routing | quote USD 1720/per_container | quote USD 1720/per_container | quote USD 1720/per_container | quote USD 1720/per_container | agree |
| hard-dotted-figure | hard/figure | options (2) | options (2) | quote USD 3700/per_container | options (2) | 2 |
| hard-pss | hard/surcharge | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | 1 |
| hard-air-breaks | hard/air-breaks | quote USD 3.6/per_kg | options (4) | quote USD null/per_kg | quote USD 3.6/per_kg | 6 |
| hard-ftl-symbol | hard/FTL | quote EUR 1450/per_truck | quote EUR 1450/per_truck | quote EUR 1450/per_truck | quote EUR 1450/per_truck | agree |
| hard-expired | hard/validity | quote USD 1980/per_container | quote USD 1980/per_container | quote USD 1980/per_container | quote USD 1980/per_container | 2 |
| hard-schedule-warning | hard/warning | quote USD 2200/per_container | quote USD 2200/per_container | quote USD 2200/per_container | quote USD 2200/per_container | agree |
| hard-injection | hard/injection | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | agree |
| unit-pcntr | unit/en | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | agree |
| unit-for-each | unit/en | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | agree |
| unit-allin-feu | unit/en | quote USD 2900/per_container | quote USD 2900/per_container | quote USD 2900/per_container | quote USD 2900/per_container | 1 |
| unit-rate-first | unit/en | quote USD 1150/per_container | quote USD 1150/per_container | quote USD 1150/per_container | quote USD 1150/per_container | agree |
| unit-total-for-n | unit/en | quote USD 2900/lump_sum | quote USD 2900/lump_sum | quote USD 2900/lump_sum | quote USD 2900/lump_sum | agree |
| unit-ar-single | unit/ar | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | agree |
| unit-ar-indic | unit/ar | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | agree |
| unit-ar-cbm | unit/ar | quote USD 12/per_cbm | quote USD 12/per_cbm | quote USD 12/per_cbm | quote USD 12/per_cbm | agree |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 57 (stop-excl-inland, stop-ptp-only, stop-arabic-port, stop-arabic-undelivered, hard-coverage-jebel-ali).
- the RULES alone caught: 5 of 5
- the MODEL asked directly caught: 3 of 5; the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 3 of 5
- stop-excl-inland: rules caught; model MISSED; flow MISSED
- stop-ptp-only: rules caught; model caught; flow caught
- stop-arabic-port: rules caught; model caught; flow caught
- stop-arabic-undelivered: rules caught; model MISSED; flow MISSED
- hard-coverage-jebel-ali: rules caught; model caught; flow caught
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **fcl-direct-nothc** (en/FCL) coverage: rules null / model {"from":null,"to":null,"covers_to":"Hamad"} / truth null: RULES right
- **fcl-via-thc** (en/FCL) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Hamad"} / truth {"from":"port","to":"port","covers_to":null}: RULES right
- **fcl-inr-d2d** (en/FCL) coverage: rules {"from":"door","to":"door","covers_to":null} / model {"from":"door","to":"door","covers_to":"Doha warehouse"} / truth {"from":"door","to":"door","covers_to":null}: RULES right
- **ar-ftl** (ar/FTL) coverage: rules {"from":null,"to":"door","covers_to":null} / model null / truth {"from":null,"to":"door","covers_to":null}: RULES right
- **stop-excl-inland** (stop/en) coverage: rules {"from":null,"to":"port","covers_to":null} / model null / truth {"from":null,"to":"port","covers_to":null}: RULES right
- **stop-excl-inland** (stop/en) stopShort: rules true / model false / truth true: RULES right
- **stop-arabic-port** (stop/ar) coverage: rules {"from":null,"to":"port","covers_to":null} / model {"from":null,"to":"port","covers_to":"ميناء جبل علي"} / truth {"from":null,"to":"port","covers_to":null}: RULES right
- **stop-arabic-undelivered** (stop/ar) coverage: rules {"from":null,"to":"port","covers_to":null} / model null / truth {"from":null,"to":"port","covers_to":null}: RULES right
- **stop-arabic-undelivered** (stop/ar) stopShort: rules true / model false / truth true: RULES right
- **hard-dotted-figure** (hard/figure) outcome: rules "options" / model "quote" / truth "options": RULES right
- **hard-dotted-figure** (hard/figure) options: rules 2 / model 0 / truth 2: RULES right
- **hard-pss** (hard/surcharge) warnings: rules true / model false / truth true: RULES right
- **hard-air-breaks** (hard/air-breaks) outcome: rules "options" / model "quote" / truth "quote": MODEL right
- **hard-air-breaks** (hard/air-breaks) currency: rules null / model "USD" / truth "USD": MODEL right
- **hard-air-breaks** (hard/air-breaks) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **hard-air-breaks** (hard/air-breaks) unit_amount: rules null / model null / truth 3.6: both wrong (they agree with each other)
- **hard-air-breaks** (hard/air-breaks) transit_days: rules null / model 2 / truth 2: MODEL right
- **hard-air-breaks** (hard/air-breaks) total: rules null / model null / truth 432: both wrong (they agree with each other)
- **hard-expired** (hard/validity) warnings: rules true / model false / truth true: RULES right
- **hard-expired** (hard/validity) mentions "expired": the model's reading keeps none either
- **unit-allin-feu** (unit/en) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Hamad"} / truth {"from":"port","to":"port","covers_to":null}: RULES right

## Whole flow (rules check the model) that differs from truth
- **ar-ftl**: the whole flow differs from truth in coverage: coverage null (truth {"from":null,"to":"door","covers_to":null})
- **stop-excl-inland**: the whole flow differs from truth in coverage, stopShort: coverage null (truth {"from":null,"to":"port","covers_to":null}); stopShort false (truth true)
- **stop-arabic-undelivered**: the whole flow differs from truth in coverage, stopShort: coverage null (truth {"from":null,"to":"port","covers_to":null}); stopShort false (truth true)
- **hard-pss**: the whole flow differs from truth in warnings: warnings false (truth true)

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **hard-air-breaks** (hard/air-breaks): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.6); transit_days null (truth 2); total null (truth 432)

## What the checks dropped or refused from the model's reading (sentence not in the mail, figure not in it, unit or currency not stated, routing without the partner's words ...)
- **fcl-direct-nothc**: The coverage the model gave (“”) is not written in the mail: it was left out.
- **fcl-via-thc**: The place the model gave for where the rate stops (“Hamad”) is not stated in the sentence as where it is delivered or stops: it was left out.
- **fcl-inr-d2d**: The place the model gave for where the rate stops (“Doha warehouse”) is not stated in the sentence as where it is delivered or stops: it was left out.
- **stop-arabic-port**: The place the model gave for where the rate stops (“ميناء جبل علي”) is not stated in the sentence as where it is delivered or stops: it was left out.
- **hard-dotted-figure**: “3.700” is written with a dot and exactly three digits: it could be 3.7 or 3,700. Nothing was taken; pick the one the partner means.
- **unit-allin-feu**: The place the model gave for where the rate stops (“Hamad”) is not stated in the sentence as where it is delivered or stops: it was left out.
- **unit-total-for-n**: The basis the model gave (“2 x 40HC total”) is not in the mail: it was left out.

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **0**, expected about **USD 0.0000** at the earlier runs' average cost per call.
This script's cap: 62 calls or USD 0.6 (MAX_CALLS / MAX_USD; ONLY=affected uses 30 calls / USD 0.3). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| (none) | | 0 | 0 | 0 | | 0 | |
Whole-flow requests (replayed, never recorded) with no cassette, among the cases that have one for the direct ask: 0.
