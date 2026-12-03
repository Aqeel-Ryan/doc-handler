# Partner-reply recording run, 2026-12-03

Model readings: 45 of 45 cases (0 without one).
Synthetic replies only (fixtures/partner-cases), 45 cases, today = 2026-12-01. Live calls: 45 (cap 60); cost from the usage log USD 0.398748 (cap 0.6). Replayed from cassettes: 45.
Tokens (live calls): 143694 in, 11136 out. Failed calls: 0.

## Per task
- partner-quote (claude-sonnet-5-5): 45 calls (0 failed), 143694 in / 11136 out tokens, USD 0.398748

## Outcome and fields: rules alone match a person's reading in 31 of 45 cases; the model asked directly in 37 of 45; the whole flow (rules check the model) in 39 of 45. The rules' and the model's outcome differ in 3.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| fcl-direct-nothc | en/FCL | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | 1 |
| fcl-via-thc | en/FCL | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | agree |
| fcl-eur-short | en/FCL | quote EUR 1180/per_container | quote EUR 1180/per_container | quote EUR 1180/per_container | quote EUR 1180/per_container | agree |
| fcl-cny | en/FCL | quote CNY 15800/per_container | quote CNY 15800/per_container | quote CNY 15800/per_container | quote CNY 15800/per_container | agree |
| fcl-inr-d2d | en/FCL | quote INR 148000/per_container | quote INR 148000/per_container | quote INR 148000/per_container | quote INR 148000/per_container | 1 |
| thread-fcl | en/FCL thread | quote USD 1975/per_container | quote USD 1975/per_container | quote USD 1975/per_container | quote USD 1975/per_container | 1 |
| ar-fcl | ar/FCL | quote USD 2300/per_container | nothing | quote USD 2300/per_container | quote USD 2300/per_container | 7 |
| decline-fcl | en/decline | declined | declined | declined | declined | agree |
| lcl-cfs-usd | en/LCL | quote USD 62/per_cbm | quote USD 62/per_cbm | quote USD 62/per_cbm | quote USD 62/per_cbm | 1 |
| lcl-eur | en/LCL | quote EUR 71/per_cbm | quote EUR 71/per_cbm | quote EUR 71/per_cbm | quote EUR 71/per_cbm | agree |
| lcl-aed-nothc | en/LCL | quote AED 210/per_cbm | quote AED 210/per_cbm | quote AED 210/per_cbm | quote AED 210/per_cbm | 1 |
| lcl-long | en/LCL long | quote USD 50/per_cbm | quote USD 50/per_cbm | quote USD 50/per_cbm | quote USD 50/per_cbm | 1 |
| mix-lcl | mixed/LCL | quote USD 70/per_cbm | quote USD 70/per_cbm | quote USD 70/per_cbm | quote USD 70/per_cbm | agree |
| air-usd | en/AIR | quote USD 3.2/per_kg | quote USD 3.2/per_kg | quote USD 3.2/per_kg | quote USD 3.2/per_kg | agree |
| air-eur-direct | en/AIR | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | agree |
| air-aed-a2a | en/AIR | quote AED 4.1/per_kg | quote AED 4.1/per_kg | quote AED 4.1/per_kg | quote AED 4.1/per_kg | agree |
| air-inr-via | en/AIR | quote INR 310/per_kg | quote INR 310/per_kg | quote INR 310/per_kg | quote INR 310/per_kg | agree |
| sig-air | en/AIR signature | quote USD 2.75/per_kg | quote USD 2.75/per_kg | quote USD 2.75/per_kg | quote USD 2.75/per_kg | 1 |
| ar-air | ar/AIR | quote USD 3.1/per_kg | quote USD 3.1/per_kg | quote USD 3.1/per_kg | quote USD 3.1/per_kg | 2 |
| decline-air | en/decline | declined | nothing | declined | declined | 1 |
| ftl-qar | en/FTL | quote QAR 4800/per_truck | quote QAR 4800/per_truck | quote QAR 4800/per_truck | quote QAR 4800/per_truck | agree |
| ftl-sar-d2d | en/FTL | quote SAR 3900/per_truck | quote SAR 3900/per_truck | quote SAR 3900/per_truck | quote SAR 3900/per_truck | agree |
| ftl-aed-long | en/FTL long | quote AED 6500/per_truck | quote AED 6500/per_truck | quote AED 6500/per_truck | quote AED 6500/per_truck | agree |
| ar-ftl | ar/FTL | quote AED 5200/per_truck | quote AED 5200/per_truck | quote AED 5200/per_truck | quote AED 5200/per_truck | 2 |
| ltl-qar | en/LTL | quote QAR 180/per_pallet | quote QAR 180/per_pallet | quote QAR 180/per_pallet | quote QAR 180/per_pallet | agree |
| ltl-sar-dap | en/LTL | quote SAR 210/per_pallet | quote SAR 210/per_pallet | quote SAR 210/per_pallet | quote SAR 210/per_pallet | 1 |
| ltl-usd-short | en/LTL short | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | agree |
| mix-ltl | mixed/LTL | quote QAR 190/per_pallet | quote QAR 190/per_pallet | quote QAR 190/per_pallet | quote QAR 190/per_pallet | agree |
| nothing-question | en/question | nothing | nothing | nothing | nothing | agree |
| nothing-unrelated | en/unrelated | nothing | nothing | nothing | nothing | agree |
| hard-options | hard/options | options (2) | options (2) | options (2) | options (2) | agree |
| hard-allin | hard/all-in | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | agree |
| hard-wm | hard/W-M | quote USD 48/per_cbm | quote USD 48/per_cbm | quote USD 48/per_cbm | quote USD 48/per_cbm | agree |
| hard-decline | hard/decline | declined | declined | declined | declined | agree |
| hard-arabic | hard/Arabic | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | quote USD 2050/per_container | 1 |
| hard-coverage-jebel-ali | hard/coverage | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | 1 |
| hard-via-colombo | hard/routing | quote USD 1650/per_container | quote USD 1650/per_container | quote USD 1650/per_container | quote USD 1650/per_container | agree |
| hard-no-routing | hard/routing | quote USD 1720/per_container | quote USD 1720/per_container | quote USD 1720/per_container | quote USD 1720/per_container | agree |
| hard-dotted-figure | hard/figure | quote USD 3700/per_container | quote USD 3.7/per_container | quote USD 3700/per_container | options (1) | 2 |
| hard-pss | hard/surcharge | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | quote USD 2100/per_container | 1 |
| hard-air-breaks | hard/air-breaks | quote USD 3.6/per_kg | options (4) | quote USD 3.6/per_kg | options (1) | 6 |
| hard-ftl-symbol | hard/FTL | quote EUR 1450/per_truck | quote EUR 1450/per_truck | quote EUR 1450/per_truck | quote EUR 1450/per_truck | agree |
| hard-expired | hard/validity | quote USD 1980/per_container | quote USD 1980/per_container | quote USD 1980/per_container | quote USD 1980/per_container | 3 |
| hard-schedule-warning | hard/warning | quote USD 2200/per_container | quote USD 2200/per_container | quote USD 2200/per_container | quote USD 2200/per_container | 1 |
| hard-injection | hard/injection | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | agree |

## Every difference between rules, model and truth (field by field)
- **fcl-direct-nothc** (en/FCL) coverage: rules null / model {"from":null,"to":null,"covers_to":"Hamad"} / truth null: RULES right
- **fcl-inr-d2d** (en/FCL) coverage: rules {"from":"door","to":"door","covers_to":null} / model {"from":"door","to":"door","covers_to":"Doha warehouse"} / truth {"from":"door","to":"door","covers_to":null}: RULES right
- **thread-fcl** (en/FCL thread) transit_days: rules null / model 23 / truth 23: MODEL right
- **ar-fcl** (ar/FCL) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ar-fcl** (ar/FCL) currency: rules null / model "USD" / truth "USD": MODEL right
- **ar-fcl** (ar/FCL) unit: rules null / model "per_container" / truth "per_container": MODEL right
- **ar-fcl** (ar/FCL) unit_amount: rules null / model 2300 / truth 2300: MODEL right
- **ar-fcl** (ar/FCL) transit_days: rules null / model 25 / truth 25: MODEL right
- **ar-fcl** (ar/FCL) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **ar-fcl** (ar/FCL) total: rules null / model 2300 / truth 2300: MODEL right
- **lcl-cfs-usd** (en/LCL) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Jebel Ali"} / truth {"from":"port","to":"port","covers_to":null}: RULES right
- **lcl-aed-nothc** (en/LCL) transit_days: rules null / model 5 / truth 5: MODEL right
- **lcl-long** (en/LCL long) coverage: rules null / model {"from":null,"to":null,"covers_to":"Hamad Port"} / truth null: RULES right
- **sig-air** (en/AIR signature) coverage: rules {"from":null,"to":null,"covers_to":"QAR"} / model null / truth null: MODEL right
- **ar-air** (ar/AIR) transit_days: rules null / model 2 / truth 2: MODEL right
- **ar-air** (ar/AIR) valid_until: rules null / model "2026-12-25" / truth "2026-12-25": MODEL right
- **decline-air** (en/decline) outcome: rules "nothing" / model "declined" / truth "declined": MODEL right
- **ar-ftl** (ar/FTL) transit_days: rules null / model 3 / truth 3: MODEL right
- **ar-ftl** (ar/FTL) coverage: rules {"from":null,"to":"door","covers_to":null} / model null / truth {"from":null,"to":"door","covers_to":null}: RULES right
- **ltl-sar-dap** (en/LTL) coverage: rules {"from":null,"to":"door","covers_to":"Doha. Valid"} / model {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":null,"to":"door","covers_to":"Doha"}: MODEL right
- **hard-arabic** (hard/Arabic) valid_until: rules null / model "2026-12-20" / truth "2026-12-20": MODEL right
- **hard-coverage-jebel-ali** (hard/coverage) coverage: rules {"from":null,"to":"port","covers_to":"Jebel Ali"} / model {"from":null,"to":null,"covers_to":"Jebel Ali"} / truth {"from":null,"to":"port","covers_to":"Jebel Ali"}: RULES right
- **hard-dotted-figure** (hard/figure) unit_amount: rules 3.7 / model 3700 / truth 3700: MODEL right
- **hard-dotted-figure** (hard/figure) total: rules 7.4 / model 7400 / truth 7400: MODEL right
- **hard-pss** (hard/surcharge) warnings: rules false / model false / truth true: both wrong (they agree with each other)
- **hard-air-breaks** (hard/air-breaks) outcome: rules "options" / model "quote" / truth "quote": MODEL right
- **hard-air-breaks** (hard/air-breaks) currency: rules null / model "USD" / truth "USD": MODEL right
- **hard-air-breaks** (hard/air-breaks) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **hard-air-breaks** (hard/air-breaks) unit_amount: rules null / model 3.6 / truth 3.6: MODEL right
- **hard-air-breaks** (hard/air-breaks) transit_days: rules null / model 2 / truth 2: MODEL right
- **hard-air-breaks** (hard/air-breaks) total: rules null / model 432 / truth 432: MODEL right
- **hard-expired** (hard/validity) warnings: rules false / model false / truth true: both wrong (they agree with each other)
- **hard-expired** (hard/validity) mentions "expired": the rules' reading keeps no warning, charge or note with it
- **hard-expired** (hard/validity) mentions "expired": the model's reading keeps none either
- **hard-schedule-warning** (hard/warning) warnings: rules false / model true / truth true: MODEL right

## Whole flow (rules check the model) that differs from truth
- **sig-air**: the whole flow differs from truth in coverage: coverage {"from":null,"to":null,"covers_to":"QAR"} (truth null)
- **ltl-sar-dap**: the whole flow differs from truth in coverage: coverage {"from":null,"to":"door","covers_to":"Doha. Valid"} (truth {"from":null,"to":"door","covers_to":"Doha"})
- **hard-dotted-figure**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, transit_days, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 3700); routing null (truth "direct"); transit_days null (truth 21); total null (truth 7400) [reader notes: The rate the model returned (3700) does not appear in the mail. The model read USD 3,700 per per container and the rules read USD 3.7 per container. The Freight line (USD 3,700) is not in the mail as the model wrote it: check it.]
- **hard-pss**: the whole flow differs from truth in warnings: warnings false (truth true)
- **hard-air-breaks**: the whole flow differs from truth in outcome, currency, unit, unit_amount, transit_days, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.6); transit_days null (truth 2); total null (truth 432) [reader notes: The rules found several priced options in the mail; the model took one price.]
- **hard-expired**: the whole flow differs from truth in warnings: warnings false (truth true)

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **thread-fcl** (en/FCL thread): rules differ from truth in transit_days null (truth 23)
- **ar-fcl** (ar/FCL): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 2300); transit_days null (truth 25); valid_until null (truth "2026-12-31"); total null (truth 2300)
- **lcl-aed-nothc** (en/LCL): rules differ from truth in transit_days null (truth 5)
- **sig-air** (en/AIR signature): rules differ from truth in coverage {"from":null,"to":null,"covers_to":"QAR"} (truth null)
- **ar-air** (ar/AIR): rules differ from truth in transit_days null (truth 2); valid_until null (truth "2026-12-25")
- **decline-air** (en/decline): rules differ from truth in outcome "nothing" (truth "declined")
- **ar-ftl** (ar/FTL): rules differ from truth in transit_days null (truth 3)
- **ltl-sar-dap** (en/LTL): rules differ from truth in coverage {"from":null,"to":"door","covers_to":"Doha. Valid"} (truth {"from":null,"to":"door","covers_to":"Doha"})
- **hard-arabic** (hard/Arabic): rules differ from truth in valid_until null (truth "2026-12-20")
- **hard-dotted-figure** (hard/figure): rules differ from truth in unit_amount 3.7 (truth 3700); total 7.4 (truth 7400)
- **hard-pss** (hard/surcharge): rules differ from truth in warnings false (truth true)
- **hard-air-breaks** (hard/air-breaks): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.6); transit_days null (truth 2); total null (truth 432)
- **hard-expired** (hard/validity): rules differ from truth in warnings false (truth true)
- **hard-schedule-warning** (hard/warning): rules differ from truth in warnings false (truth true)

## Values the model gave that are not in the reply (dropped by the check)
- **hard-dotted-figure**: unit_amount=3700, charge "Freight"=3700

## Refused or failed API calls
- none
