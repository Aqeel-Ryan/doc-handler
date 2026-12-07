# BLIND partner-reply check (rules frozen; the cases were written without seeing the reader), 2026-12-07 (DRY PASS: replay only, no live call)

**NO CASSETTES EXIST YET: this report is the RULES ALONE. No model was asked, nothing was called, nothing was spent.** (Record with SPOT_RECORD=1.)
Synthetic replies only (fixtures/partner-blind/partner-blind-30.json), 30 cases, today = 2026-12-01. Live calls: 0 answered, 0 refused/failed (cap 32, counting both); cost from the usage log USD 0.000000 (cap 0.4). Replayed from cassettes: 0.
Tokens (live calls): 0 in, 0 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- no live call was made

## Outcome and fields: rules alone match a person's reading in 9 of 30 cases; the model asked directly in 0 of 0; the whole flow (rules check the model) in 0 of 0. The rules' and the model's outcome differ in 0.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| pb01 | en/FCL | quote USD 1850/per_container | quote USD 1850/per_container | (no cassette) | - | 1 |
| pb02 | en/FCL | quote USD 975/per_container | quote USD 975/per_container | (no cassette) | - | agree |
| pb03 | en/FCL | quote USD 1725/per_container | quote USD 1725/lump_sum | (no cassette) | - | 3 |
| pb04 | en/FCL | quote USD 2150/per_container | quote USD 2150/per_container | (no cassette) | - | 1 |
| pb05 | en/FCL | quote USD 1100/per_container | quote USD 1100/per_container | (no cassette) | - | agree |
| pb06 | en/FCL | quote USD 4680/per_container | quote USD 4680/per_container | (no cassette) | - | 1 |
| pb07 | en/FCL | quote USD 2300/per_container | quote USD 2300/per_container | (no cassette) | - | 1 |
| pb08 | en/FCL | quote EUR 1555/per_container | quote EUR 1480/per_container | (no cassette) | - | 2 |
| pb09 | en/LCL | quote USD 38/per_cbm | quote USD 38/per_cbm | (no cassette) | - | 2 |
| pb10 | en/LCL | quote EUR 55/per_cbm | quote EUR 55/per_cbm | (no cassette) | - | agree |
| pb11 | en/LCL | quote USD 690/lump_sum | quote USD 690/lump_sum | (no cassette) | - | 3 |
| pb12 | en/LCL | quote USD 217.8/lump_sum | quote USD 42/per_cbm | (no cassette) | - | 4 |
| pb13 | en/LCL | quote EUR 165/per_cbm | quote EUR 165/per_cbm | (no cassette) | - | 1 |
| pb14 | en/LCL | quote USD 29/per_cbm | quote USD 29/per_cbm | (no cassette) | - | 3 |
| pb15 | en/air | quote EUR 2.85/per_kg | quote EUR 2.85/per_kg | (no cassette) | - | 3 |
| pb16 | en/air | quote USD 4.2/per_kg | quote USD 4.2/per_kg | (no cassette) | - | agree |
| pb17 | en/air | quote USD 1.95/per_kg | quote USD 1.95/per_kg | (no cassette) | - | agree |
| pb18 | en/air | quote USD 3.4/per_kg | nothing | (no cassette) | - | 9 |
| pb19 | en/air | quote EUR 4.4/per_kg | quote EUR 4.4/per_kg | (no cassette) | - | 4 |
| pb20 | en/air | quote USD 395/lump_sum | nothing | (no cassette) | - | 7 |
| pb21 | en/road | quote SAR 1800/per_truck | quote SAR 1800/per_truck | (no cassette) | - | 3 |
| pb22 | en/road | quote AED 6500/per_truck | quote AED 6500/per_container | (no cassette) | - | 3 |
| pb23 | en/road | quote SAR 160/per_pallet | quote SAR 160/per_pallet | (no cassette) | - | 2 |
| pb24 | en/road | quote OMR 420/per_truck | quote OMR 420/per_truck | (no cassette) | - | 4 |
| pb25 | en/road | quote KWD 280/per_truck | quote KWD 280/per_truck | (no cassette) | - | 3 |
| pb26 | en/road | options (1) | nothing | (no cassette) | - | 2 |
| pb27 | en/other | declined | declined | (no cassette) | - | agree |
| pb28 | en/other | nothing | nothing | (no cassette) | - | agree |
| pb29 | en/other | options (3) | options (3) | (no cassette) | - | agree |
| pb30 | en/other | nothing | nothing | (no cassette) | - | agree |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 2 of 30 (pb07, pb24).
- the RULES alone caught: 1 of 2
- the MODEL asked directly caught: 0 of 2 (2 not asked yet: no cassette); the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 0 of 2 (2 without a model reading yet)
- pb07: rules caught; model not asked; flow n/a
- pb24: rules MISSED; model not asked; flow n/a
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **pb01** (en/FCL) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **pb03** (en/FCL) unit: rules "lump_sum" / truth "per_container": RULES wrong (no model reading to compare)
- **pb03** (en/FCL) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **pb03** (en/FCL) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **pb04** (en/FCL) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **pb06** (en/FCL) valid_until: rules null / truth "2026-12-15": RULES wrong (no model reading to compare)
- **pb07** (en/FCL) coverage: rules {"from":null,"to":null,"covers_to":"Dammam"} / truth {"from":"port","to":"port","covers_to":"Dammam"}: RULES wrong (no model reading to compare)
- **pb08** (en/FCL) unit_amount: rules 1480 / truth 1555: RULES wrong (no model reading to compare)
- **pb08** (en/FCL) total: rules 1480 / truth 1555: RULES wrong (no model reading to compare)
- **pb09** (en/LCL) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **pb09** (en/LCL) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **pb11** (en/LCL) coverage: rules null / truth {"from":"port","to":"port","covers_to":null}: RULES wrong (no model reading to compare)
- **pb11** (en/LCL) transit_days: rules null / truth 18: RULES wrong (no model reading to compare)
- **pb11** (en/LCL) valid_until: rules null / truth "2026-12-15": RULES wrong (no model reading to compare)
- **pb12** (en/LCL) unit: rules "per_cbm" / truth "lump_sum": RULES wrong (no model reading to compare)
- **pb12** (en/LCL) unit_amount: rules 42 / truth 217.8: RULES wrong (no model reading to compare)
- **pb12** (en/LCL) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **pb12** (en/LCL) total: rules 134.4 / truth 217.8: RULES wrong (no model reading to compare)
- **pb13** (en/LCL) coverage: rules {"from":"door","to":null,"covers_to":"Shuwaikh"} / truth {"from":"door","to":"port","covers_to":"Shuwaikh port"}: RULES wrong (no model reading to compare)
- **pb14** (en/LCL) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **pb14** (en/LCL) valid_until: rules null / truth "2027-01-10": RULES wrong (no model reading to compare)
- **pb14** (en/LCL) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **pb15** (en/air) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **pb15** (en/air) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **pb15** (en/air) valid_until: rules null / truth "2026-12-08": RULES wrong (no model reading to compare)
- **pb18** (en/air) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **pb18** (en/air) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **pb18** (en/air) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **pb18** (en/air) unit_amount: rules null / truth 3.4: RULES wrong (no model reading to compare)
- **pb18** (en/air) routing: rules null / truth "via_hub": RULES wrong (no model reading to compare)
- **pb18** (en/air) via_port: rules null / truth "Muscat": RULES wrong (no model reading to compare)
- **pb18** (en/air) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **pb18** (en/air) valid_until: rules null / truth "2026-12-18": RULES wrong (no model reading to compare)
- **pb18** (en/air) total: rules null / truth 1156: RULES wrong (no model reading to compare)
- **pb19** (en/air) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **pb19** (en/air) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **pb19** (en/air) valid_until: rules null / truth "2026-12-15": RULES wrong (no model reading to compare)
- **pb19** (en/air) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **pb20** (en/air) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **pb20** (en/air) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **pb20** (en/air) unit: rules null / truth "lump_sum": RULES wrong (no model reading to compare)
- **pb20** (en/air) unit_amount: rules null / truth 395: RULES wrong (no model reading to compare)
- **pb20** (en/air) coverage: rules null / truth {"from":"door","to":"airport","covers_to":"DXB airport"}: RULES wrong (no model reading to compare)
- **pb20** (en/air) transit_days: rules null / truth 3: RULES wrong (no model reading to compare)
- **pb20** (en/air) total: rules null / truth 395: RULES wrong (no model reading to compare)
- **pb21** (en/road) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **pb21** (en/road) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **pb21** (en/road) total: rules null / truth 1800: RULES wrong (no model reading to compare)
- **pb22** (en/road) unit: rules "per_container" / truth "per_truck": RULES wrong (no model reading to compare)
- **pb22** (en/road) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **pb22** (en/road) total: rules null / truth 13000: RULES wrong (no model reading to compare)
- **pb23** (en/road) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **pb23** (en/road) total: rules null / truth 960: RULES wrong (no model reading to compare)
- **pb24** (en/road) coverage: rules null / truth {"from":null,"to":null,"covers_to":"Hatta border"}: RULES wrong (no model reading to compare)
- **pb24** (en/road) valid_until: rules null / truth "2026-12-15": RULES wrong (no model reading to compare)
- **pb24** (en/road) total: rules null / truth 420: RULES wrong (no model reading to compare)
- **pb24** (en/road) stopShort: rules false / truth true: RULES wrong (no model reading to compare)
- **pb25** (en/road) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **pb25** (en/road) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **pb25** (en/road) total: rules null / truth 840: RULES wrong (no model reading to compare)
- **pb26** (en/road) outcome: rules "nothing" / truth "options": RULES wrong (no model reading to compare)
- **pb26** (en/road) options: rules 0 / truth 1: RULES wrong (no model reading to compare)

## Whole flow (rules check the model) that differs from truth
- no model readings yet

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
- no model readings yet

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **30**, expected about **USD 0.2171** at the earlier runs' average cost per call.
This script's cap: 32 calls or USD 0.4 (MAX_CALLS / MAX_USD; ONLY=affected uses 0 calls / USD 0). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| partner-quote | claude-sonnet-5-5 | 30 | 30 | 1 | 0.007236 | 0.2171 | 598 earlier calls (usage logs) |
Whole-flow requests (replayed, never recorded) with no cassette, among the cases that have one for the direct ask: 0.
