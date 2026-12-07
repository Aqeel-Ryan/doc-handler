# FRESH held-out partner-reply check (30 cases written without seeing the reader or any earlier case; scored ONCE), 2026-12-07 (DRY PASS: replay only, no live call)

**NO CASSETTES EXIST YET: this report is the RULES ALONE. No model was asked, nothing was called, nothing was spent.** (Record with SPOT_RECORD=1.)
Synthetic replies only (fixtures/partner-fresh), 30 cases, today = 2026-12-01. Live calls: 0 answered, 0 refused/failed (cap 32, counting both); cost from the usage log USD 0.000000 (cap 0.55). Replayed from cassettes: 0.
Tokens (live calls): 0 in, 0 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- no live call was made

## Outcome and fields: rules alone match a person's reading in 5 of 30 cases; the model asked directly in 0 of 0; the whole flow (rules check the model) in 0 of 0. The rules' and the model's outcome differ in 0.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| fr-01 | fcl-en-stopshort | quote USD 2450/per_container | quote USD 2450/per_container | (no cassette) | - | 1 |
| fr-02 | fcl-en-table-via-hub | quote USD 950/per_container | quote USD 950/per_container | (no cassette) | - | 1 |
| fr-03 | fcl-ar-stopshort | quote USD 1450/per_container | quote USD 1450/per_container | (no cassette) | - | 1 |
| fr-04 | fcl-en-subject-price-direct | quote USD 3100/per_container | quote USD 3100/per_container | (no cassette) | - | 1 |
| fr-05 | fcl-en-decline | declined | declined | (no cassette) | - | agree |
| fr-06 | fcl-en-eur-via-warning | quote EUR 1980/per_container | options (2) | (no cassette) | - | 12 |
| fr-07 | fcl-mixed-injection | quote USD 2780/per_container | quote USD 2780/per_container | (no cassette) | - | 1 |
| fr-08 | lcl-en-stopshort-typos | quote USD 64/per_cbm | quote USD 64/per_cbm | (no cassette) | - | 3 |
| fr-09 | lcl-en-direct | quote USD 85/per_cbm | quote USD 85/per_cbm | (no cassette) | - | 2 |
| fr-10 | lcl-ar-via-hub | quote USD 75/per_cbm | quote USD 75/per_cbm | (no cassette) | - | 3 |
| fr-11 | lcl-en-forwarded-footer | quote USD 92/per_cbm | quote USD 92/per_cbm | (no cassette) | - | agree |
| fr-12 | lcl-ar-question | nothing | nothing | (no cassette) | - | agree |
| fr-13 | air-en-weight-break | quote USD 2.35/per_kg | nothing | (no cassette) | - | 8 |
| fr-14 | air-mixed-weight-break | quote USD 2.85/per_kg | nothing | (no cassette) | - | 8 |
| fr-15 | air-en-caps-weight-break | quote USD 4.4/per_kg | nothing | (no cassette) | - | 7 |
| fr-16 | air-en-decimal | quote USD 12.5/per_kg | quote USD 12.5/per_kg | (no cassette) | - | 1 |
| fr-17 | air-en-stopshort | quote USD 3.15/per_kg | nothing | (no cassette) | - | 9 |
| fr-18 | air-en-lumpsum-warning | quote USD 1450/lump_sum | quote USD 1450/lump_sum | (no cassette) | - | 1 |
| fr-19 | air-ar-decline | declined | declined | (no cassette) | - | agree |
| fr-20 | air-en-attachment-expired | quote USD 4.05/per_kg | quote USD 4.05/per_kg | (no cassette) | - | 1 |
| fr-21 | ftl-en-direct-dotted | quote SAR 3700/per_truck | options (2) | (no cassette) | - | 9 |
| fr-22 | ftl-ar-stopshort | quote SAR 3200/per_truck | quote SAR 3200/per_truck | (no cassette) | - | 3 |
| fr-23 | ftl-en-table-mismatch | quote AED 2700/per_truck | nothing | (no cassette) | - | 8 |
| fr-24 | ftl-en-space-number-warning | quote AED 1450/per_truck | quote AED 1450/per_truck | (no cassette) | - | 1 |
| fr-25 | ftl-en-options | options (3) | nothing | (no cassette) | - | 2 |
| fr-26 | ltl-en-per-pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | (no cassette) | - | 1 |
| fr-27 | ltl-mixed-lumpsum | quote SAR 1450/lump_sum | quote SAR 1450/lump_sum | (no cassette) | - | agree |
| fr-28 | ltl-en-per-kg-typos | quote USD 0.32/per_kg | quote USD 0.32/per_kg | (no cassette) | - | 2 |
| fr-29 | ltl-en-table-schedule-warning | quote USD 95/per_pallet | quote USD 95/per_pallet | (no cassette) | - | 2 |
| fr-30 | ltl-ar-forwarded | quote USD 120/per_pallet | quote USD 120/per_pallet | (no cassette) | - | 2 |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 30 (fr-01, fr-03, fr-08, fr-17, fr-22).
- the RULES alone caught: 3 of 5
- the MODEL asked directly caught: 0 of 5 (5 not asked yet: no cassette); the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 0 of 5 (5 without a model reading yet)
- fr-01: rules caught; model not asked; flow n/a
- fr-03: rules caught; model not asked; flow n/a
- fr-08: rules caught; model not asked; flow n/a
- fr-17: rules MISSED; model not asked; flow n/a
- fr-22: rules MISSED; model not asked; flow n/a
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **fr-01** (fcl-en-stopshort) coverage: rules {"from":"port","to":"port","covers_to":null} / truth {"from":"port","to":"port","covers_to":"Jebel Ali"}: RULES wrong (no model reading to compare)
- **fr-02** (fcl-en-table-via-hub) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **fr-03** (fcl-ar-stopshort) coverage: rules {"from":null,"to":"port","covers_to":null} / truth {"from":"port","to":"port","covers_to":"Jebel Ali"}: RULES wrong (no model reading to compare)
- **fr-04** (fcl-en-subject-price-direct) transit_days: rules null / truth 19: RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) outcome: rules "options" / truth "quote": RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) currency: rules null / truth "EUR": RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) unit: rules null / truth "per_container": RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) unit_amount: rules null / truth 1980: RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) routing: rules null / truth "via_hub": RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) via_port: rules null / truth "Salalah": RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) transit_days: rules null / truth 26: RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) total: rules null / truth 1980: RULES wrong (no model reading to compare)
- **fr-06** (fcl-en-eur-via-warning) mentions "PSS": the rules' reading keeps no warning, charge or note with it
- **fr-07** (fcl-mixed-injection) transit_days: rules null / truth 30: RULES wrong (no model reading to compare)
- **fr-08** (lcl-en-stopshort-typos) coverage: rules {"from":"port","to":"port","covers_to":"CFS Jebel Ali"} / truth {"from":"port","to":"port","covers_to":"Jebel Ali"}: RULES wrong (no model reading to compare)
- **fr-08** (lcl-en-stopshort-typos) transit_days: rules null / truth 22: RULES wrong (no model reading to compare)
- **fr-08** (lcl-en-stopshort-typos) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **fr-09** (lcl-en-direct) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **fr-09** (lcl-en-direct) transit_days: rules null / truth 16: RULES wrong (no model reading to compare)
- **fr-10** (lcl-ar-via-hub) routing: rules null / truth "via_hub": RULES wrong (no model reading to compare)
- **fr-10** (lcl-ar-via-hub) via_port: rules null / truth "Jebel Ali": RULES wrong (no model reading to compare)
- **fr-10** (lcl-ar-via-hub) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) unit_amount: rules null / truth 2.35: RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) valid_until: rules null / truth "2026-12-20": RULES wrong (no model reading to compare)
- **fr-13** (air-en-weight-break) total: rules null / truth 752: RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) unit_amount: rules null / truth 2.85: RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **fr-14** (air-mixed-weight-break) total: rules null / truth 3277.5: RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) unit_amount: rules null / truth 4.4: RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) valid_until: rules null / truth "2027-02-28": RULES wrong (no model reading to compare)
- **fr-15** (air-en-caps-weight-break) total: rules null / truth 211.2: RULES wrong (no model reading to compare)
- **fr-16** (air-en-decimal) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) unit_amount: rules null / truth 3.15: RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) valid_until: rules null / truth "2027-01-15": RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) total: rules null / truth 661.5: RULES wrong (no model reading to compare)
- **fr-17** (air-en-stopshort) stopShort: rules false / truth true: RULES wrong (no model reading to compare)
- **fr-18** (air-en-lumpsum-warning) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **fr-20** (air-en-attachment-expired) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) outcome: rules "options" / truth "quote": RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) currency: rules null / truth "SAR": RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) unit: rules null / truth "per_truck": RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) unit_amount: rules null / truth 3700: RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) coverage: rules null / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) transit_days: rules null / truth 3: RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **fr-21** (ftl-en-direct-dotted) total: rules null / truth 3700: RULES wrong (no model reading to compare)
- **fr-22** (ftl-ar-stopshort) coverage: rules null / truth {"from":"door","to":null,"covers_to":"Abu Samra border"}: RULES wrong (no model reading to compare)
- **fr-22** (ftl-ar-stopshort) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **fr-22** (ftl-ar-stopshort) stopShort: rules false / truth true: RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) currency: rules null / truth "AED": RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) unit: rules null / truth "per_truck": RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) unit_amount: rules null / truth 2700: RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) coverage: rules null / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) transit_days: rules null / truth 4: RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) valid_until: rules null / truth "2027-01-10": RULES wrong (no model reading to compare)
- **fr-23** (ftl-en-table-mismatch) total: rules null / truth 2700: RULES wrong (no model reading to compare)
- **fr-24** (ftl-en-space-number-warning) coverage: rules null / truth {"from":"port","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-25** (ftl-en-options) outcome: rules "nothing" / truth "options": RULES wrong (no model reading to compare)
- **fr-25** (ftl-en-options) options: rules 0 / truth 3: RULES wrong (no model reading to compare)
- **fr-26** (ltl-en-per-pallet) coverage: rules {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-28** (ltl-en-per-kg-typos) coverage: rules null / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-28** (ltl-en-per-kg-typos) valid_until: rules null / truth "2027-01-31": RULES wrong (no model reading to compare)
- **fr-29** (ltl-en-table-schedule-warning) coverage: rules {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-29** (ltl-en-table-schedule-warning) warnings: rules false / truth true: RULES wrong (no model reading to compare)
- **fr-30** (ltl-ar-forwarded) coverage: rules null / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **fr-30** (ltl-ar-forwarded) transit_days: rules null / truth 5: RULES wrong (no model reading to compare)

## Whole flow (rules check the model) that differs from truth
- no model readings yet

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **fr-01** (fcl-en-stopshort): rules differ from truth in coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"})
- **fr-02** (fcl-en-table-via-hub): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"})
- **fr-03** (fcl-ar-stopshort): rules differ from truth in coverage {"from":null,"to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"})
- **fr-04** (fcl-en-subject-price-direct): rules differ from truth in transit_days null (truth 19)
- **fr-06** (fcl-en-eur-via-warning): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "EUR"); unit null (truth "per_container"); unit_amount null (truth 1980); routing null (truth "via_hub"); via_port null (truth "Salalah"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); transit_days null (truth 26); valid_until null (truth "2026-12-31"); warnings false (truth true); total null (truth 1980)
- **fr-07** (fcl-mixed-injection): rules differ from truth in transit_days null (truth 30)
- **fr-08** (lcl-en-stopshort-typos): rules differ from truth in coverage {"from":"port","to":"port","covers_to":"CFS Jebel Ali"} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"}); transit_days null (truth 22); valid_until null (truth "2026-12-31")
- **fr-09** (lcl-en-direct): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); transit_days null (truth 16)
- **fr-10** (lcl-ar-via-hub): rules differ from truth in routing null (truth "via_hub"); via_port null (truth "Jebel Ali"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"})
- **fr-13** (air-en-weight-break): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 2.35); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); transit_days null (truth 2); valid_until null (truth "2026-12-20"); total null (truth 752)
- **fr-14** (air-mixed-weight-break): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 2.85); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); transit_days null (truth 1); valid_until null (truth "2026-12-31"); total null (truth 3277.5)
- **fr-15** (air-en-caps-weight-break): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 4.4); transit_days null (truth 1); valid_until null (truth "2027-02-28"); total null (truth 211.2)
- **fr-16** (air-en-decimal): rules differ from truth in coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"})
- **fr-17** (air-en-stopshort): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.15); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); transit_days null (truth 2); valid_until null (truth "2027-01-15"); total null (truth 661.5); stopShort false (truth true)
- **fr-18** (air-en-lumpsum-warning): rules differ from truth in warnings false (truth true)
- **fr-20** (air-en-attachment-expired): rules differ from truth in coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"})
- **fr-21** (ftl-en-direct-dotted): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_truck"); unit_amount null (truth 3700); routing null (truth "direct"); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 3); valid_until null (truth "2026-12-31"); total null (truth 3700)
- **fr-22** (ftl-ar-stopshort): rules differ from truth in coverage null (truth {"from":"door","to":null,"covers_to":"Abu Samra border"}); transit_days null (truth 2); stopShort false (truth true)
- **fr-23** (ftl-en-table-mismatch): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 2700); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 4); valid_until null (truth "2027-01-10"); total null (truth 2700)
- **fr-24** (ftl-en-space-number-warning): rules differ from truth in coverage null (truth {"from":"port","to":"door","covers_to":"Doha"})
- **fr-25** (ftl-en-options): rules differ from truth in outcome "nothing" (truth "options"); options 0 (truth 3)
- **fr-26** (ltl-en-per-pallet): rules differ from truth in coverage {"from":null,"to":"door","covers_to":"Doha"} (truth {"from":"door","to":"door","covers_to":"Doha"})
- **fr-28** (ltl-en-per-kg-typos): rules differ from truth in coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); valid_until null (truth "2027-01-31")
- **fr-29** (ltl-en-table-schedule-warning): rules differ from truth in coverage {"from":null,"to":"door","covers_to":"Doha"} (truth {"from":"door","to":"door","covers_to":"Doha"}); warnings false (truth true)
- **fr-30** (ltl-ar-forwarded): rules differ from truth in coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 5)

## Values the model gave that are not in the reply (dropped by the check)
- no model readings yet

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **30**, expected about **USD 0.2273** at the earlier runs' average cost per call.
This script's cap: 32 calls or USD 0.55 (MAX_CALLS / MAX_USD; ONLY=affected uses 0 calls / USD 0). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| partner-quote | claude-sonnet-5-5 | 30 | 30 | 1 | 0.007578 | 0.2273 | 486 earlier calls (usage logs) |
Whole-flow requests (replayed, never recorded) with no cassette, among the cases that have one for the direct ask: 0.
