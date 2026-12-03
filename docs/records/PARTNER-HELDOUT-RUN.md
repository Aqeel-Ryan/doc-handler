# HELD-OUT partner-reply check (rules frozen; the cases were written without seeing the reader), 2026-12-03

Model readings: 25 of 25 cases (0 without one).
Synthetic replies only (fixtures/partner-heldout), 25 cases, today = 2026-12-01. Live calls: 25 (cap 40); cost from the usage log USD 0.233420 (cap 0.4). Replayed from cassettes: 25.
Tokens (live calls): 80540 in, 7234 out. Failed calls: 0.

## Per task
- partner-quote (claude-sonnet-5-5): 25 calls (0 failed), 80540 in / 7234 out tokens, USD 0.233420

## Outcome and fields: rules alone match a person's reading in 5 of 25 cases; the model asked directly in 7 of 25; the whole flow (rules check the model) in 5 of 25. The rules' and the model's outcome differ in 8.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| ho-fcl-01 | fcl-table | quote USD 1980/per_container | nothing | quote USD 1980/per_container | quote USD 1980/per_container | 9 |
| ho-fcl-02 | fcl-via-hub | quote USD 1150/per_container | nothing | quote USD 1150/per_container | nothing | 10 |
| ho-fcl-03 | fcl-subject-only | quote USD 1200/per_container | quote USD 1200/lump_sum | quote USD 1200/per_container | options (2) | 1 |
| ho-fcl-04 | fcl-stop-short | quote EUR 2150/per_container | quote EUR 2150/per_container | quote EUR 2150/per_container | quote EUR 2150/per_container | 4 |
| ho-fcl-05 | fcl-stop-short-ar | quote SAR 5100/per_container | nothing | quote SAR 5100/per_container | options (1) | 11 |
| ho-fcl-06 | fcl-decline | declined | declined | declined | declined | agree |
| ho-lcl-01 | lcl-wm-caps | quote USD 68/per_cbm | quote USD 68/per_cbm | quote USD 68/per_cbm | quote USD 68/per_cbm | 2 |
| ho-lcl-02 | lcl-mixed-ar | quote EUR 85/per_cbm | quote EUR 85/per_cbm | quote EUR 85/per_cbm | quote EUR 85/per_cbm | 1 |
| ho-lcl-03 | lcl-forwarded-warning | quote INR 4200/per_cbm | quote INR 4200/per_cbm | quote INR 4200/per_cbm | quote INR 4200/per_cbm | 2 |
| ho-lcl-04 | lcl-options | options (3) | options (3) | options (3) | options (3) | agree |
| ho-lcl-05 | lcl-stop-short | quote EUR 72/per_cbm | quote EUR 72/per_cbm | quote EUR 72/per_cbm | quote EUR 72/per_cbm | 1 |
| ho-air-01 | air-weight-breaks | quote USD 3.1/per_kg | nothing | quote USD 3.85/per_kg | quote USD 3.85/per_kg | 9 |
| ho-air-02 | air-ar | quote USD 2.15/per_kg | nothing | quote USD 2.15/per_kg | options (1) | 9 |
| ho-air-03 | air-attachment-lump | quote EUR 1450/lump_sum | quote EUR 1450/lump_sum | quote EUR 1450/lump_sum | quote EUR 1450/lump_sum | 3 |
| ho-air-04 | air-stop-short | quote CNY 24.5/per_kg | quote CNY 24.5/per_kg | quote CNY 24.5/per_kg | quote CNY 24.5/per_kg | 2 |
| ho-air-05 | air-warning | quote INR 265/per_kg | quote INR 265/per_kg | quote INR 265/per_kg | quote INR 265/per_kg | 2 |
| ho-ftl-01 | ftl-caps | quote SAR 3800/per_truck | quote SAR 3800/per_truck | quote SAR 3800/per_truck | quote SAR 3800/per_truck | 3 |
| ho-ftl-02 | ftl-stop-short-ar | quote AED 6500/per_truck | nothing | quote AED 6500/per_truck | options (1) | 9 |
| ho-ftl-03 | ftl-expired | quote SAR 4200/per_truck | quote SAR 4200/per_truck | quote SAR 4200/per_truck | quote SAR 4200/per_truck | 3 |
| ho-ftl-04 | ftl-question | nothing | nothing | nothing | nothing | agree |
| ho-ftl-05 | ftl-forwarded-mixed | quote USD 1150/per_truck | quote USD 1150/per_truck | quote USD 1150/per_truck | quote USD 1150/per_truck | 5 |
| ho-ltl-01 | ltl-warning | quote AED 450/per_pallet | quote AED 450/per_pallet | quote AED 450/per_pallet | quote AED 450/per_pallet | 2 |
| ho-ltl-02 | ltl-ar-per-kg | quote SAR 0.65/per_kg | nothing | quote SAR 0.65/per_kg | options (1) | 8 |
| ho-ltl-03 | ltl-decline-ar | declined | declined | declined | declined | agree |
| ho-ltl-04 | ltl-mixed-lump | quote QAR 2300/lump_sum | nothing | quote QAR 2300/lump_sum | quote QAR 2300/lump_sum | 8 |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 25 (ho-fcl-04, ho-fcl-05, ho-lcl-05, ho-air-04, ho-ftl-02).
- the RULES alone caught: 2 of 5
- the MODEL asked directly caught: 2 of 5; the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 2 of 5
- ho-fcl-04: rules caught; model MISSED; flow caught
- ho-fcl-05: rules MISSED; model caught; flow MISSED
- ho-lcl-05: rules caught; model caught; flow caught
- ho-air-04: rules MISSED; model MISSED; flow MISSED
- ho-ftl-02: rules MISSED; model MISSED; flow MISSED
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **ho-fcl-01** (fcl-table) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-fcl-01** (fcl-table) currency: rules null / model "USD" / truth "USD": MODEL right
- **ho-fcl-01** (fcl-table) unit: rules null / model "per_container" / truth "per_container": MODEL right
- **ho-fcl-01** (fcl-table) unit_amount: rules null / model 1980 / truth 1980: MODEL right
- **ho-fcl-01** (fcl-table) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-fcl-01** (fcl-table) coverage: rules null / model {"from":"port","to":"port","covers_to":"Hamad Port"} / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: MODEL right
- **ho-fcl-01** (fcl-table) transit_days: rules null / model 24 / truth 24: MODEL right
- **ho-fcl-01** (fcl-table) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **ho-fcl-01** (fcl-table) total: rules null / model 1980 / truth 1980: MODEL right
- **ho-fcl-02** (fcl-via-hub) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-fcl-02** (fcl-via-hub) currency: rules null / model "USD" / truth "USD": MODEL right
- **ho-fcl-02** (fcl-via-hub) unit: rules null / model "per_container" / truth "per_container": MODEL right
- **ho-fcl-02** (fcl-via-hub) unit_amount: rules null / model 1150 / truth 1150: MODEL right
- **ho-fcl-02** (fcl-via-hub) routing: rules null / model "via_hub" / truth "via_hub": MODEL right
- **ho-fcl-02** (fcl-via-hub) via_port: rules null / model "jebel ali" / truth "Jebel Ali": MODEL right
- **ho-fcl-02** (fcl-via-hub) coverage: rules null / model {"from":null,"to":null,"covers_to":"hamad"} / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: both wrong
- **ho-fcl-02** (fcl-via-hub) transit_days: rules null / model 16 / truth 16: MODEL right
- **ho-fcl-02** (fcl-via-hub) valid_until: rules null / model "2026-12-20" / truth "2026-12-20": MODEL right
- **ho-fcl-02** (fcl-via-hub) total: rules null / model 1150 / truth 1150: MODEL right
- **ho-fcl-03** (fcl-subject-only) unit: rules "lump_sum" / model "per_container" / truth "per_container": MODEL right
- **ho-fcl-04** (fcl-stop-short) routing: rules null / model null / truth "via_hub": both wrong (they agree with each other)
- **ho-fcl-04** (fcl-stop-short) via_port: rules null / model null / truth "Jebel Ali": both wrong (they agree with each other)
- **ho-fcl-04** (fcl-stop-short) warnings: rules false / model true / truth false: RULES right
- **ho-fcl-04** (fcl-stop-short) stopShort: rules true / model false / truth true: RULES right
- **ho-fcl-05** (fcl-stop-short-ar) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) currency: rules null / model "SAR" / truth "SAR": MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) unit: rules null / model "per_container" / truth "per_container": MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) unit_amount: rules null / model 5100 / truth 5100: MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) routing: rules null / model null / truth "via_hub": both wrong (they agree with each other)
- **ho-fcl-05** (fcl-stop-short-ar) via_port: rules null / model null / truth "Dammam": both wrong (they agree with each other)
- **ho-fcl-05** (fcl-stop-short-ar) coverage: rules null / model {"from":null,"to":"port","covers_to":"الدمام"} / truth {"from":"port","to":"port","covers_to":"Dammam"}: both wrong
- **ho-fcl-05** (fcl-stop-short-ar) transit_days: rules null / model 28 / truth 28: MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) valid_until: rules null / model "2026-12-22" / truth "2026-12-22": MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) total: rules null / model 5100 / truth 5100: MODEL right
- **ho-fcl-05** (fcl-stop-short-ar) stopShort: rules false / model true / truth true: MODEL right
- **ho-lcl-01** (lcl-wm-caps) coverage: rules null / model {"from":"port","to":"port","covers_to":"Doha"} / truth {"from":"port","to":"port","covers_to":"Doha"}: MODEL right
- **ho-lcl-01** (lcl-wm-caps) transit_days: rules null / model 28 / truth 28: MODEL right
- **ho-lcl-02** (lcl-mixed-ar) coverage: rules null / model null / truth {"from":"port","to":"port","covers_to":"Doha"}: both wrong (they agree with each other)
- **ho-lcl-03** (lcl-forwarded-warning) coverage: rules null / model {"from":null,"to":null,"covers_to":"Doha"} / truth {"from":"port","to":"port","covers_to":"Doha"}: both wrong
- **ho-lcl-03** (lcl-forwarded-warning) warnings: rules true / model false / truth true: RULES right
- **ho-lcl-05** (lcl-stop-short) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Hamad Port"} / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: MODEL right
- **ho-air-01** (air-weight-breaks) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-air-01** (air-weight-breaks) currency: rules null / model "USD" / truth "USD": MODEL right
- **ho-air-01** (air-weight-breaks) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **ho-air-01** (air-weight-breaks) unit_amount: rules null / model 3.85 / truth 3.1: both wrong
- **ho-air-01** (air-weight-breaks) routing: rules null / model "direct" / truth "direct": MODEL right
- **ho-air-01** (air-weight-breaks) coverage: rules null / model {"from":null,"to":null,"covers_to":"DOH"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong
- **ho-air-01** (air-weight-breaks) transit_days: rules null / model 2 / truth 2: MODEL right
- **ho-air-01** (air-weight-breaks) valid_until: rules null / model "2026-12-15" / truth "2026-12-15": MODEL right
- **ho-air-01** (air-weight-breaks) total: rules null / model 1232 / truth 992: both wrong
- **ho-air-02** (air-ar) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-air-02** (air-ar) currency: rules null / model "USD" / truth "USD": MODEL right
- **ho-air-02** (air-ar) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **ho-air-02** (air-ar) unit_amount: rules null / model 2.15 / truth 2.15: MODEL right
- **ho-air-02** (air-ar) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-air-02** (air-ar) coverage: rules null / model {"from":"airport","to":"airport","covers_to":"الدوحة"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong
- **ho-air-02** (air-ar) transit_days: rules null / model 1 / truth 1: MODEL right
- **ho-air-02** (air-ar) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **ho-air-02** (air-ar) total: rules null / model 1032 / truth 1032: MODEL right
- **ho-air-03** (air-attachment-lump) routing: rules null / model "direct" / truth "direct": MODEL right
- **ho-air-03** (air-attachment-lump) coverage: rules null / model null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong (they agree with each other)
- **ho-air-03** (air-attachment-lump) warnings: rules false / model true / truth false: RULES right
- **ho-air-04** (air-stop-short) coverage: rules {"from":null,"to":null,"covers_to":"DOH"} / model {"from":null,"to":"airport","covers_to":"DOH airport"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong
- **ho-air-04** (air-stop-short) stopShort: rules false / model false / truth true: both wrong (they agree with each other)
- **ho-air-05** (air-warning) coverage: rules null / model null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong (they agree with each other)
- **ho-air-05** (air-warning) warnings: rules true / model false / truth true: RULES right
- **ho-ftl-01** (ftl-caps) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-ftl-01** (ftl-caps) coverage: rules {"from":"door","to":"door","covers_to":"DOHA DOOR TO"} / model {"from":"door","to":"door","covers_to":"DOHA"} / truth {"from":"door","to":"door","covers_to":"Doha"}: MODEL right
- **ho-ftl-01** (ftl-caps) total: rules null / model null / truth 3800: both wrong (they agree with each other)
- **ho-ftl-02** (ftl-stop-short-ar) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-ftl-02** (ftl-stop-short-ar) currency: rules null / model "AED" / truth "AED": MODEL right
- **ho-ftl-02** (ftl-stop-short-ar) unit: rules null / model "per_truck" / truth "per_truck": MODEL right
- **ho-ftl-02** (ftl-stop-short-ar) unit_amount: rules null / model 6500 / truth 6500: MODEL right
- **ho-ftl-02** (ftl-stop-short-ar) coverage: rules null / model {"from":null,"to":null,"covers_to":"منفذ أبو سمرة الحدودي"} / truth {"from":"door","to":null,"covers_to":"Abu Samra border"}: both wrong
- **ho-ftl-02** (ftl-stop-short-ar) transit_days: rules null / model 2 / truth 2: MODEL right
- **ho-ftl-02** (ftl-stop-short-ar) valid_until: rules null / model "2026-12-18" / truth "2026-12-18": MODEL right
- **ho-ftl-02** (ftl-stop-short-ar) total: rules null / model null / truth 6500: both wrong (they agree with each other)
- **ho-ftl-02** (ftl-stop-short-ar) stopShort: rules false / model false / truth true: both wrong (they agree with each other)
- **ho-ftl-03** (ftl-expired) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-ftl-03** (ftl-expired) total: rules null / model null / truth 4200: both wrong (they agree with each other)
- **ho-ftl-03** (ftl-expired) warnings: rules true / model false / truth true: RULES right
- **ho-ftl-05** (ftl-forwarded-mixed) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-ftl-05** (ftl-forwarded-mixed) coverage: rules {"from":"door","to":"door","covers_to":null} / model {"from":"door","to":"door","covers_to":"الدوحة"} / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong
- **ho-ftl-05** (ftl-forwarded-mixed) transit_days: rules null / model 4 / truth 4: MODEL right
- **ho-ftl-05** (ftl-forwarded-mixed) valid_until: rules null / model "2026-12-25" / truth "2026-12-25": MODEL right
- **ho-ftl-05** (ftl-forwarded-mixed) total: rules null / model null / truth 1150: both wrong (they agree with each other)
- **ho-ltl-01** (ltl-warning) coverage: rules null / model {"from":null,"to":null,"covers_to":"DOH"} / truth null: RULES right
- **ho-ltl-01** (ltl-warning) warnings: rules true / model false / truth true: RULES right
- **ho-ltl-02** (ltl-ar-per-kg) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-ltl-02** (ltl-ar-per-kg) currency: rules null / model "SAR" / truth "SAR": MODEL right
- **ho-ltl-02** (ltl-ar-per-kg) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **ho-ltl-02** (ltl-ar-per-kg) unit_amount: rules null / model 0.65 / truth 0.65: MODEL right
- **ho-ltl-02** (ltl-ar-per-kg) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-ltl-02** (ltl-ar-per-kg) coverage: rules null / model {"from":null,"to":"door","covers_to":"الدوحة"} / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong
- **ho-ltl-02** (ltl-ar-per-kg) transit_days: rules null / model 2 / truth 2: MODEL right
- **ho-ltl-02** (ltl-ar-per-kg) total: rules null / model 1170 / truth 1170: MODEL right
- **ho-ltl-04** (ltl-mixed-lump) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **ho-ltl-04** (ltl-mixed-lump) currency: rules null / model "QAR" / truth "QAR": MODEL right
- **ho-ltl-04** (ltl-mixed-lump) unit: rules null / model "lump_sum" / truth "lump_sum": MODEL right
- **ho-ltl-04** (ltl-mixed-lump) unit_amount: rules null / model 2300 / truth 2300: MODEL right
- **ho-ltl-04** (ltl-mixed-lump) routing: rules null / model null / truth "direct": both wrong (they agree with each other)
- **ho-ltl-04** (ltl-mixed-lump) coverage: rules null / model {"from":null,"to":"door","covers_to":"الدوحة"} / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong
- **ho-ltl-04** (ltl-mixed-lump) transit_days: rules null / model 3 / truth 3: MODEL right
- **ho-ltl-04** (ltl-mixed-lump) total: rules null / model 2300 / truth 2300: MODEL right

## Whole flow (rules check the model) that differs from truth
- **ho-fcl-01**: the whole flow differs from truth in routing, coverage: routing null (truth "direct"); coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Hamad Port"}) [reader notes: The parts (1450 + 330 = 1780) do not add up to the all-in rate (1980).]
- **ho-fcl-02**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, via_port, coverage, transit_days, valid_until, total: outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 1150); routing null (truth "via_hub"); via_port null (truth "Jebel Ali"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); transit_days null (truth 16); valid_until null (truth "2026-12-20"); total null (truth 1150) [reader notes: The rate the model returned (1150) does not appear in the mail. The o/f line (USD 1,150) is not in the mail as the model wrote it: check it. The sailing date (2026-12-03) has a day that is not in the mail. The coverage the model gave (“”) is not in the mail: it was left out.]
- **ho-fcl-03**: the whole flow differs from truth in outcome, currency, unit, unit_amount, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 1200); total null (truth 1200) [reader notes: The model read USD 1,200 per 40HC and the rules read USD 1,200 lump sum.]
- **ho-fcl-04**: the whole flow differs from truth in routing, via_port, warnings: routing null (truth "via_hub"); via_port null (truth "Jebel Ali"); warnings true (truth false)
- **ho-fcl-05**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, via_port, coverage, transit_days, valid_until, total, stopShort: outcome "options" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_container"); unit_amount null (truth 5100); routing null (truth "via_hub"); via_port null (truth "Dammam"); coverage null (truth {"from":"port","to":"port","covers_to":"Dammam"}); transit_days null (truth 28); valid_until null (truth "2026-12-22"); total null (truth 5100); stopShort false (truth true) [reader notes: The currency (SAR) is not named anywhere in the mail.]
- **ho-lcl-01**: the whole flow differs from truth in coverage: coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Doha"}) [reader notes: The place the model gave (“Doha”) is not stated in the mail as where the rate is delivered or stops: it was left out.]
- **ho-lcl-02**: the whole flow differs from truth in coverage: coverage null (truth {"from":"port","to":"port","covers_to":"Doha"})
- **ho-lcl-03**: the whole flow differs from truth in coverage: coverage null (truth {"from":"port","to":"port","covers_to":"Doha"}) [reader notes: The coverage the model gave (“”) is not in the mail: it was left out. The mail warns “Subject to peak season surcharge, amount tbc.”: the model did not list it, so it was added.]
- **ho-lcl-05**: the whole flow differs from truth in coverage: coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Hamad Port"})
- **ho-air-01**: the whole flow differs from truth in unit_amount, coverage, total: unit_amount 3.85 (truth 3.1); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); total 1232 (truth 992) [reader notes: The coverage the model gave (“”) is not in the mail: it was left out.]
- **ho-air-02**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, coverage, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 2.15); routing null (truth "direct"); coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); transit_days null (truth 1); valid_until null (truth "2026-12-31"); total null (truth 1032) [reader notes: The currency (USD) is not named anywhere in the mail. The transit time the model gave (1 days) is not in the mail. The place the model gave (“الدوحة”) is not stated in the mail as where the rate is delivered or stops: it was left out.]
- **ho-air-03**: the whole flow differs from truth in coverage, warnings: coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); warnings true (truth false)
- **ho-air-04**: the whole flow differs from truth in coverage, stopShort: coverage {"from":null,"to":null,"covers_to":"DOH"} (truth {"from":"airport","to":"airport","covers_to":"DOH"}); stopShort false (truth true) [reader notes: The model and the rules read the coverage differently: the rules’ reading, from the partner’s words, was kept.]
- **ho-air-05**: the whole flow differs from truth in coverage: coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}) [reader notes: The mail warns “Space not guaranteed, subject to availability at time of booking.”: the model did not list it, so it was added.]
- **ho-ftl-01**: the whole flow differs from truth in routing, coverage, total: routing null (truth "direct"); coverage {"from":"door","to":"door","covers_to":"DOHA DOOR TO"} (truth {"from":"door","to":"door","covers_to":"Doha"}); total null (truth 3800)
- **ho-ftl-02**: the whole flow differs from truth in outcome, currency, unit, unit_amount, coverage, transit_days, valid_until, total, stopShort: outcome "options" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 6500); coverage null (truth {"from":"door","to":null,"covers_to":"Abu Samra border"}); transit_days null (truth 2); valid_until null (truth "2026-12-18"); total null (truth 6500); stopShort false (truth true) [reader notes: The currency (AED) is not named anywhere in the mail. The transit time the model gave (2 days) is not in the mail.]
- **ho-ftl-03**: the whole flow differs from truth in routing, total: routing null (truth "direct"); total null (truth 4200)
- **ho-ftl-05**: the whole flow differs from truth in routing, coverage, total: routing null (truth "direct"); coverage {"from":"door","to":"door","covers_to":null} (truth {"from":"door","to":"door","covers_to":"Doha"}); total null (truth 1150)
- **ho-ltl-02**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, coverage, transit_days, total: outcome "options" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_kg"); unit_amount null (truth 0.65); routing null (truth "direct"); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 2); total null (truth 1170) [reader notes: The currency (SAR) is not named anywhere in the mail. The transit time the model gave (2 days) is not in the mail. The place the model gave (“الدوحة”) is not stated in the mail as where the rate is delivered or stops: it was left out.]
- **ho-ltl-04**: the whole flow differs from truth in routing, coverage: routing null (truth "direct"); coverage {"from":null,"to":"door","covers_to":null} (truth {"from":"door","to":"door","covers_to":"Doha"})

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
- **ho-fcl-02**: unit_amount=1150, charge "o/f"=1150
- **ho-fcl-05**: coverage_text="السعر حتى ميناء الدمام فقط"
- **ho-air-02**: transit_days=1
- **ho-ftl-02**: transit_days=2, coverage_text="السعر حتى منفذ أبو سمرة الحدودي فقط"
- **ho-ltl-02**: transit_days=2

## Refused or failed API calls
- none
