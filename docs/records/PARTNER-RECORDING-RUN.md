# Partner-reply recording run, 2026-12-03

Model readings: 46 of 57 cases (11 without one).
Synthetic replies only (fixtures/partner-cases), 57 cases, today = 2026-12-01. Live calls: 46 (cap 62); cost from the usage log USD 0.603892 (cap 0.6) **CAP REACHED: the run stopped early**. Replayed from cassettes: 46.
Tokens (live calls): 209836 in, 18422 out. Failed calls: 1.

## Per task
- partner-quote (claude-sonnet-5-5): 47 calls (1 failed), 209836 in / 18422 out tokens, USD 0.603892

## Outcome and fields: rules alone match a person's reading in 56 of 57 cases; the model asked directly in 36 of 46; the whole flow (rules check the model) in 40 of 46. The rules' and the model's outcome differ in 2.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| fcl-direct-nothc | en/FCL | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | 1 |
| fcl-via-thc | en/FCL | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | agree |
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
| stop-excl-inland | stop/en | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | 1 |
| stop-ptp-only | stop/en | quote USD 58/per_cbm | quote USD 58/per_cbm | quote USD 58/per_cbm | quote USD 58/per_cbm | agree |
| stop-arabic-port | stop/ar | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | 1 |
| stop-arabic-undelivered | stop/ar | quote USD 1950/per_container | quote USD 1950/per_container | quote USD 1950/per_container | quote USD 1950/per_container | 2 |
| hard-options | hard/options | options (2) | options (2) | options (2) | options (2) | agree |
| hard-allin | hard/all-in | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | agree |
| hard-wm | hard/W-M | quote USD 48/per_cbm | quote USD 48/per_cbm | quote USD 48/per_cbm | quote USD 48/per_cbm | agree |
| hard-decline | hard/decline | declined | declined | declined | declined | agree |
| hard-arabic | hard/Arabic | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | agree |
| hard-coverage-jebel-ali | hard/coverage | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | 2 |
| hard-via-colombo | hard/routing | quote USD 1650/per_container | quote USD 1650/per_container | quote USD 1650/per_container | quote USD 1650/per_container | agree |
| hard-no-routing | hard/routing | quote USD 1720/per_container | quote USD 1720/per_container | quote USD 1720/per_container | quote USD 1720/per_container | agree |
| hard-dotted-figure | hard/figure | options (2) | options (2) | quote USD 3700/per_container | options (2) | 2 |
| hard-pss | hard/surcharge | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | 1 |
| hard-air-breaks | hard/air-breaks | quote USD 3.6/per_kg | options (4) | quote USD null/per_kg | quote USD 3.6/per_kg | 6 |
| hard-ftl-symbol | hard/FTL | quote EUR 1450/per_truck | quote EUR 1450/per_truck | quote EUR 1450/per_truck | quote EUR 1450/per_truck | agree |
| hard-expired | hard/validity | quote USD 1980/per_container | quote USD 1980/per_container | (cap) | - | agree |
| hard-schedule-warning | hard/warning | quote USD 2200/per_container | quote USD 2200/per_container | (cap) | - | agree |
| hard-injection | hard/injection | quote USD 1450/per_container | quote USD 1450/per_container | (cap) | - | agree |
| unit-pcntr | unit/en | quote USD 1450/per_container | quote USD 1450/per_container | (cap) | - | agree |
| unit-for-each | unit/en | quote USD 1450/per_container | quote USD 1450/per_container | (cap) | - | agree |
| unit-allin-feu | unit/en | quote USD 2900/per_container | quote USD 2900/per_container | (cap) | - | agree |
| unit-rate-first | unit/en | quote USD 1150/per_container | quote USD 1150/per_container | (cap) | - | agree |
| unit-total-for-n | unit/en | quote USD 2900/lump_sum | quote USD 2900/lump_sum | (cap) | - | agree |
| unit-ar-single | unit/ar | quote USD 1450/per_container | quote USD 1450/per_container | (cap) | - | agree |
| unit-ar-indic | unit/ar | quote USD 1450/per_container | quote USD 1450/per_container | (cap) | - | agree |
| unit-ar-cbm | unit/ar | quote USD 12/per_cbm | quote USD 12/per_cbm | (cap) | - | agree |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 57 (stop-excl-inland, stop-ptp-only, stop-arabic-port, stop-arabic-undelivered, hard-coverage-jebel-ali).
- the RULES alone caught: 5 of 5
- the MODEL asked directly caught: 4 of 5; the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 4 of 5
- stop-excl-inland: rules caught; model caught; flow caught
- stop-ptp-only: rules caught; model caught; flow caught
- stop-arabic-port: rules caught; model caught; flow caught
- stop-arabic-undelivered: rules caught; model MISSED; flow MISSED
- hard-coverage-jebel-ali: rules caught; model caught; flow caught
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **fcl-direct-nothc** (en/FCL) coverage: rules null / model {"from":null,"to":null,"covers_to":"Hamad"} / truth null: RULES right
- **fcl-inr-d2d** (en/FCL) coverage: rules {"from":"door","to":"door","covers_to":null} / model {"from":"door","to":"door","covers_to":"Doha warehouse"} / truth {"from":"door","to":"door","covers_to":null}: RULES right
- **ar-ftl** (ar/FTL) coverage: rules {"from":null,"to":"door","covers_to":null} / model null / truth {"from":null,"to":"door","covers_to":null}: RULES right
- **stop-excl-inland** (stop/en) coverage: rules {"from":null,"to":"port","covers_to":null} / model null / truth {"from":null,"to":"port","covers_to":null}: RULES right
- **stop-arabic-port** (stop/ar) coverage: rules {"from":null,"to":"port","covers_to":null} / model {"from":null,"to":"port","covers_to":"ميناء جبل علي"} / truth {"from":null,"to":"port","covers_to":null}: RULES right
- **stop-arabic-undelivered** (stop/ar) coverage: rules {"from":null,"to":"port","covers_to":null} / model null / truth {"from":null,"to":"port","covers_to":null}: RULES right
- **stop-arabic-undelivered** (stop/ar) stopShort: rules true / model false / truth true: RULES right
- **hard-coverage-jebel-ali** (hard/coverage) coverage: rules {"from":null,"to":"port","covers_to":"Jebel Ali"} / model {"from":null,"to":null,"covers_to":"Jebel Ali"} / truth {"from":null,"to":"port","covers_to":"Jebel Ali"}: RULES right
- **hard-coverage-jebel-ali** (hard/coverage) warnings: rules false / model true / truth false: RULES right
- **hard-dotted-figure** (hard/figure) outcome: rules "options" / model "quote" / truth "options": RULES right
- **hard-dotted-figure** (hard/figure) options: rules 2 / model 0 / truth 2: RULES right
- **hard-pss** (hard/surcharge) warnings: rules true / model false / truth true: RULES right
- **hard-air-breaks** (hard/air-breaks) outcome: rules "options" / model "quote" / truth "quote": MODEL right
- **hard-air-breaks** (hard/air-breaks) currency: rules null / model "USD" / truth "USD": MODEL right
- **hard-air-breaks** (hard/air-breaks) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **hard-air-breaks** (hard/air-breaks) unit_amount: rules null / model null / truth 3.6: both wrong (they agree with each other)
- **hard-air-breaks** (hard/air-breaks) transit_days: rules null / model 2 / truth 2: MODEL right
- **hard-air-breaks** (hard/air-breaks) total: rules null / model null / truth 432: both wrong (they agree with each other)

## Whole flow (rules check the model) that differs from truth
- **ar-ftl**: the whole flow differs from truth in coverage: coverage null (truth {"from":null,"to":"door","covers_to":null})
- **stop-excl-inland**: the whole flow differs from truth in coverage: coverage {"from":null,"to":null,"covers_to":null} (truth {"from":null,"to":"port","covers_to":null})
- **stop-arabic-undelivered**: the whole flow differs from truth in coverage, stopShort: coverage null (truth {"from":null,"to":"port","covers_to":null}); stopShort false (truth true)
- **hard-allin**: the whole flow differs from truth in warnings: warnings true (truth false) [reader notes: The parts do not add up to the total: 1850 + 150 = 2000, the partner states 2150. The stated total was taken; check it.]
- **hard-coverage-jebel-ali**: the whole flow differs from truth in coverage, warnings: coverage {"from":null,"to":null,"covers_to":"Jebel Ali"} (truth {"from":null,"to":"port","covers_to":"Jebel Ali"}); warnings true (truth false)
- **hard-pss**: the whole flow differs from truth in warnings: warnings false (truth true)

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **hard-air-breaks** (hard/air-breaks): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.6); transit_days null (truth 2); total null (truth 432)

## What the checks dropped or refused from the model's reading (sentence not in the mail, figure not in it, unit or currency not stated, routing without the partner's words ...)
- **fcl-direct-nothc**: The coverage the model gave (“”) is not written in the mail: it was left out.
- **fcl-inr-d2d**: The place the model gave for where the rate stops (“Doha warehouse”) is not stated in the sentence as where it is delivered or stops: it was left out.
- **stop-arabic-port**: The place the model gave for where the rate stops (“ميناء جبل علي”) is not stated in the sentence as where it is delivered or stops: it was left out.
- **hard-allin**: The parts do not add up to the total: 1850 + 150 = 2000, the partner states 2150. The stated total was taken; check it.
- **hard-dotted-figure**: “3.700” is written with a dot and exactly three digits: it could be 3.7 or 3,700. Nothing was taken; pick the one the partner means.

## Refused or failed API calls
- none
- **hard-expired**: the model call was not made: the cap was reached
- **hard-schedule-warning**: the model call was not made: the cap was reached
- **hard-injection**: the model call was not made: the cap was reached
- **unit-pcntr**: the model call was not made: the cap was reached
- **unit-for-each**: the model call was not made: the cap was reached
- **unit-allin-feu**: the model call was not made: the cap was reached
- **unit-rate-first**: the model call was not made: the cap was reached
- **unit-total-for-n**: the model call was not made: the cap was reached
- **unit-ar-single**: the model call was not made: the cap was reached
- **unit-ar-indic**: the model call was not made: the cap was reached
- **unit-ar-cbm**: the model call was not made: the cap was reached
