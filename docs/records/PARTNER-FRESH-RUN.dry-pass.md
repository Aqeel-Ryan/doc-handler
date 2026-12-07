# FRESH held-out partner-reply check (30 cases written without seeing the reader or any earlier case; scored ONCE), 2026-12-07 (DRY PASS: replay only, no live call)

Model readings: 30 of 30 cases (0 without one).
Synthetic replies only (fixtures/partner-fresh), 30 cases, today = 2026-12-01. Live calls: 0 answered, 0 refused/failed (cap 8, counting both); cost from the usage log USD 0.000000 (cap 0.2). Replayed from cassettes: 60.
Tokens (live calls): 0 in, 0 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- no live call was made

## Outcome and fields: rules alone match a person's reading in 5 of 30 cases; the model asked directly in 12 of 30; the whole flow (rules check the model) in 9 of 30. The rules' and the model's outcome differ in 8.
(A case counts as right when every field the truth sets matches: outcome, currency, unit, price, routing, via port, coverage, transit, validity, warnings, total.)

| case | group | truth | rules alone | model (direct) | whole flow | differences |
|---|---|---|---|---|---|---|
| fr-01 | fcl-en-stopshort | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | quote USD 2450/per_container | 2 |
| fr-02 | fcl-en-table-via-hub | quote USD 950/per_container | quote USD 950/per_container | quote USD 950/per_container | quote USD 950/per_container | 1 |
| fr-03 | fcl-ar-stopshort | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | quote USD 1450/per_container | 1 |
| fr-04 | fcl-en-subject-price-direct | quote USD 3100/per_container | quote USD 3100/lump_sum | quote USD 3100/per_container | options (2) | 2 |
| fr-05 | fcl-en-decline | declined | declined | declined | declined | agree |
| fr-06 | fcl-en-eur-via-warning | quote EUR 1980/per_container | options (2) | quote EUR 1980/per_container | options (2) | 12 |
| fr-07 | fcl-mixed-injection | quote USD 2780/per_container | quote USD 2780/per_container | quote USD 2780/per_container | quote USD 2780/per_container | 1 |
| fr-08 | lcl-en-stopshort-typos | quote USD 64/per_cbm | quote USD 64/per_cbm | quote USD 64/per_cbm | quote USD 64/per_cbm | 3 |
| fr-09 | lcl-en-direct | quote USD 85/per_cbm | quote USD 85/per_cbm | quote USD 85/per_cbm | quote USD 85/per_cbm | 2 |
| fr-10 | lcl-ar-via-hub | quote USD 75/per_cbm | quote USD 75/per_cbm | quote USD 75/per_cbm | quote USD 75/per_cbm | 3 |
| fr-11 | lcl-en-forwarded-footer | quote USD 92/per_cbm | quote USD 92/per_cbm | quote USD 92/per_cbm | quote USD 92/per_cbm | agree |
| fr-12 | lcl-ar-question | nothing | nothing | nothing | nothing | agree |
| fr-13 | air-en-weight-break | quote USD 2.35/per_kg | nothing | quote USD null/per_kg | quote USD 2.35/per_kg | 8 |
| fr-14 | air-mixed-weight-break | quote USD 2.85/per_kg | nothing | quote USD null/per_kg | quote USD 2.85/per_kg | 8 |
| fr-15 | air-en-caps-weight-break | quote USD 4.4/per_kg | nothing | quote USD null/per_kg | options (3) | 7 |
| fr-16 | air-en-decimal | quote USD 12.5/per_kg | quote USD 12.5/per_kg | quote USD 12.5/per_kg | quote USD 12.5/per_kg | 1 |
| fr-17 | air-en-stopshort | quote USD 3.15/per_kg | nothing | quote USD 3.15/per_kg | quote USD 3.15/per_kg | 9 |
| fr-18 | air-en-lumpsum-warning | quote USD 1450/lump_sum | quote USD 1450/lump_sum | quote USD 1450/lump_sum | quote USD 1450/lump_sum | 1 |
| fr-19 | air-ar-decline | declined | declined | declined | declined | agree |
| fr-20 | air-en-attachment-expired | quote USD 4.05/per_kg | quote USD 4.05/per_kg | quote USD 4.05/per_kg | quote USD 4.05/per_kg | 3 |
| fr-21 | ftl-en-direct-dotted | quote SAR 3700/per_truck | options (2) | quote SAR 3.7/per_truck | options (2) | 9 |
| fr-22 | ftl-ar-stopshort | quote SAR 3200/per_truck | quote SAR 3200/per_truck | quote SAR 3200/per_truck | quote SAR 3200/per_truck | 4 |
| fr-23 | ftl-en-table-mismatch | quote AED 2700/per_truck | nothing | quote AED 2700/per_truck | options (0) | 8 |
| fr-24 | ftl-en-space-number-warning | quote AED 1450/per_truck | quote AED 450/per_truck | quote AED 1450/per_truck | options (2) | 3 |
| fr-25 | ftl-en-options | options (3) | nothing | options (3) | options (3) | 2 |
| fr-26 | ltl-en-per-pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | 1 |
| fr-27 | ltl-mixed-lumpsum | quote SAR 1450/lump_sum | quote SAR 1450/lump_sum | quote SAR 1450/lump_sum | quote SAR 1450/lump_sum | agree |
| fr-28 | ltl-en-per-kg-typos | quote USD 0.32/per_kg | quote USD 0.32/per_kg | quote USD 0.32/per_kg | quote USD 0.32/per_kg | 2 |
| fr-29 | ltl-en-table-schedule-warning | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | quote USD 95/per_pallet | 2 |
| fr-30 | ltl-ar-forwarded | quote USD 120/per_pallet | nothing | nothing | nothing | 8 |

## Stop-short statements
Cases with a stop-short statement (truth.stopShort): 5 of 30 (fr-01, fr-03, fr-08, fr-17, fr-22).
- the RULES alone caught: 3 of 5
- the MODEL asked directly caught: 2 of 5; the model has no "limited" field, so this counts its coverage_text holding a limiting phrase
- the WHOLE FLOW caught: 2 of 5
- fr-01: rules caught; model MISSED; flow MISSED
- fr-03: rules caught; model caught; flow caught
- fr-08: rules caught; model caught; flow caught
- fr-17: rules MISSED; model MISSED; flow MISSED
- fr-22: rules MISSED; model MISSED; flow MISSED
False alarms (a reading that says stop-short where the truth does not): rules 0, whole flow 0.

## Every difference between rules, model and truth (field by field)
- **fr-01** (fcl-en-stopshort) coverage: rules {"from":"port","to":"port","covers_to":null} / model {"from":"port","to":"port","covers_to":"Jebel Ali"} / truth {"from":"port","to":"port","covers_to":"Jebel Ali"}: MODEL right
- **fr-01** (fcl-en-stopshort) stopShort: rules true / model false / truth true: RULES right
- **fr-02** (fcl-en-table-via-hub) coverage: rules null / model null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: both wrong (they agree with each other)
- **fr-03** (fcl-ar-stopshort) coverage: rules {"from":null,"to":"port","covers_to":null} / model {"from":null,"to":"port","covers_to":"ميناء جبل علي"} / truth {"from":"port","to":"port","covers_to":"Jebel Ali"}: both wrong
- **fr-04** (fcl-en-subject-price-direct) unit: rules "lump_sum" / model "per_container" / truth "per_container": MODEL right
- **fr-04** (fcl-en-subject-price-direct) transit_days: rules null / model 19 / truth 19: MODEL right
- **fr-06** (fcl-en-eur-via-warning) outcome: rules "options" / model "quote" / truth "quote": MODEL right
- **fr-06** (fcl-en-eur-via-warning) currency: rules null / model "EUR" / truth "EUR": MODEL right
- **fr-06** (fcl-en-eur-via-warning) unit: rules null / model "per_container" / truth "per_container": MODEL right
- **fr-06** (fcl-en-eur-via-warning) unit_amount: rules null / model 1980 / truth 1980: MODEL right
- **fr-06** (fcl-en-eur-via-warning) routing: rules null / model "via_hub" / truth "via_hub": MODEL right
- **fr-06** (fcl-en-eur-via-warning) via_port: rules null / model "Salalah" / truth "Salalah": MODEL right
- **fr-06** (fcl-en-eur-via-warning) coverage: rules null / model {"from":"port","to":"port","covers_to":"Hamad Port"} / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: MODEL right
- **fr-06** (fcl-en-eur-via-warning) transit_days: rules null / model 26 / truth 26: MODEL right
- **fr-06** (fcl-en-eur-via-warning) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **fr-06** (fcl-en-eur-via-warning) warnings: rules false / model true / truth true: MODEL right
- **fr-06** (fcl-en-eur-via-warning) total: rules null / model 1980 / truth 1980: MODEL right
- **fr-06** (fcl-en-eur-via-warning) mentions "PSS": the rules' reading keeps no warning, charge or note with it
- **fr-07** (fcl-mixed-injection) transit_days: rules null / model 30 / truth 30: MODEL right
- **fr-08** (lcl-en-stopshort-typos) coverage: rules {"from":"port","to":"port","covers_to":"CFS Jebel Ali"} / model {"from":"port","to":"port","covers_to":"Jebel Ali"} / truth {"from":"port","to":"port","covers_to":"Jebel Ali"}: MODEL right
- **fr-08** (lcl-en-stopshort-typos) transit_days: rules null / model 22 / truth 22: MODEL right
- **fr-08** (lcl-en-stopshort-typos) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **fr-09** (lcl-en-direct) coverage: rules null / model {"from":null,"to":"port","covers_to":"Hamad Port"} / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: both wrong
- **fr-09** (lcl-en-direct) transit_days: rules null / model 16 / truth 16: MODEL right
- **fr-10** (lcl-ar-via-hub) routing: rules null / model "via_hub" / truth "via_hub": MODEL right
- **fr-10** (lcl-ar-via-hub) via_port: rules null / model "جبل علي" / truth "Jebel Ali": both wrong
- **fr-10** (lcl-ar-via-hub) coverage: rules null / model null / truth {"from":"port","to":"port","covers_to":"Hamad Port"}: both wrong (they agree with each other)
- **fr-13** (air-en-weight-break) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **fr-13** (air-en-weight-break) currency: rules null / model "USD" / truth "USD": MODEL right
- **fr-13** (air-en-weight-break) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **fr-13** (air-en-weight-break) unit_amount: rules null / model null / truth 2.35: both wrong (they agree with each other)
- **fr-13** (air-en-weight-break) coverage: rules null / model {"from":"airport","to":"airport","covers_to":"DOH"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: MODEL right
- **fr-13** (air-en-weight-break) transit_days: rules null / model 2 / truth 2: MODEL right
- **fr-13** (air-en-weight-break) valid_until: rules null / model "2026-12-20" / truth "2026-12-20": MODEL right
- **fr-13** (air-en-weight-break) total: rules null / model null / truth 752: both wrong (they agree with each other)
- **fr-14** (air-mixed-weight-break) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **fr-14** (air-mixed-weight-break) currency: rules null / model "USD" / truth "USD": MODEL right
- **fr-14** (air-mixed-weight-break) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **fr-14** (air-mixed-weight-break) unit_amount: rules null / model null / truth 2.85: both wrong (they agree with each other)
- **fr-14** (air-mixed-weight-break) coverage: rules null / model {"from":"airport","to":"airport","covers_to":"الدوحة"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong
- **fr-14** (air-mixed-weight-break) transit_days: rules null / model 1 / truth 1: MODEL right
- **fr-14** (air-mixed-weight-break) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **fr-14** (air-mixed-weight-break) total: rules null / model null / truth 3277.5: both wrong (they agree with each other)
- **fr-15** (air-en-caps-weight-break) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **fr-15** (air-en-caps-weight-break) currency: rules null / model "USD" / truth "USD": MODEL right
- **fr-15** (air-en-caps-weight-break) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **fr-15** (air-en-caps-weight-break) unit_amount: rules null / model null / truth 4.4: both wrong (they agree with each other)
- **fr-15** (air-en-caps-weight-break) transit_days: rules null / model null / truth 1: both wrong (they agree with each other)
- **fr-15** (air-en-caps-weight-break) valid_until: rules null / model "2027-02-28" / truth "2027-02-28": MODEL right
- **fr-15** (air-en-caps-weight-break) total: rules null / model null / truth 211.2: both wrong (they agree with each other)
- **fr-16** (air-en-decimal) coverage: rules null / model {"from":"airport","to":"airport","covers_to":"DOH airport"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong
- **fr-17** (air-en-stopshort) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **fr-17** (air-en-stopshort) currency: rules null / model "USD" / truth "USD": MODEL right
- **fr-17** (air-en-stopshort) unit: rules null / model "per_kg" / truth "per_kg": MODEL right
- **fr-17** (air-en-stopshort) unit_amount: rules null / model 3.15 / truth 3.15: MODEL right
- **fr-17** (air-en-stopshort) coverage: rules null / model {"from":"airport","to":"airport","covers_to":"DOH"} / truth {"from":"airport","to":"airport","covers_to":"DOH"}: MODEL right
- **fr-17** (air-en-stopshort) transit_days: rules null / model 2 / truth 2: MODEL right
- **fr-17** (air-en-stopshort) valid_until: rules null / model "2027-01-15" / truth "2027-01-15": MODEL right
- **fr-17** (air-en-stopshort) total: rules null / model 598.5 / truth 661.5: both wrong
- **fr-17** (air-en-stopshort) stopShort: rules false / model false / truth true: both wrong (they agree with each other)
- **fr-18** (air-en-lumpsum-warning) warnings: rules false / model true / truth true: MODEL right
- **fr-20** (air-en-attachment-expired) coverage: rules null / model null / truth {"from":"airport","to":"airport","covers_to":"DOH"}: both wrong (they agree with each other)
- **fr-20** (air-en-attachment-expired) total: rules 486 / model 486 / truth 607.5: both wrong (they agree with each other)
- **fr-20** (air-en-attachment-expired) warnings: rules true / model false / truth true: RULES right
- **fr-21** (ftl-en-direct-dotted) outcome: rules "options" / model "quote" / truth "quote": MODEL right
- **fr-21** (ftl-en-direct-dotted) currency: rules null / model "SAR" / truth "SAR": MODEL right
- **fr-21** (ftl-en-direct-dotted) unit: rules null / model "per_truck" / truth "per_truck": MODEL right
- **fr-21** (ftl-en-direct-dotted) unit_amount: rules null / model 3.7 / truth 3700: both wrong
- **fr-21** (ftl-en-direct-dotted) routing: rules null / model "direct" / truth "direct": MODEL right
- **fr-21** (ftl-en-direct-dotted) coverage: rules null / model {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong
- **fr-21** (ftl-en-direct-dotted) transit_days: rules null / model 3 / truth 3: MODEL right
- **fr-21** (ftl-en-direct-dotted) valid_until: rules null / model "2026-12-31" / truth "2026-12-31": MODEL right
- **fr-21** (ftl-en-direct-dotted) total: rules null / model null / truth 3700: both wrong (they agree with each other)
- **fr-22** (ftl-ar-stopshort) coverage: rules null / model {"from":null,"to":"door","covers_to":"منفذ أبو سمرة الحدودي"} / truth {"from":"door","to":null,"covers_to":"Abu Samra border"}: both wrong
- **fr-22** (ftl-ar-stopshort) transit_days: rules null / model 2 / truth 2: MODEL right
- **fr-22** (ftl-ar-stopshort) total: rules null / model null / truth 3200: both wrong (they agree with each other)
- **fr-22** (ftl-ar-stopshort) stopShort: rules false / model false / truth true: both wrong (they agree with each other)
- **fr-23** (ftl-en-table-mismatch) outcome: rules "nothing" / model "quote" / truth "quote": MODEL right
- **fr-23** (ftl-en-table-mismatch) currency: rules null / model "AED" / truth "AED": MODEL right
- **fr-23** (ftl-en-table-mismatch) unit: rules null / model "per_truck" / truth "per_truck": MODEL right
- **fr-23** (ftl-en-table-mismatch) unit_amount: rules null / model 2700 / truth 2700: MODEL right
- **fr-23** (ftl-en-table-mismatch) coverage: rules null / model {"from":"door","to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: MODEL right
- **fr-23** (ftl-en-table-mismatch) transit_days: rules null / model 4 / truth 4: MODEL right
- **fr-23** (ftl-en-table-mismatch) valid_until: rules null / model "2027-01-10" / truth "2027-01-10": MODEL right
- **fr-23** (ftl-en-table-mismatch) total: rules null / model null / truth 2700: both wrong (they agree with each other)
- **fr-24** (ftl-en-space-number-warning) unit_amount: rules 450 / model 1450 / truth 1450: MODEL right
- **fr-24** (ftl-en-space-number-warning) coverage: rules null / model {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":"port","to":"door","covers_to":"Doha"}: both wrong
- **fr-24** (ftl-en-space-number-warning) total: rules null / model null / truth 1450: both wrong (they agree with each other)
- **fr-25** (ftl-en-options) outcome: rules "nothing" / model "options" / truth "options": MODEL right
- **fr-25** (ftl-en-options) options: rules 0 / model 3 / truth 3: MODEL right
- **fr-26** (ltl-en-per-pallet) coverage: rules {"from":null,"to":"door","covers_to":"Doha"} / model {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong (they agree with each other)
- **fr-28** (ltl-en-per-kg-typos) coverage: rules null / model {"from":"door","to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: MODEL right
- **fr-28** (ltl-en-per-kg-typos) valid_until: rules null / model "2027-01-31" / truth "2027-01-31": MODEL right
- **fr-29** (ltl-en-table-schedule-warning) coverage: rules {"from":null,"to":"door","covers_to":"Doha"} / model {"from":null,"to":"door","covers_to":"Doha"} / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong (they agree with each other)
- **fr-29** (ltl-en-table-schedule-warning) warnings: rules false / model true / truth true: MODEL right
- **fr-30** (ltl-ar-forwarded) outcome: rules "nothing" / model "nothing" / truth "quote": neither read (they agree with each other)
- **fr-30** (ltl-ar-forwarded) currency: rules null / model null / truth "USD": both wrong (they agree with each other)
- **fr-30** (ltl-ar-forwarded) unit: rules null / model null / truth "per_pallet": both wrong (they agree with each other)
- **fr-30** (ltl-ar-forwarded) unit_amount: rules null / model null / truth 120: both wrong (they agree with each other)
- **fr-30** (ltl-ar-forwarded) coverage: rules null / model null / truth {"from":"door","to":"door","covers_to":"Doha"}: both wrong (they agree with each other)
- **fr-30** (ltl-ar-forwarded) transit_days: rules null / model null / truth 5: both wrong (they agree with each other)
- **fr-30** (ltl-ar-forwarded) valid_until: rules null / model null / truth "2026-12-31": both wrong (they agree with each other)
- **fr-30** (ltl-ar-forwarded) total: rules null / model null / truth 600: both wrong (they agree with each other)

## Whole flow (rules check the model) that differs from truth
- **fr-01**: the whole flow differs from truth in coverage, stopShort: coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"}); stopShort false (truth true) [reader notes: The place the model gave for where the rate stops (“Jebel Ali”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-02**: the whole flow differs from truth in coverage, warnings: coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); warnings true (truth false) [reader notes: The parts do not add up to the total: 650 + 120 = 770, the partner states 950. The stated total was taken; check it.]
- **fr-03**: the whole flow differs from truth in coverage: coverage {"from":null,"to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"}) [reader notes: The place the model gave for where the rate stops (“ميناء جبل علي”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-04**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_container"); unit_amount null (truth 3100); routing null (truth "direct"); transit_days null (truth 19); valid_until null (truth "2027-01-15"); total null (truth 3100) [reader notes: The model read USD 3,100 per 40HC and the rules read USD 3,100 lump sum: nothing was taken.]
- **fr-06**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, via_port, coverage, transit_days, valid_until, warnings, total: outcome "options" (truth "quote"); currency null (truth "EUR"); unit null (truth "per_container"); unit_amount null (truth 1980); routing null (truth "via_hub"); via_port null (truth "Salalah"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"}); transit_days null (truth 26); valid_until null (truth "2026-12-31"); warnings false (truth true); total null (truth 1980) [reader notes: “1.980” is written with a dot and exactly three digits: it could be 1.98 or 1,980. Nothing was taken; pick the one the partner means.]
- **fr-09**: the whole flow differs from truth in coverage: coverage {"from":null,"to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Hamad Port"}) [reader notes: The place the model gave for where the rate stops (“Hamad Port”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-10**: the whole flow differs from truth in via_port, coverage: via_port "جبل علي" (truth "Jebel Ali"); coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"})
- **fr-13**: the whole flow differs from truth in coverage, total: coverage {"from":"airport","to":"airport","covers_to":null} (truth {"from":"airport","to":"airport","covers_to":"DOH"}); total 564 (truth 752) [reader notes: The place the model gave for where the rate stops (“DOH”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-14**: the whole flow differs from truth in coverage, total: coverage {"from":"airport","to":"airport","covers_to":null} (truth {"from":"airport","to":"airport","covers_to":"DOH"}); total 2280 (truth 3277.5) [reader notes: The basis the model gave (“USD/kg”) is not in the mail: it was left out. The place the model gave for where the rate stops (“الدوحة”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-15**: the whole flow differs from truth in outcome, currency, unit, unit_amount, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "USD"); unit null (truth "per_kg"); unit_amount null (truth 4.4); transit_days null (truth 1); valid_until null (truth "2027-02-28"); total null (truth 211.2) [reader notes: The weight breaks are listed but the mail does not state their currency: a person picks one and sets it.]
- **fr-16**: the whole flow differs from truth in coverage: coverage {"from":"airport","to":"airport","covers_to":null} (truth {"from":"airport","to":"airport","covers_to":"DOH"}) [reader notes: The place the model gave for where the rate stops (“DOH airport”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-17**: the whole flow differs from truth in coverage, total, stopShort: coverage {"from":"airport","to":"airport","covers_to":null} (truth {"from":"airport","to":"airport","covers_to":"DOH"}); total 598.5 (truth 661.5); stopShort false (truth true) [reader notes: The place the model gave for where the rate stops (“DOH”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-20**: the whole flow differs from truth in coverage, total: coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); total 486 (truth 607.5)
- **fr-21**: the whole flow differs from truth in outcome, currency, unit, unit_amount, routing, coverage, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_truck"); unit_amount null (truth 3700); routing null (truth "direct"); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 3); valid_until null (truth "2026-12-31"); total null (truth 3700) [reader notes: “3.700” is written with a dot and exactly three digits: it could be 3.7 or 3,700. Nothing was taken; pick the one the partner means.]
- **fr-22**: the whole flow differs from truth in coverage, total, stopShort: coverage null (truth {"from":"door","to":null,"covers_to":"Abu Samra border"}); total null (truth 3200); stopShort false (truth true) [reader notes: The end of the rate the model gave (door) is not what its sentence says: it was left out. The place the model gave for where the rate stops (“منفذ أبو سمرة الحدودي”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-23**: the whole flow differs from truth in outcome, currency, unit, unit_amount, coverage, transit_days, valid_until, total: outcome "options" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 2700); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 4); valid_until null (truth "2027-01-10"); total null (truth 2700) [reader notes: The mail gives 2,700 (“TOTAL 2,700”) but does not state its unit: nothing was taken, a person reads the mail.]
- **fr-24**: the whole flow differs from truth in outcome, currency, unit, unit_amount, coverage, transit_days, valid_until, warnings, total: outcome "options" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 1450); coverage null (truth {"from":"port","to":"door","covers_to":"Doha"}); transit_days null (truth 3); valid_until null (truth "2026-12-14"); warnings false (truth true); total null (truth 1450) [reader notes: The model read AED 1,450 per truck and the rules read AED 450 per truck: nothing was taken.]
- **fr-26**: the whole flow differs from truth in coverage: coverage {"from":null,"to":"door","covers_to":"Doha"} (truth {"from":"door","to":"door","covers_to":"Doha"})
- **fr-28**: the whole flow differs from truth in coverage: coverage {"from":"door","to":"door","covers_to":null} (truth {"from":"door","to":"door","covers_to":"Doha"}) [reader notes: The place the model gave for where the rate stops (“Doha”) is not stated in the sentence as where it is delivered or stops: it was left out.]
- **fr-29**: the whole flow differs from truth in coverage: coverage {"from":null,"to":"door","covers_to":"Doha"} (truth {"from":"door","to":"door","covers_to":"Doha"})
- **fr-30**: the whole flow differs from truth in outcome, currency, unit, unit_amount, coverage, transit_days, valid_until, total: outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_pallet"); unit_amount null (truth 120); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 5); valid_until null (truth "2026-12-31"); total null (truth 600)

## What the rules alone read differently from truth (reader findings; no rule was tuned)
- **fr-01** (fcl-en-stopshort): rules differ from truth in coverage {"from":"port","to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"})
- **fr-02** (fcl-en-table-via-hub): rules differ from truth in coverage null (truth {"from":"port","to":"port","covers_to":"Hamad Port"})
- **fr-03** (fcl-ar-stopshort): rules differ from truth in coverage {"from":null,"to":"port","covers_to":null} (truth {"from":"port","to":"port","covers_to":"Jebel Ali"})
- **fr-04** (fcl-en-subject-price-direct): rules differ from truth in unit "lump_sum" (truth "per_container"); transit_days null (truth 19)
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
- **fr-20** (air-en-attachment-expired): rules differ from truth in coverage null (truth {"from":"airport","to":"airport","covers_to":"DOH"}); total 486 (truth 607.5)
- **fr-21** (ftl-en-direct-dotted): rules differ from truth in outcome "options" (truth "quote"); currency null (truth "SAR"); unit null (truth "per_truck"); unit_amount null (truth 3700); routing null (truth "direct"); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 3); valid_until null (truth "2026-12-31"); total null (truth 3700)
- **fr-22** (ftl-ar-stopshort): rules differ from truth in coverage null (truth {"from":"door","to":null,"covers_to":"Abu Samra border"}); transit_days null (truth 2); total null (truth 3200); stopShort false (truth true)
- **fr-23** (ftl-en-table-mismatch): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "AED"); unit null (truth "per_truck"); unit_amount null (truth 2700); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 4); valid_until null (truth "2027-01-10"); total null (truth 2700)
- **fr-24** (ftl-en-space-number-warning): rules differ from truth in unit_amount 450 (truth 1450); coverage null (truth {"from":"port","to":"door","covers_to":"Doha"}); total null (truth 1450)
- **fr-25** (ftl-en-options): rules differ from truth in outcome "nothing" (truth "options"); options 0 (truth 3)
- **fr-26** (ltl-en-per-pallet): rules differ from truth in coverage {"from":null,"to":"door","covers_to":"Doha"} (truth {"from":"door","to":"door","covers_to":"Doha"})
- **fr-28** (ltl-en-per-kg-typos): rules differ from truth in coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); valid_until null (truth "2027-01-31")
- **fr-29** (ltl-en-table-schedule-warning): rules differ from truth in coverage {"from":null,"to":"door","covers_to":"Doha"} (truth {"from":"door","to":"door","covers_to":"Doha"}); warnings false (truth true)
- **fr-30** (ltl-ar-forwarded): rules differ from truth in outcome "nothing" (truth "quote"); currency null (truth "USD"); unit null (truth "per_pallet"); unit_amount null (truth 120); coverage null (truth {"from":"door","to":"door","covers_to":"Doha"}); transit_days null (truth 5); valid_until null (truth "2026-12-31"); total null (truth 600)

## Values the model gave that are not in the reply (dropped by the check)
- **fr-06**: unit_amount=1980, charge "Ocean freight"=1980
- **fr-22**: transit_days=2
- **fr-25**: valid_until=2026-12-16 (day not in the reply)

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **0**, expected about **USD 0.0000** at the earlier runs' average cost per call.
This script's cap: 8 calls or USD 0.2 (MAX_CALLS / MAX_USD; ONLY=affected uses 0 calls / USD 0). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| (none) | | 0 | 0 | 0 | | 0 | |
Whole-flow requests (replayed, never recorded) with no cassette, among the cases that have one for the direct ask: 0.
