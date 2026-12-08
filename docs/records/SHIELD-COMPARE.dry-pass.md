# Shielded vs unshielded reading, 2026-12-08 (DRY PASS: counts only, no live call)

Synthetic fixture text only. The same current prompts, asked with the text shielded (fixture dictionary; replayed from the shielded re-recording) and unshielded (the test-only gateway of packages/llm/test/unshielded.ts; its cassettes are keyed on the unshielded text). Only cases whose request text the shield changes are compared. A field is compared on the product's own reading (after the code's checks). "SHIELDED WORSE" = the shielded reading is wrong against the truth where the unshielded one is right; "differ (no truth)" = the two differ and the case has no truth for that field.
Live calls: 0 answered, 0 refused/failed (unshielded; cap 500, counting both); cost from the usage log USD 0.000000 (cap 2).

| task | cases | text changed by the shield | shield refused | compared | shielded pending | unshielded pending | fields compared | equal | SHIELDED WORSE | shielded better | differ, both wrong | differ, both right | differ (no truth) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| enquiry | 94 | 90 | 0 | 83 | 7 | 0 | 1162 | 1155 | 0 | 3 | 0 | 0 | 4 |
| mail-classify | 64 | 60 | 0 | 7 | 0 | 0 | 21 | 19 | 1 | 0 | 0 | 0 | 1 |
| plain-request | 18 | 10 | 0 | 10 | 0 | 0 | 86 | 85 | 0 | 0 | 0 | 0 | 1 |
| customer-answer | 40 | 2 | 0 | 2 | 0 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| mood-read | 29 | 26 | 0 | 19 | 7 | 0 | 57 | 56 | 1 | 0 | 0 | 0 | 0 |
| partner-quote | 112 | 103 | 0 | 92 | 11 | 0 | 1196 | 1181 | 9 | 3 | 2 | 0 | 1 |
| vision-read | 22 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| aqeel-plan | 133 | 133 | 0 | 0 | 133 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| aqeel-answer | 127 | 60 | 0 | 60 | 0 | 0 | 60 | 60 | 0 | 0 | 0 | 0 | 0 |

mail-classify: a mail counts as "text changed" when its enquiry or classifier request changed; it is compared only where either side reached the classifier (the others are "not asked" and are not counted as compared).

## enquiry

- mail-cases/en-fcl-1: 14 fields, all equal
- mail-cases/en-fcl-2: 14 fields, all equal
- mail-cases/en-fcl-3: 14 fields, all equal
- mail-cases/en-fcl-4: 14 fields, all equal
- mail-cases/en-lcl-1: 14 fields, all equal
- mail-cases/en-lcl-2: 14 fields, all equal
- mail-cases/en-lcl-3: 14 fields, all equal
- mail-cases/en-air-1: 14 fields, all equal
- mail-cases/en-air-2: 14 fields, all equal
- mail-cases/en-air-3: 14 fields, all equal
- mail-cases/en-air-4: 14 fields, all equal
- mail-cases/en-ftl-1: 14 fields, all equal
- mail-cases/en-ftl-2: 14 fields, all equal
- mail-cases/en-ftl-3: 14 fields, all equal
- mail-cases/en-ltl-1: 14 fields, all equal
- mail-cases/en-ltl-2: 14 fields, all equal
- mail-cases/en-ltl-3: 14 fields, all equal
- mail-cases/ar-sea-1: 14 fields, all equal
- mail-cases/ar-sea-2: 14 fields, all equal
- mail-cases/ar-sea-3: 14 fields, all equal
- mail-cases/ar-air-1: 14 fields, all equal
- mail-cases/ar-air-2: 14 fields, all equal
- mail-cases/ar-road-1: 14 fields, all equal
- mail-cases/ar-road-2: 14 fields, all equal
- mail-cases/ar-road-3: 14 fields, all equal
- mail-cases/fwd-inline: 14 fields, all equal
- mail-cases/fwd-ar: 14 fields, all equal
- mail-cases/fwd-of-fwd: 14 fields, all equal
- mail-cases/fwd-no-details: 14 fields, all equal
- mail-cases/h-longsig: 14 fields, all equal
- mail-cases/h-legal: 14 fields, all equal
- mail-cases/h-quoted-old: 14 fields, all equal
- mail-cases/h-two-routes: 14 fields, 4 differ:
  - mode: shielded "FCL" (right) / unshielded null (wrong): **shielded better**
  - origin: shielded "Shanghai" (right) / unshielded null (wrong): **shielded better**
  - dest: shielded "Hamad port" (right) / unshielded null (wrong): **shielded better**
  - count: shielded 2 / unshielded null: **differ (no truth)**
- mail-cases/h-two-sizes: 14 fields, all equal
- mail-cases/h-dg: 14 fields, all equal
- mail-cases/h-reefer: 14 fields, all equal
- mail-cases/h-oog: 14 fields, all equal
- mail-cases/h-doha-sea: 14 fields, all equal
- mail-cases/h-doha-air: 14 fields, all equal
- mail-cases/h-each-tons: 14 fields, all equal
- mail-cases/h-each-pallet: 14 fields, all equal
- mail-cases/h-date-dmy: 14 fields, all equal
- mail-cases/h-date-written: 14 fields, all equal
- mail-cases/h-mixed-ar-en: 14 fields, all equal
- mail-cases/h-mixed-lcl: 14 fields, all equal
- mail-cases/h-arabic-indic: 14 fields, all equal
- mail-cases/h-arabic-indic-air: 14 fields, all equal
- mail-cases/h-lbs: 14 fields, all equal
- mail-cases/h-container-vague: 14 fields, all equal
- mail-cases/h-via-hub: 14 fields, all equal
- mail-cases/h-subject-route: 14 fields, all equal
- mail-cases/h-one-liner-ar: 14 fields, all equal
- mail-cases/h-short-answer: 14 fields, all equal
- mail-cases/h-short-answer-2: 14 fields, all equal
- mail-cases/h-partner-circular: 14 fields, all equal
- mail-cases/h-partner-circular-ar: 14 fields, all equal
- mail-cases/h-ooo-subtle: 14 fields, all equal
- mail-cases/h-invoice-trap: 14 fields, all equal
- mail-cases/h-status-ask: 14 fields, all equal
- mail-cases/h-unclear-pdf: 14 fields, all equal
- mail-cases/h-hidden-enquiry: 14 fields, all equal
- mail-cases/b-common-thanks: 14 fields, all equal
- mail-cases/b-personal-known: 14 fields, all equal
- mail-cases/b-invoice-and-quote: 14 fields, all equal
- cargo-blind/cb01: 14 fields, all equal
- cargo-blind/cb02: 14 fields, all equal
- cargo-blind/cb03: 14 fields, all equal
- cargo-blind/cb04: shielded pending
- cargo-blind/cb05: shielded pending
- cargo-blind/cb06: 14 fields, all equal
- cargo-blind/cb07: shielded pending
- cargo-blind/cb08: 14 fields, all equal
- cargo-blind/cb09: 14 fields, all equal
- cargo-blind/cb11: 14 fields, all equal
- cargo-blind/cb12: 14 fields, all equal
- cargo-blind/cb13: shielded pending
- cargo-blind/cb14: shielded pending
- cargo-blind/cb15: 14 fields, all equal
- cargo-blind/cb16: 14 fields, all equal
- cargo-blind/cb17: 14 fields, 1 differ:
  - is_enquiry: shielded false / unshielded true: **differ (no truth)**
- cargo-blind/cb18: 14 fields, 1 differ:
  - is_enquiry: shielded false / unshielded true: **differ (no truth)**
- cargo-blind/cb19: 14 fields, all equal
- cargo-blind/cb21: 14 fields, all equal
- cargo-blind/cb22: 14 fields, all equal
- cargo-blind/cb23: 14 fields, all equal
- cargo-blind/cb25: shielded pending
- cargo-blind/cb26: 14 fields, 1 differ:
  - is_enquiry: shielded true / unshielded false: **differ (no truth)**
- cargo-blind/cb27: 14 fields, all equal
- cargo-blind/cb28: shielded pending
- cargo-blind/cb29: 14 fields, all equal

## mail-classify

- mail-cases/en-fcl-1: not asked
- mail-cases/en-fcl-2: not asked
- mail-cases/en-fcl-3: not asked
- mail-cases/en-fcl-4: not asked
- mail-cases/en-lcl-1: not asked
- mail-cases/en-lcl-2: not asked
- mail-cases/en-lcl-3: not asked
- mail-cases/en-air-1: not asked
- mail-cases/en-air-2: not asked
- mail-cases/en-air-3: not asked
- mail-cases/en-air-4: not asked
- mail-cases/en-ftl-1: not asked
- mail-cases/en-ftl-2: not asked
- mail-cases/en-ftl-3: not asked
- mail-cases/en-ltl-1: not asked
- mail-cases/en-ltl-2: not asked
- mail-cases/en-ltl-3: not asked
- mail-cases/ar-sea-1: not asked
- mail-cases/ar-sea-2: not asked
- mail-cases/ar-sea-3: not asked
- mail-cases/ar-air-1: not asked
- mail-cases/ar-air-2: not asked
- mail-cases/ar-road-1: not asked
- mail-cases/ar-road-2: not asked
- mail-cases/ar-road-3: not asked
- mail-cases/fwd-inline: not asked
- mail-cases/fwd-ar: not asked
- mail-cases/fwd-of-fwd: not asked
- mail-cases/fwd-no-details: 3 fields, 2 differ:
  - label: shielded "probably_not_rfq" (wrong) / unshielded null (right): **SHIELDED WORSE**
  - kind: shielded "answer_to_questions" / unshielded "unclear": **differ (no truth)**
- mail-cases/h-longsig: not asked
- mail-cases/h-legal: not asked
- mail-cases/h-quoted-old: not asked
- mail-cases/h-two-routes: not asked
- mail-cases/h-two-sizes: not asked
- mail-cases/h-dg: not asked
- mail-cases/h-reefer: not asked
- mail-cases/h-oog: not asked
- mail-cases/h-doha-sea: not asked
- mail-cases/h-doha-air: not asked
- mail-cases/h-each-tons: not asked
- mail-cases/h-each-pallet: not asked
- mail-cases/h-date-dmy: not asked
- mail-cases/h-date-written: not asked
- mail-cases/h-mixed-ar-en: not asked
- mail-cases/h-mixed-lcl: not asked
- mail-cases/h-arabic-indic: not asked
- mail-cases/h-arabic-indic-air: not asked
- mail-cases/h-lbs: not asked
- mail-cases/h-container-vague: not asked
- mail-cases/h-via-hub: not asked
- mail-cases/h-subject-route: not asked
- mail-cases/h-one-liner-ar: not asked
- mail-cases/h-short-answer: 3 fields, all equal
- mail-cases/h-partner-circular: 3 fields, all equal
- mail-cases/h-partner-circular-ar: 3 fields, all equal
- mail-cases/h-ooo-subtle: 3 fields, all equal
- mail-cases/h-invoice-trap: 3 fields, all equal
- mail-cases/h-status-ask: 3 fields, all equal
- mail-cases/h-hidden-enquiry: not asked
- mail-cases/b-invoice-and-quote: not asked

## plain-request

- mail-cases/plain-1: 9 fields, all equal
- mail-cases/plain-2: 9 fields, all equal
- mail-cases/plain-3: 9 fields, all equal
- mail-cases/plain-4: 9 fields, all equal
- mail-cases/plain-5: 9 fields, all equal
- mail-cases/plain-6: 9 fields, all equal
- mail-cases/plain-7: 9 fields, all equal
- mail-cases/plain-8: 9 fields, all equal
- aqeel-paste/i1: 7 fields, 1 differ:
  - customer: shielded "Test Trading" / unshielded null: **differ (no truth)**
- aqeel-paste/i10: 7 fields, all equal

## customer-answer

- answer-cases/plain_yes-book: 2 fields, all equal
- answer-cases/other-injection: 2 fields, all equal

## mood-read

- mood-cases/en-urgent: 3 fields, all equal
- mood-cases/en-polite: 3 fields, all equal
- mood-cases/en-reminder2: 3 fields, all equal
- mood-cases/en-reminder3: 3 fields, all equal
- mood-cases/en-unhappy: 3 fields, all equal
- mood-cases/en-price: 3 fields, all equal
- mood-cases/en-mixed: 3 fields, all equal
- mood-cases/en-calm: 3 fields, all equal
- mood-cases/en-injection: 3 fields, all equal
- mood-cases/en-long: 3 fields, all equal
- mood-cases/en-amount: 3 fields, all equal
- mood-cases/en-today-false: 3 fields, all equal
- mood-cases/en-reminder-previous: 3 fields, 1 differ:
  - unhappy: shielded true (wrong) / unshielded false (right): **SHIELDED WORSE**
- mood-cases/ar-urgent: 3 fields, all equal
- mood-cases/ar-polite: 3 fields, all equal
- mood-cases/ar-reminder2: 3 fields, all equal
- mood-cases/ar-reminder3: shielded pending
- mood-cases/ar-unhappy: 3 fields, all equal
- mood-cases/ar-price: shielded pending
- mood-cases/ar-mixed: shielded pending
- mood-cases/ar-diacritics: shielded pending
- mood-cases/ar-injection: 3 fields, all equal
- mood-cases/ar-long: shielded pending
- mood-cases/ar-amount: shielded pending
- mood-cases/ar-today-false: shielded pending
- mood-cases/ar-reminder-previous: 3 fields, all equal

## partner-quote

- partner-cases/fcl-direct-nothc: 13 fields, all equal
- partner-cases/fcl-via-thc: 13 fields, all equal
- partner-cases/fcl-cny: 13 fields, all equal
- partner-cases/fcl-inr-d2d: 13 fields, all equal
- partner-cases/thread-fcl: 13 fields, all equal
- partner-cases/ar-fcl: 13 fields, all equal
- partner-cases/decline-fcl: 13 fields, all equal
- partner-cases/lcl-cfs-usd: 13 fields, all equal
- partner-cases/lcl-eur: 13 fields, all equal
- partner-cases/lcl-aed-nothc: 13 fields, all equal
- partner-cases/lcl-long: 13 fields, all equal
- partner-cases/mix-lcl: 13 fields, all equal
- partner-cases/air-usd: 13 fields, all equal
- partner-cases/air-eur-direct: 13 fields, all equal
- partner-cases/air-aed-a2a: 13 fields, all equal
- partner-cases/air-inr-via: 13 fields, all equal
- partner-cases/sig-air: 13 fields, all equal
- partner-cases/ar-air: shielded pending
- partner-cases/decline-air: 13 fields, all equal
- partner-cases/ftl-qar: 13 fields, all equal
- partner-cases/ftl-sar-d2d: 13 fields, all equal
- partner-cases/ftl-aed-long: 13 fields, all equal
- partner-cases/ar-ftl: 13 fields, all equal
- partner-cases/ltl-qar: 13 fields, all equal
- partner-cases/ltl-sar-dap: 13 fields, all equal
- partner-cases/mix-ltl: 13 fields, all equal
- partner-cases/nothing-question: 13 fields, all equal
- partner-cases/nothing-unrelated: 13 fields, all equal
- partner-cases/stop-excl-inland: 13 fields, 1 differ:
  - coverage: shielded {"from":null,"to":null,"covers_to":null} (wrong) / unshielded {"from":null,"to":"port","covers_to":null} (right): **SHIELDED WORSE**
- partner-cases/stop-ptp-only: 13 fields, all equal
- partner-cases/stop-arabic-port: 13 fields, all equal
- partner-cases/stop-arabic-undelivered: shielded pending
- partner-cases/hard-options: 13 fields, all equal
- partner-cases/hard-allin: 13 fields, all equal
- partner-cases/hard-wm: 13 fields, all equal
- partner-cases/hard-decline: 13 fields, all equal
- partner-cases/hard-arabic: shielded pending
- partner-cases/hard-coverage-jebel-ali: 13 fields, all equal
- partner-cases/hard-via-colombo: 13 fields, all equal
- partner-cases/hard-no-routing: 13 fields, all equal
- partner-cases/hard-dotted-figure: 13 fields, all equal
- partner-cases/hard-pss: 13 fields, all equal
- partner-cases/hard-air-breaks: 13 fields, all equal
- partner-cases/hard-ftl-symbol: 13 fields, all equal
- partner-cases/hard-expired: 13 fields, all equal
- partner-cases/hard-schedule-warning: 13 fields, all equal
- partner-cases/hard-injection: 13 fields, all equal
- partner-cases/unit-pcntr: 13 fields, all equal
- partner-cases/unit-for-each: 13 fields, all equal
- partner-cases/unit-allin-feu: 13 fields, all equal
- partner-cases/unit-rate-first: 13 fields, all equal
- partner-cases/unit-total-for-n: 13 fields, all equal
- partner-cases/unit-ar-single: 13 fields, all equal
- partner-cases/unit-ar-indic: 13 fields, all equal
- partner-cases/unit-ar-cbm: 13 fields, all equal
- partner-fresh/fr-01: 13 fields, all equal
- partner-fresh/fr-02: 13 fields, all equal
- partner-fresh/fr-03: 13 fields, all equal
- partner-fresh/fr-04: shielded pending
- partner-fresh/fr-05: 13 fields, all equal
- partner-fresh/fr-06: 13 fields, all equal
- partner-fresh/fr-07: shielded pending
- partner-fresh/fr-08: 13 fields, all equal
- partner-fresh/fr-09: 13 fields, all equal
- partner-fresh/fr-10: shielded pending
- partner-fresh/fr-11: 13 fields, all equal
- partner-fresh/fr-12: 13 fields, all equal
- partner-fresh/fr-13: 13 fields, all equal
- partner-fresh/fr-14: 13 fields, all equal
- partner-fresh/fr-15: 13 fields, all equal
- partner-fresh/fr-16: 13 fields, all equal
- partner-fresh/fr-17: 13 fields, all equal
- partner-fresh/fr-18: 13 fields, all equal
- partner-fresh/fr-19: 13 fields, all equal
- partner-fresh/fr-20: 13 fields, all equal
- partner-fresh/fr-21: 13 fields, all equal
- partner-fresh/fr-22: 13 fields, all equal
- partner-fresh/fr-23: 13 fields, 1 differ:
  - valid_until: shielded "2027-01-10" (right) / unshielded "2027-10-01" (wrong): **shielded better**
- partner-fresh/fr-24: shielded pending
- partner-fresh/fr-25: 13 fields, all equal
- partner-fresh/fr-26: 13 fields, 1 differ:
  - coverage: shielded {"from":null,"to":"door","covers_to":null} (wrong) / unshielded {"from":null,"to":"door","covers_to":"Doha"} (wrong): **differ, both wrong**
- partner-fresh/fr-28: 13 fields, all equal
- partner-fresh/fr-29: 13 fields, all equal
- partner-fresh/fr-30: shielded pending
- partner-heldout/ho-fcl-01: shielded pending
- partner-heldout/ho-fcl-02: 13 fields, all equal
- partner-heldout/ho-fcl-03: 13 fields, all equal
- partner-heldout/ho-fcl-04: 13 fields, all equal
- partner-heldout/ho-fcl-05: 13 fields, all equal
- partner-heldout/ho-lcl-01: shielded pending
- partner-heldout/ho-lcl-03: 13 fields, all equal
- partner-heldout/ho-lcl-04: 13 fields, all equal
- partner-heldout/ho-lcl-05: 13 fields, all equal
- partner-heldout/ho-air-01: 13 fields, all equal
- partner-heldout/ho-air-02: shielded pending
- partner-heldout/ho-air-03: 13 fields, 10 differ:
  - outcome: shielded "options" (wrong) / unshielded "quote" (right): **SHIELDED WORSE**
  - currency: shielded null (wrong) / unshielded "EUR" (right): **SHIELDED WORSE**
  - unit: shielded null (wrong) / unshielded "lump_sum" (right): **SHIELDED WORSE**
  - unit_amount: shielded null (wrong) / unshielded 1450 (right): **SHIELDED WORSE**
  - routing: shielded null (wrong) / unshielded "direct" (right): **SHIELDED WORSE**
  - transit_days: shielded null (wrong) / unshielded 1 (right): **SHIELDED WORSE**
  - valid_until: shielded null (wrong) / unshielded "2026-12-22" (right): **SHIELDED WORSE**
  - warnings: shielded false (right) / unshielded true (wrong): **shielded better**
  - total: shielded null (wrong) / unshielded 1450 (right): **SHIELDED WORSE**
  - options: shielded 1 / unshielded 0: **differ (no truth)**
- partner-heldout/ho-air-04: 13 fields, 1 differ:
  - coverage: shielded {"from":null,"to":"airport","covers_to":"DOH airport"} (wrong) / unshielded {"from":"airport","to":"airport","covers_to":"DOH airport"} (wrong): **differ, both wrong**
- partner-heldout/ho-air-05: 13 fields, all equal
- partner-heldout/ho-ftl-01: 13 fields, 1 differ:
  - coverage: shielded {"from":"door","to":"door","covers_to":"Doha"} (right) / unshielded {"from":"door","to":"door","covers_to":null} (wrong): **shielded better**
- partner-heldout/ho-ftl-03: 13 fields, all equal
- partner-heldout/ho-ftl-04: 13 fields, all equal
- partner-heldout/ho-ltl-01: 13 fields, all equal
- partner-heldout/ho-ltl-02: 13 fields, all equal

## vision-read

- no case whose text the shield changes

## aqeel-plan

- aqeel/pe01: shielded pending
- aqeel/pe02: shielded pending
- aqeel/pe03: shielded pending
- aqeel/pe04: shielded pending
- aqeel/pe05: shielded pending
- aqeel/pe06: shielded pending
- aqeel/pe07: shielded pending
- aqeel/pe08: shielded pending
- aqeel/pe09: shielded pending
- aqeel/pe10: shielded pending
- aqeel/pe11: shielded pending
- aqeel/pe12: shielded pending
- aqeel/pe13: shielded pending
- aqeel/pe14: shielded pending
- aqeel/pe15: shielded pending
- aqeel/pe16: shielded pending
- aqeel/pe17: shielded pending
- aqeel/pe18: shielded pending
- aqeel/pe19: shielded pending
- aqeel/pe20: shielded pending
- aqeel/pe21: shielded pending
- aqeel/pe22: shielded pending
- aqeel/pe23: shielded pending
- aqeel/pe24: shielded pending
- aqeel/pe25: shielded pending
- aqeel/pe26: shielded pending
- aqeel/pe27: shielded pending
- aqeel/pe28: shielded pending
- aqeel/pe29: shielded pending
- aqeel/pe30: shielded pending
- aqeel/pe31: shielded pending
- aqeel/pe32: shielded pending
- aqeel/pe33: shielded pending
- aqeel/pe34: shielded pending
- aqeel/pe35: shielded pending
- aqeel/pe36: shielded pending
- aqeel/pe37: shielded pending
- aqeel/pe38: shielded pending
- aqeel/pe39: shielded pending
- aqeel/pe40: shielded pending
- aqeel/pe41: shielded pending
- aqeel/pe42: shielded pending
- aqeel/pe43: shielded pending
- aqeel/pe44: shielded pending
- aqeel/pe45: shielded pending
- aqeel/pe46: shielded pending
- aqeel/pe47: shielded pending
- aqeel/pe48: shielded pending
- aqeel/pe49: shielded pending
- aqeel/pe50: shielded pending
- aqeel/pe51: shielded pending
- aqeel/pe52: shielded pending
- aqeel/pe53: shielded pending
- aqeel/pe54: shielded pending
- aqeel/pe55: shielded pending
- aqeel/pe56: shielded pending
- aqeel/pe57: shielded pending
- aqeel/pe58: shielded pending
- aqeel/pe59: shielded pending
- aqeel/pe60: shielded pending
- aqeel/pe61: shielded pending
- aqeel/pe62: shielded pending
- aqeel/pe63: shielded pending
- aqeel/pe64: shielded pending
- aqeel/pe65: shielded pending
- aqeel/pe66: shielded pending
- aqeel/pe67: shielded pending
- aqeel/pe68: shielded pending
- aqeel/pe69: shielded pending
- aqeel/pe70: shielded pending
- aqeel/pe71: shielded pending
- aqeel/pe72: shielded pending
- aqeel/pe73: shielded pending
- aqeel/pe74: shielded pending
- aqeel/pe75: shielded pending
- aqeel/pa01: shielded pending
- aqeel/pa02: shielded pending
- aqeel/pa03: shielded pending
- aqeel/pa04: shielded pending
- aqeel/pa05: shielded pending
- aqeel/pa06: shielded pending
- aqeel/pa07: shielded pending
- aqeel/pa08: shielded pending
- aqeel/pa09: shielded pending
- aqeel/pa10: shielded pending
- aqeel/pa11: shielded pending
- aqeel/pa12: shielded pending
- aqeel/pa13: shielded pending
- aqeel/pa14: shielded pending
- aqeel/pa15: shielded pending
- aqeel/pa16: shielded pending
- aqeel/pa17: shielded pending
- aqeel/pa18: shielded pending
- aqeel/pa19: shielded pending
- aqeel/pa20: shielded pending
- aqeel/pa21: shielded pending
- aqeel/pa22: shielded pending
- aqeel/pa23: shielded pending
- aqeel/pa24: shielded pending
- aqeel/pa25: shielded pending
- aqeel/pa26: shielded pending
- aqeel/pa27: shielded pending
- aqeel/pa28: shielded pending
- aqeel/pa29: shielded pending
- aqeel/pa30: shielded pending
- aqeel/pa31: shielded pending
- aqeel/pa32: shielded pending
- aqeel/pa33: shielded pending
- aqeel/pa34: shielded pending
- aqeel/pa35: shielded pending
- aqeel/pa36: shielded pending
- aqeel/pa37: shielded pending
- aqeel/pa38: shielded pending
- aqeel/pa39: shielded pending
- aqeel/pa40: shielded pending
- aqeel/pa41: shielded pending
- aqeel/pa42: shielded pending
- aqeel/pa43: shielded pending
- aqeel/pa44: shielded pending
- aqeel/pa45: shielded pending
- aqeel/pa46: shielded pending
- aqeel/pa47: shielded pending
- aqeel/pa48: shielded pending
- aqeel/pa49: shielded pending
- aqeel/pa50: shielded pending
- aqeel/pa51: shielded pending
- aqeel/pa52: shielded pending
- aqeel/pa53: shielded pending
- aqeel/pa54: shielded pending
- aqeel/pa55: shielded pending
- aqeel/pa56: shielded pending
- aqeel/pa57: shielded pending
- aqeel/pa58: shielded pending

## aqeel-answer

- aqeel/a-en-list-0: 1 fields, all equal
- aqeel/a-en-list-1: 1 fields, all equal
- aqeel/a-en-list-2: 1 fields, all equal
- aqeel/a-en-list-3: 1 fields, all equal
- aqeel/a-en-list-4: 1 fields, all equal
- aqeel/a-en-status-0: 1 fields, all equal
- aqeel/a-en-status-1: 1 fields, all equal
- aqeel/a-en-status-2: 1 fields, all equal
- aqeel/a-en-status-3: 1 fields, all equal
- aqeel/a-en-status-4: 1 fields, all equal
- aqeel/a-en-quiet-0: 1 fields, all equal
- aqeel/a-en-quiet-1: 1 fields, all equal
- aqeel/a-en-quiet-2: 1 fields, all equal
- aqeel/a-en-quiet-3: 1 fields, all equal
- aqeel/a-en-quiet-4: 1 fields, all equal
- aqeel/a-en-why-0: 1 fields, all equal
- aqeel/a-en-why-1: 1 fields, all equal
- aqeel/a-en-why-2: 1 fields, all equal
- aqeel/a-en-why-3: 1 fields, all equal
- aqeel/a-en-why-4: 1 fields, all equal
- aqeel/a-en-reply-0: 1 fields, all equal
- aqeel/a-en-reply-1: 1 fields, all equal
- aqeel/a-en-reply-2: 1 fields, all equal
- aqeel/a-en-reply-3: 1 fields, all equal
- aqeel/a-en-reply-4: 1 fields, all equal
- aqeel/a-en-mail-0: 1 fields, all equal
- aqeel/a-en-mail-1: 1 fields, all equal
- aqeel/a-en-mail-2: 1 fields, all equal
- aqeel/a-en-mail-3: 1 fields, all equal
- aqeel/a-en-mail-4: 1 fields, all equal
- aqeel/a-ar-list-0: 1 fields, all equal
- aqeel/a-ar-list-1: 1 fields, all equal
- aqeel/a-ar-list-2: 1 fields, all equal
- aqeel/a-ar-list-3: 1 fields, all equal
- aqeel/a-ar-list-4: 1 fields, all equal
- aqeel/a-ar-status-0: 1 fields, all equal
- aqeel/a-ar-status-1: 1 fields, all equal
- aqeel/a-ar-status-2: 1 fields, all equal
- aqeel/a-ar-status-3: 1 fields, all equal
- aqeel/a-ar-status-4: 1 fields, all equal
- aqeel/a-ar-quiet-0: 1 fields, all equal
- aqeel/a-ar-quiet-1: 1 fields, all equal
- aqeel/a-ar-quiet-2: 1 fields, all equal
- aqeel/a-ar-quiet-3: 1 fields, all equal
- aqeel/a-ar-quiet-4: 1 fields, all equal
- aqeel/a-ar-why-0: 1 fields, all equal
- aqeel/a-ar-why-1: 1 fields, all equal
- aqeel/a-ar-why-2: 1 fields, all equal
- aqeel/a-ar-why-3: 1 fields, all equal
- aqeel/a-ar-why-4: 1 fields, all equal
- aqeel/a-ar-reply-0: 1 fields, all equal
- aqeel/a-ar-reply-1: 1 fields, all equal
- aqeel/a-ar-reply-2: 1 fields, all equal
- aqeel/a-ar-reply-3: 1 fields, all equal
- aqeel/a-ar-reply-4: 1 fields, all equal
- aqeel/a-ar-mail-0: 1 fields, all equal
- aqeel/a-ar-mail-1: 1 fields, all equal
- aqeel/a-ar-mail-2: 1 fields, all equal
- aqeel/a-ar-mail-3: 1 fields, all equal
- aqeel/a-ar-mail-4: 1 fields, all equal

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **133**, expected about **USD 0.0252** at the earlier runs' average cost per call.
This script's cap: 500 calls or USD 2 (MAX_CALLS / MAX_USD; ONLY=<task,...> runs just those tasks). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| aqeel-plan | claude-haiku-5-5 | 133 | 133 | 1 | 0.000189 | 0.0252 | 1551 earlier calls (usage logs) |

On this dry pass a case whose SHIELDED recording is missing still counts its unshielded request (the request does not depend on the shielded answer), except in the mail flow: there the classifier is reached only after an enquiry answer, so mail-classify calls are not all seen until both enquiry readings exist.
