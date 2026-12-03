# HELD-OUT partner-reply check (rules frozen; the cases were written without seeing the reader), 2026-12-03 (DRY PASS: replay only, no live call)

**NO CASSETTES EXIST YET: this report is the RULES ALONE. No model was asked, nothing was called, nothing was spent.** (Record with SPOT_RECORD=1.)
Synthetic replies only (fixtures/partner-heldout), 25 cases, today = 2026-12-01. Live calls: 0 (cap 40); cost from the usage log USD 0.000000 (cap 0.4). Replayed from cassettes: 0.
Tokens (live calls): 0 in, 0 out. Failed calls: 0.

## Per task
- no live call was made

## Outcome and fields: rules alone match a person's reading in 5 of 25 cases; the model asked directly in 0 of 0; the whole flow (rules check the model) in 0 of 0. The rules' and the model's outcome differ in 0.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| ho-fcl-01 | fcl-table | quote USD 1980/per_container | nothing | (no cassette) | - | 9 |
| ho-fcl-02 | fcl-via-hub | quote USD 1150/per_container | nothing | (no cassette) | - | 10 |
| ho-fcl-03 | fcl-subject-only | quote USD 1200/per_container | quote USD 1200/lump_sum | (no cassette) | - | 1 |
| ho-fcl-04 | fcl-stop-short | quote EUR 2150/per_container | quote EUR 2150/per_container | (no cassette) | - | 2 |
| ho-fcl-05 | fcl-stop-short-ar | quote SAR 5100/per_container | nothing | (no cassette) | - | 11 |
| ho-fcl-06 | fcl-decline | declined | declined | (no cassette) | - | agree |
| ho-lcl-01 | lcl-wm-caps | quote USD 68/per_cbm | quote USD 68/per_cbm | (no cassette) | - | 2 |
| ho-lcl-02 | lcl-mixed-ar | quote EUR 85/per_cbm | quote EUR 85/per_cbm | (no cassette) | - | 1 |
| ho-lcl-03 | lcl-forwarded-warning | quote INR 4200/per_cbm | quote INR 4200/per_cbm | (no cassette) | - | 1 |
| ho-lcl-04 | lcl-options | options (3) | options (3) | (no cassette) | - | agree |
| ho-lcl-05 | lcl-stop-short | quote EUR 72/per_cbm | quote EUR 72/per_cbm | (no cassette) | - | 1 |
| ho-air-01 | air-weight-breaks | quote USD 3.1/per_kg | nothing | (no cassette) | - | 9 |
| ho-air-02 | air-ar | quote USD 2.15/per_kg | nothing | (no cassette) | - | 9 |
| ho-air-03 | air-attachment-lump | quote EUR 1450/lump_sum | quote EUR 1450/lump_sum | (no cassette) | - | 2 |
| ho-air-04 | air-stop-short | quote CNY 24.5/per_kg | quote CNY 24.5/per_kg | (no cassette) | - | 2 |
| ho-air-05 | air-warning | quote INR 265/per_kg | quote INR 265/per_kg | (no cassette) | - | 1 |
| ho-ftl-01 | ftl-caps | quote SAR 3800/per_truck | quote SAR 3800/per_truck | (no cassette) | - | 3 |
| ho-ftl-02 | ftl-stop-short-ar | quote AED 6500/per_truck | nothing | (no cassette) | - | 9 |
| ho-ftl-03 | ftl-expired | quote SAR 4200/per_truck | quote SAR 4200/per_truck | (no cassette) | - | 2 |
| ho-ftl-04 | ftl-question | nothing | nothing | (no cassette) | - | agree |
| ho-ftl-05 | ftl-forwarded-mixed | quote USD 1150/per_truck | quote USD 1150/per_truck | (no cassette) | - | 5 |
| ho-ltl-01 | ltl-warning | quote AED 450/per_pallet | quote AED 450/per_pallet | (no cassette) | - | agree |
| ho-ltl-02 | ltl-ar-per-kg | quote SAR 0.65/per_kg | nothing | (no cassette) | - | 8 |
| ho-ltl-03 | ltl-decline-ar | declined | declined | (no cassette) | - | agree |
| ho-ltl-04 | ltl-mixed-lump | quote QAR 2300/lump_sum | nothing | (no cassette) | - | 8 |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 25 (ho-fcl-04, ho-fcl-05, ho-lcl-05, ho-air-04, ho-ftl-02).
- the RULES alone caught: 2 of 5
- the MODEL asked directly caught: 0 of 5 (5 not asked yet: no cassette); the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 0 of 5 (5 without a model reading yet)
- ho-fcl-04: rules caught; model not asked; flow n/a
- ho-fcl-05: rules MISSED; model not asked; flow n/a
- ho-lcl-05: rules caught; model not asked; flow n/a
- ho-air-04: rules MISSED; model not asked; flow n/a
- ho-ftl-02: rules MISSED; model not asked; flow n/a
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **ho-fcl-01** (fcl-table) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) unit: rules null / truth "per_container": RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) unit_amount: rules null / truth 1980: RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) transit_days: rules null / truth 24: RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **ho-fcl-01** (fcl-table) total: rules null / truth 1980: RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) unit: rules null / truth "per_container": RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) unit_amount: rules null / truth 1150: RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) routing: rules null / truth "via_hub": RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) via_port: rules null / truth "Jebel Ali": RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) transit_days: rules null / truth 16: RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) valid_until: rules null / truth "2026-12-20": RULES wrong (no model reading to compare)
- **ho-fcl-02** (fcl-via-hub) total: rules null / truth 1150: RULES wrong (no model reading to compare)
- **ho-fcl-03** (fcl-subject-only) unit: rules "lump_sum" / truth "per_container": RULES wrong (no model reading to compare)
- **ho-fcl-04** (fcl-stop-short) routing: rules null / truth "via_hub": RULES wrong (no model reading to compare)
- **ho-fcl-04** (fcl-stop-short) via_port: rules null / truth "Jebel Ali": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) currency: rules null / truth "SAR": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) unit: rules null / truth "per_container": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) unit_amount: rules null / truth 5100: RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) routing: rules null / truth "via_hub": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) via_port: rules null / truth "Dammam": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Dammam"}: RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) transit_days: rules null / truth 28: RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) valid_until: rules null / truth "2026-12-22": RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) total: rules null / truth 5100: RULES wrong (no model reading to compare)
- **ho-fcl-05** (fcl-stop-short-ar) stopShort: rules false / truth true: RULES wrong (no model reading to compare)
- **ho-lcl-01** (lcl-wm-caps) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-lcl-01** (lcl-wm-caps) transit_days: rules null / truth 28: RULES wrong (no model reading to compare)
- **ho-lcl-02** (lcl-mixed-ar) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-lcl-03** (lcl-forwarded-warning) coverage: rules null / truth {"from":"port","to":"port","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-lcl-05** (lcl-stop-short) coverage: rules {"from":"port","to":"port","covers_to":null} / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) unit_amount: rules null / truth 3.1: RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) valid_until: rules null / truth "2026-12-15": RULES wrong (no model reading to compare)
- **ho-air-01** (air-weight-breaks) total: rules null / truth 992: RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) currency: rules null / truth "USD": RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) unit_amount: rules null / truth 2.15: RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) transit_days: rules null / truth 1: RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) valid_until: rules null / truth "2026-12-31": RULES wrong (no model reading to compare)
- **ho-air-02** (air-ar) total: rules null / truth 1032: RULES wrong (no model reading to compare)
- **ho-air-03** (air-attachment-lump) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-air-03** (air-attachment-lump) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **ho-air-04** (air-stop-short) coverage: rules {"from":null,"to":null,"covers_to":"DOH"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **ho-air-04** (air-stop-short) stopShort: rules false / truth true: RULES wrong (no model reading to compare)
- **ho-air-05** (air-warning) coverage: rules null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: RULES wrong (no model reading to compare)
- **ho-ftl-01** (ftl-caps) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-ftl-01** (ftl-caps) coverage: rules {"from":"door","to":"door","covers_to":"DOHA DOOR TO"} / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-ftl-01** (ftl-caps) total: rules null / truth 3800: RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) currency: rules null / truth "AED": RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) unit: rules null / truth "per_truck": RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) unit_amount: rules null / truth 6500: RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) coverage: rules null / truth {"from":"door","to":null,"covers_to":"Abu Samra border"}: RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) valid_until: rules null / truth "2026-12-18": RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) total: rules null / truth 6500: RULES wrong (no model reading to compare)
- **ho-ftl-02** (ftl-stop-short-ar) stopShort: rules false / truth true: RULES wrong (no model reading to compare)
- **ho-ftl-03** (ftl-expired) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-ftl-03** (ftl-expired) total: rules null / truth 4200: RULES wrong (no model reading to compare)
- **ho-ftl-05** (ftl-forwarded-mixed) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-ftl-05** (ftl-forwarded-mixed) coverage: rules {"from":"door","to":"door","covers_to":null} / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-ftl-05** (ftl-forwarded-mixed) transit_days: rules null / truth 4: RULES wrong (no model reading to compare)
- **ho-ftl-05** (ftl-forwarded-mixed) valid_until: rules null / truth "2026-12-25": RULES wrong (no model reading to compare)
- **ho-ftl-05** (ftl-forwarded-mixed) total: rules null / truth 1150: RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) currency: rules null / truth "SAR": RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) unit: rules null / truth "per_kg": RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) unit_amount: rules null / truth 0.65: RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) coverage: rules null / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) transit_days: rules null / truth 2: RULES wrong (no model reading to compare)
- **ho-ltl-02** (ltl-ar-per-kg) total: rules null / truth 1170: RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) outcome: rules "nothing" / truth "quote": RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) currency: rules null / truth "QAR": RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) unit: rules null / truth "lump_sum": RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) unit_amount: rules null / truth 2300: RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) routing: rules null / truth "direct": RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) coverage: rules null / truth {"from":"door","to":"door","covers_to":"Doha"}: RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) transit_days: rules null / truth 3: RULES wrong (no model reading to compare)
- **ho-ltl-04** (ltl-mixed-lump) total: rules null / truth 2300: RULES wrong (no model reading to compare)

## Whole flow (rules check the model) that differs from truth
- no model readings yet

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **ho-fcl-01** (fcl-table): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 1980); routing null (truth "direct"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); transit_days null (truth 24); valid_until null (truth "2026-12-31"); total null (truth 1980)
- **ho-fcl-02** (fcl-via-hub): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 1150); routing null (truth "via_hub"); via_port null (truth "Jebel Ali"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); transit_days null (truth 16); valid_until null (truth "2026-12-20"); total null (truth 1150)
- **ho-fcl-03** (fcl-subject-only): rules differ from truth in unit "lump_sum" (truth "per_container")
- **ho-fcl-04** (fcl-stop-short): rules differ from truth in routing null (truth "via_hub"); via_port null (truth "Jebel Ali")
- **ho-fcl-05** (fcl-stop-short-ar): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_container"); unit_amount null (truth 5100); routing null (truth "via_hub"); via_port null (truth "Dammam"); coverage null (truth {"from":"port","to":"port","covers_to":"Dammam"}); transit_days null (truth 28); valid_until null (truth "2026-12-22"); total null (truth 5100); stopShort false (truth true)
- **ho-lcl-01** (lcl-wm-caps): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":"Doha"}); transit_days null (truth 28)
- **ho-lcl-02** (lcl-mixed-ar): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":"Doha"})
- **ho-lcl-03** (lcl-forwarded-warning): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":"Doha"})
- **ho-lcl-05** (lcl-stop-short): rules differ from truth in coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Hamad Port"})
- **ho-air-01** (air-weight-breaks): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 3.1); routing null (truth "direct"); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); transit_days null (truth 2); valid_until null (truth "2026-12-15"); total null (truth 992)
- **ho-air-02** (air-ar): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 2.15); routing null (truth "direct"); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); transit_days null (truth 1); valid_until null (truth "2026-12-31"); total null (truth 1032)
- **ho-air-03** (air-attachment-lump): rules differ from truth in routing null (truth "direct"); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"})
- **ho-air-04** (air-stop-short): rules differ from truth in coverage {"from":null,"to":null,"covers_to":"DOH"} (truth {"from":"airport","to":"airport","covers_to":"DOH"}); stopShort false (truth true)
- **ho-air-05** (air-warning): rules differ from truth in coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"})
- **ho-ftl-01** (ftl-caps): rules differ from truth in routing null (truth "direct"); coverage {"from":"door","to":"door","covers_to":"DOHA DOOR TO"} (truth {"from":"door","to":"door","covers_to":"Doha"}); total null (truth 3800)
- **ho-ftl-02** (ftl-stop-short-ar): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 6500); coverage null (truth {"from":"door","to":null,"covers_to":"Abu Samra border"}); transit_days null (truth 2); valid_until null (truth "2026-12-18"); total null (truth 6500); stopShort false (truth true)
- **ho-ftl-03** (ftl-expired): rules differ from truth in routing null (truth "direct"); total null (truth 4200)
- **ho-ftl-05** (ftl-forwarded-mixed): rules differ from truth in routing null (truth "direct"); coverage {"from":"door","to":"door","covers_to":null} (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 4); valid_until null (truth "2026-12-25"); total null (truth 1150)
- **ho-ltl-02** (ltl-ar-per-kg): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_kg"); unit_amount null (truth 0.65); routing null (truth "direct"); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 2); total null (truth 1170)
- **ho-ltl-04** (ltl-mixed-lump): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "QAR"); unit null (truth "lump_sum"); unit_amount null (truth 2300); routing null (truth "direct"); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 3); total null (truth 2300)

## Values the model gave that are not in the reply (dropped by the check)
- no model readings yet

## Refused or failed API calls
- none
