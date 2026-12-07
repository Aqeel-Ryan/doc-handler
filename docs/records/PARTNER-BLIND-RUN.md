# BLIND partner-reply check (rules frozen; the cases were written without seeing the reader), 2026-12-07

Model readings: 30 of 30 cases (0 without one).
Synthetic replies only (fixtures/partner-blind/partner-blind-30.json), 30 cases, today = 2026-12-01. Live calls: 30 answered, 0 refused/failed (cap 40, counting both: the `MAX_CALLS=40` the run was started with; the script's default is 32); cost from the usage log USD 0.215443 (cap 0.4). Replayed from cassettes: 30.
Tokens (live calls): 8139 in, 15879 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- partner-quote (claude-sonnet-5-5): 30 calls (0 failed), 8139 in / 15879 out tokens, USD 0.215443

## Outcome and fields: rules alone match a person's reading in 9 of 30 cases; the model asked directly in 12 of 30; the whole flow (rules check the model) in 15 of 30. The rules' and the model's outcome differ in 3.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| pb01 | en/FCL | quote USD 1850/per_container | quote USD 1850/per_container | quote USD 1850/per_container | quote USD 1850/per_container | 1 |
| pb02 | en/FCL | quote USD 975/per_container | quote USD 975/per_container | quote USD 975/per_container | quote USD 975/per_container | 1 |
| pb03 | en/FCL | quote USD 1725/per_container | quote USD 1725/lump_sum | quote USD 1725/per_container | options (0) | 3 |
| pb04 | en/FCL | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | quote USD 2150/per_container | 1 |
| pb05 | en/FCL | quote USD 1100/per_container | quote USD 1100/per_container | quote USD 1100/per_container | quote USD 1100/per_container | agree |
| pb06 | en/FCL | quote USD 4680/per_container | quote USD 4680/per_container | quote USD 4680/per_container | quote USD 4680/per_container | 2 |
| pb07 | en/FCL | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | quote USD 2300/per_container | 2 |
| pb08 | en/FCL | quote EUR 1555/per_container | quote EUR 1480/per_container | quote EUR 1555/per_container | options (0) | 3 |
| pb09 | en/LCL | quote USD 38/per_cbm | quote USD 38/per_cbm | quote USD 38/per_cbm | quote USD 38/per_cbm | 3 |
| pb10 | en/LCL | quote EUR 55/per_cbm | quote EUR 55/per_cbm | quote EUR 55/per_cbm | quote EUR 55/per_cbm | 1 |
| pb11 | en/LCL | quote USD 690/lump_sum | quote USD 690/lump_sum | quote USD 690/lump_sum | options (0) | 3 |
| pb12 | en/LCL | quote USD 217.8/lump_sum | quote USD 42/per_cbm | quote USD 217.8/lump_sum | options (2) | 4 |
| pb13 | en/LCL | quote EUR 165/per_cbm | quote EUR 165/per_cbm | quote EUR 165/per_cbm | quote EUR 165/per_cbm | 1 |
| pb14 | en/LCL | quote USD 29/per_cbm | quote USD 29/per_cbm | quote USD 29/per_cbm | quote USD 29/per_cbm | 3 |
| pb15 | en/air | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | 4 |
| pb16 | en/air | quote USD 4.2/per_kg | quote USD 4.2/per_kg | quote USD 4.2/per_kg | quote USD 4.2/per_kg | 1 |
| pb17 | en/air | quote USD 1.95/per_kg | quote USD 1.95/per_kg | quote USD 1.95/per_kg | quote USD 1.95/per_kg | agree |
| pb18 | en/air | quote USD 3.4/per_kg | nothing | quote USD null/per_kg | quote USD 3.4/per_kg | 9 |
| pb19 | en/air | quote EUR 4.4/per_kg | quote EUR 4.4/per_kg | quote EUR 4.4/per_kg | quote EUR 4.4/per_kg | 4 |
| pb20 | en/air | quote USD 395/lump_sum | nothing | quote USD 395/lump_sum | quote USD 395/lump_sum | 7 |
| pb21 | en/road | quote SAR 1800/per_truck | quote SAR 1800/per_truck | quote SAR 1800/per_truck | quote SAR 1800/per_truck | 3 |
| pb22 | en/road | quote AED 6500/per_truck | quote AED 6500/per_container | quote AED 6500/per_truck | options (2) | 4 |
| pb23 | en/road | quote SAR 160/per_pallet | quote SAR 160/per_pallet | quote SAR 160/per_pallet | quote SAR 160/per_pallet | 2 |
| pb24 | en/road | quote OMR 420/per_truck | quote OMR 420/per_truck | quote OMR 420/per_truck | quote OMR 420/per_truck | 4 |
| pb25 | en/road | quote KWD 280/per_truck | quote KWD 280/per_truck | quote KWD 280/per_truck | quote KWD 280/per_truck | 3 |
| pb26 | en/road | options (1) | nothing | quote USD 1450/per_truck | options (1) | 2 |
| pb27 | en/other | declined | declined | declined | declined | agree |
| pb28 | en/other | nothing | nothing | nothing | nothing | agree |
| pb29 | en/other | options (3) | options (3) | options (3) | options (3) | agree |
| pb30 | en/other | nothing | nothing | nothing | nothing | agree |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 2 of 30 (pb07, pb24).
- the RULES alone caught: 1 of 2
- the MODEL asked directly caught: 0 of 2; the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 1 of 2
- pb07: rules caught; model MISSED; flow caught
- pb24: rules MISSED; model MISSED; flow MISSED
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 1.

## Every difference between rules, model and truth (field by field)
- **pb01** (en/FCL) routing: rules null / model "direct" / truth "direct": MODEL right
- **pb02** (en/FCL) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Dammam"} / truth {"from":"port","to":"port","covers_to":null}: RULES right
- **pb03** (en/FCL) unit: rules "lump_sum" / model "per_container" / truth "per_container": MODEL right
- **pb03** (en/FCL) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **pb03** (en/FCL) warnings: rules false / model false / truth true: both wrong (they agree with each other)
- **pb04** (en/FCL) warnings: rules false / model true / truth true: MODEL right
- **pb06** (en/FCL) valid_until: rules null / model "2026-12-15" / truth "2026-12-15": MODEL right
- **pb06** (en/FCL) coverage: rules {"from":"door","to":"door","covers_to":null} / model {"from":"door","to":"door","covers_to":"Riyadh 2nd Industrial City"} / truth {"from":"door","to":"door","covers_to":null}: RULES right
- **pb07** (en/FCL) coverage: rules {"from":null,"to":null,"covers_to":"Dammam"} / model {"from":"port","to":"port","covers_to":"Dammam"} / truth {"from":"port","to":"port","covers_to":"Dammam"}: MODEL right
- **pb07** (en/FCL) stopShort: rules true / model false / truth true: RULES right
- **pb08** (en/FCL) unit_amount: rules 1480 / model 1555 / truth 1555: MODEL right
- **pb08** (en/FCL) total: rules 1480 / model 1555 / truth 1555: MODEL right
- **pb08** (en/FCL) warnings: rules true / model false / truth true: RULES right
- **pb09** (en/LCL) routing: rules null / model "direct" / truth "direct": MODEL right
- **pb09** (en/LCL) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **pb09** (en/LCL) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Jebel Ali"} / truth {"from":"port","to":"port","covers_to":null}: RULES right
- **pb10** (en/LCL) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Dammam"} / truth {"from":"port","to":"port","covers_to":null}: RULES right
- **pb11** (en/LCL) coverage: rules null / model {"from":"port","to":"port","covers_to":"Hamad Port"} / truth {"from":"port","to":"port","covers_to":null}: both wrong
- **pb11** (en/LCL) transit_days: rules null / model 18 / truth 18: MODEL right
- **pb11** (en/LCL) valid_until: rules null / model "2026-12-15" / truth "2026-12-15": MODEL right
- **pb12** (en/LCL) unit: rules "per_cbm" / model "lump_sum" / truth "lump_sum": MODEL right
- **pb12** (en/LCL) unit_amount: rules 42 / model 217.8 / truth 217.8: MODEL right
- **pb12** (en/LCL) routing: rules null / model "direct" / truth "direct": MODEL right
- **pb12** (en/LCL) total: rules 134.4 / model 217.8 / truth 217.8: MODEL right
- **pb13** (en/LCL) coverage: rules {"from":"door","to":null,"covers_to":"Shuwaikh"} / model {"from":"door","to":"port","covers_to":"Shuwaikh port"} / truth {"from":"door","to":"port","covers_to":"Shuwaikh port"}: MODEL right
- **pb14** (en/LCL) routing: rules null / model "direct" / truth "direct": MODEL right
- **pb14** (en/LCL) valid_until: rules null / model "2027-01-10" / truth "2027-01-10": MODEL right
- **pb14** (en/LCL) warnings: rules false / model false / truth true: both wrong (they agree with each other)
- **pb15** (en/air) routing: rules null / model "direct" / truth "direct": MODEL right
- **pb15** (en/air) transit_days: rules null / model 1 / truth 1: MODEL right
- **pb15** (en/air) valid_until: rules null / model "2026-12-08" / truth "2026-12-08": MODEL right
- **pb15** (en/air) coverage: rules {"from":"airport","to":"airport","covers_to":null} / model {"from":"airport","to":"airport","covers_to":"DXB"} / truth {"from":"airport","to":"airport","covers_to":null}: RULES right
- **pb16** (en/air) coverage: rules {"from":"airport","to":"airport","covers_to":null} / model {"from":"airport","to":"airport","covers_to":"Riyadh (RUH) airport"} / truth {"from":"airport","to":"airport","covers_to":null}: RULES right
- **pb18** (en/air) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **pb18** (en/air) currency: rules null / model "USD" / truth "USD": MODEL right
- **pb18** (en/air) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **pb18** (en/air) unit_amount: rules null / model null / truth 3.4: both wrong (they agree with each other)
- **pb18** (en/air) routing: rules null / model "via_hub" / truth "via_hub": MODEL right
- **pb18** (en/air) via_port: rules null / model "Muscat" / truth "Muscat": MODEL right
- **pb18** (en/air) transit_days: rules null / model 2 / truth 2: MODEL right
- **pb18** (en/air) valid_until: rules null / model "2026-12-18" / truth "2026-12-18": MODEL right
- **pb18** (en/air) total: rules null / model null / truth 1156: both wrong (they agree with each other)
- **pb19** (en/air) routing: rules null / model "direct" / truth "direct": MODEL right
- **pb19** (en/air) transit_days: rules null / model 1 / truth 1: MODEL right
- **pb19** (en/air) valid_until: rules null / model "2026-12-15" / truth "2026-12-15": MODEL right
- **pb19** (en/air) warnings: rules false / model true / truth true: MODEL right
- **pb20** (en/air) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **pb20** (en/air) currency: rules null / model "USD" / truth "USD": MODEL right
- **pb20** (en/air) unit: rules null / model "lump_sum" / truth "lump_sum": MODEL right
- **pb20** (en/air) unit_amount: rules null / model 395 / truth 395: MODEL right
- **pb20** (en/air) coverage: rules null / model {"from":"door","to":"airport","covers_to":"DXB airport"} / truth {"from":"door","to":"airport","covers_to":"DXB airport"}: MODEL right
- **pb20** (en/air) transit_days: rules null / model 3 / truth 3: MODEL right
- **pb20** (en/air) total: rules null / model 395 / truth 395: MODEL right
- **pb21** (en/road) transit_days: rules null / model 1 / truth 1: MODEL right
- **pb21** (en/road) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **pb21** (en/road) total: rules null / model null / truth 1800: both wrong (they agree with each other)
- **pb22** (en/road) unit: rules "per_container" / model "per_truck" / truth "per_truck": MODEL right
- **pb22** (en/road) warnings: rules false / model false / truth true: both wrong (they agree with each other)
- **pb22** (en/road) total: rules null / model null / truth 13000: both wrong (they agree with each other)
- **pb22** (en/road) coverage: rules {"from":"door","to":"door","covers_to":null} / model {"from":"door","to":"door","covers_to":"Riyadh (Al Sulay)"} / truth {"from":"door","to":"door","covers_to":null}: RULES right
- **pb23** (en/road) transit_days: rules null / model 1 / truth 1: MODEL right
- **pb23** (en/road) total: rules null / model null / truth 960: both wrong (they agree with each other)
- **pb24** (en/road) coverage: rules null / model {"from":null,"to":null,"covers_to":"Hatta border"} / truth {"from":null,"to":null,"covers_to":"Hatta border"}: MODEL right
- **pb24** (en/road) valid_until: rules null / model "2026-12-15" / truth "2026-12-15": MODEL right
- **pb24** (en/road) total: rules null / model null / truth 420: both wrong (they agree with each other)
- **pb24** (en/road) stopShort: rules false / model false / truth true: both wrong (they agree with each other)
- **pb25** (en/road) transit_days: rules null / model 2 / truth 2: MODEL right
- **pb25** (en/road) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **pb25** (en/road) total: rules null / model null / truth 840: both wrong (they agree with each other)
- **pb26** (en/road) outcome: rules "nothing" / model "quote" / truth "options": both wrong
- **pb26** (en/road) options: rules 0 / model 0 / truth 1: both wrong (they agree with each other)

## Whole flow (rules check the model) that differs from truth
- **pb03**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, transit_days, valid_until, warnings, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 1725); routing null (truth "direct"); transit_days null (truth 25); valid_until null (truth "2026-12-31"); warnings false (truth true); total null (truth 1725) [reader notes: The mail gives 1,725 (“| Total | | USD 1,725 |”) but does not state its unit: nothing was taken, a person reads the mail.]
- **pb06**: the whole flow differs from truth in valid_until: valid_until null (truth "2026-12-15") [reader notes: The validity the model gave (2026-12-15) is not a date the sentence writes: it was left out. The place the model gave for where the rate stops (“Riyadh 2nd Industrial City”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **pb08**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, via_port, transit_days, valid_until, warnings, total: outcome "options" (truth "quote"); currency null (truth "EUR"); unit null (truth "per_container"); unit_amount null (truth 1555); routing null (truth "via_hub"); via_port null (truth "Piraeus"); transit_days null (truth 17); valid_until null (truth "2026-11-30"); warnings false (truth true); total null (truth 1555) [reader notes: The mail gives 1,555 (“EUR 1,480/20DV + ETS EUR 45 + LSS EUR 30 = EUR 1,555 all in”) but does not state its unit: nothing was taken, a person reads the mail.]
- **pb09**: the whole flow differs from truth in valid_until: valid_until null (truth "2026-12-31") [reader notes: The validity the model gave (2026-12-31) is not a date the sentence writes: it was left out. The place the model gave for where the rate stops (“Jebel Ali”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **pb11**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, via_port, coverage, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "lump_sum"); unit_amount null (truth 690); routing null (truth "via_hub"); via_port null (truth "Colombo"); coverage null (truth {"from":"port","to":"port","covers_to":null}); transit_days null (truth 18); valid_until null (truth "2026-12-15"); total null (truth 690) [reader notes: The mail gives 690 (“all-in USD 690 for your 6 cbm, CFS Chennai to CFS Hamad Port, via Colombo, approx. 18 days.”) but does not state its unit: nothing was taken, a person reads the mail.]
- **pb12**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "lump_sum"); unit_amount null (truth 217.8); routing null (truth "direct"); transit_days null (truth 16); valid_until null (truth "2026-12-31"); total null (truth 217.8) [reader notes: The model read USD 217.8 per Total and the rules read USD 42 per cbm: nothing was taken.]
- **pb14**: the whole flow differs from truth in warnings: warnings false (truth true)
- **pb15**: the whole flow differs from truth in valid_until: valid_until null (truth "2026-12-08") [reader notes: The validity the model gave (2026-12-08) is not a date the sentence writes: it was left out. The place the model gave for where the rate stops (“DXB”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **pb19**: the whole flow differs from truth in valid_until: valid_until null (truth "2026-12-15") [reader notes: The validity the model gave (2026-12-15) is not a date the sentence writes: it was left out.]
- **pb20**: the whole flow differs from truth in coverage, stopShort: coverage {"from":"door","to":"airport","covers_to":null} (truth {"from":"door","to":"airport","covers_to":"DXB airport"}); stopShort true (truth false) [reader notes: The place the model gave for where the rate stops (“DXB airport”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **pb21**: the whole flow differs from truth in valid_until, total: valid_until null (truth "2026-12-31"); total null (truth 1800) [reader notes: The validity the model gave (2026-12-31) is not a date the sentence writes: it was left out.]
- **pb22**: the whole flow differs from truth in outcome, currency, unit, unit_amount, coverage, transit_days, valid_until, warnings, total: outcome "options" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 6500); coverage null (truth {"from":"door","to":"door","covers_to":null}); transit_days null (truth 4); valid_until null (truth "2026-12-31"); warnings false (truth true); total null (truth 13000) [reader notes: The model read AED 6,500 per 40ft flatbed trailer and the rules read AED 6,500 per 40FT: nothing was taken.]
- **pb23**: the whole flow differs from truth in total: total null (truth 960) [reader notes: A condition the model gave (“max 1,000 kg per pallet, standard 120x100; Minimum charge 4 pallets.”) is not written in the mail: it was left out.]
- **pb24**: the whole flow differs from truth in coverage, valid_until, total, stopShort: coverage null (truth {"from":null,"to":null,"covers_to":"Hatta border"}); valid_until null (truth "2026-12-15"); total null (truth 420); stopShort false (truth true) [reader notes: The validity the model gave (2026-12-15) is not a date the sentence writes: it was left out. The place the model gave for where the rate stops (“Hatta border”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **pb25**: the whole flow differs from truth in valid_until, total: valid_until null (truth "2026-12-31"); total null (truth 840) [reader notes: The validity the model gave (2026-12-31) is not a date the sentence writes: it was left out. The Customs at Nuwaiseeb border by broker line (KWD 0) is not in the mail: it was dropped.]

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **pb01** (en/FCL): rules differ from truth in routing null (truth "direct")
- **pb03** (en/FCL): rules differ from truth in unit "lump_sum" (truth "per_container"); valid_until null (truth "2026-12-31"); warnings false (truth true)
- **pb04** (en/FCL): rules differ from truth in warnings false (truth true)
- **pb06** (en/FCL): rules differ from truth in valid_until null (truth "2026-12-15")
- **pb07** (en/FCL): rules differ from truth in coverage {"from":null,"to":null,"covers_to":"Dammam"} (truth {"from":"port","to":"port","covers_to":"Dammam"})
- **pb08** (en/FCL): rules differ from truth in unit_amount 1480 (truth 1555); total 1480 (truth 1555)
- **pb09** (en/LCL): rules differ from truth in routing null (truth "direct"); valid_until null (truth "2026-12-31")
- **pb11** (en/LCL): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":null}); transit_days null (truth 18); valid_until null (truth "2026-12-15")
- **pb12** (en/LCL): rules differ from truth in unit "per_cbm" (truth "lump_sum"); unit_amount 42 (truth 217.8); routing null (truth "direct"); total 134.4 (truth 217.8)
- **pb13** (en/LCL): rules differ from truth in coverage {"from":"door","to":null,"covers_to":"Shuwaikh"} (truth {"from":"door","to":"port","covers_to":"Shuwaikh port"})
- **pb14** (en/LCL): rules differ from truth in routing null (truth "direct"); valid_until null (truth "2027-01-10"); warnings false (truth true)
- **pb15** (en/air): rules differ from truth in routing null (truth "direct"); transit_days null (truth 1); valid_until null (truth "2026-12-08")
- **pb18** (en/air): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.4); routing null (truth "via_hub"); via_port null (truth "Muscat"); transit_days null (truth 2); valid_until null (truth "2026-12-18"); total null (truth 1156)
- **pb19** (en/air): rules differ from truth in routing null (truth "direct"); transit_days null (truth 1); valid_until null (truth "2026-12-15"); warnings false (truth true)
- **pb20** (en/air): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "lump_sum"); unit_amount null (truth 395); coverage null (truth {"from":"door","to":"airport","covers_to":"DXB airport"}); transit_days null (truth 3); total null (truth 395)
- **pb21** (en/road): rules differ from truth in transit_days null (truth 1); valid_until null (truth "2026-12-31"); total null (truth 1800)
- **pb22** (en/road): rules differ from truth in unit "per_container" (truth "per_truck"); warnings false (truth true); total null (truth 13000)
- **pb23** (en/road): rules differ from truth in transit_days null (truth 1); total null (truth 960)
- **pb24** (en/road): rules differ from truth in coverage null (truth {"from":null,"to":null,"covers_to":"Hatta border"}); valid_until null (truth "2026-12-15"); total null (truth 420); stopShort false (truth true)
- **pb25** (en/road): rules differ from truth in transit_days null (truth 2); valid_until null (truth "2026-12-31"); total null (truth 840)
- **pb26** (en/road): rules differ from truth in outcome "nothing" (truth "options"); options 0 (truth 1)

## Values the model gave that are not in the reply (dropped by the check)
- **pb03**: valid_until=2026-12-31 (day not in the reply)
- **pb06**: valid_until=2026-12-15 (day not in the reply)
- **pb09**: valid_until=2026-12-31 (day not in the reply)
- **pb11**: valid_until=2026-12-15 (day not in the reply)
- **pb15**: valid_until=2026-12-08 (day not in the reply)
- **pb21**: valid_until=2026-12-31 (day not in the reply)
- **pb24**: valid_until=2026-12-15 (day not in the reply)
- **pb25**: valid_until=2026-12-31 (day not in the reply)

## Refused or failed API calls
- none
