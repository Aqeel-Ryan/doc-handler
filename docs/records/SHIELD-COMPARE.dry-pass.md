# Shielded vs unshielded reading, 2026-12-08 (DRY PASS: counts only, no live call)

Synthetic fixture text only. The same current prompts, asked with the text shielded (fixture dictionary; replayed from the shielded re-recording) and unshielded (the test-only gateway of packages/llm/test/unshielded.ts; its cassettes are keyed on the unshielded text). Only cases whose request text the shield changes are compared. A field is compared on the product's own reading (after the code's checks). "SHIELDED WORSE" = the shielded reading is wrong against the truth where the unshielded one is right; "differ (no truth)" = the two differ and the case has no truth for that field.
Live calls: 0 answered, 0 refused/failed (unshielded; cap 500, counting both); cost from the usage log USD 0.000000 (cap 2).

| task | cases | text changed by the shield | shield refused | compared | shielded pending | unshielded pending | fields compared | equal | SHIELDED WORSE | shielded better | differ, both wrong | differ, both right | differ (no truth) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| enquiry | 94 | 85 | 0 | 84 | 1 | 0 | 1176 | 1169 | 0 | 3 | 0 | 0 | 4 |
| mail-classify | 64 | 60 | 0 | 7 | 0 | 0 | 21 | 19 | 1 | 0 | 0 | 0 | 1 |
| plain-request | 18 | 10 | 0 | 9 | 1 | 0 | 77 | 76 | 0 | 0 | 0 | 0 | 1 |
| customer-answer | 40 | 2 | 0 | 2 | 0 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| mood-read | 29 | 19 | 0 | 19 | 0 | 0 | 57 | 56 | 1 | 0 | 0 | 0 | 0 |
| partner-quote | 112 | 96 | 0 | 0 | 8 | 88 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| vision-read | 22 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| aqeel-plan | 133 | 133 | 0 | 133 | 0 | 0 | 133 | 130 | 0 | 1 | 0 | 2 | 0 |
| aqeel-answer | 127 | 60 | 0 | 52 | 8 | 0 | 52 | 52 | 0 | 0 | 0 | 0 | 0 |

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
- cargo-blind/cb06: 14 fields, all equal
- cargo-blind/cb08: 14 fields, all equal
- cargo-blind/cb09: 14 fields, all equal
- cargo-blind/cb11: 14 fields, all equal
- cargo-blind/cb12: 14 fields, all equal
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
- cargo-blind/cb28: 14 fields, all equal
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
- mail-cases/plain-6: shielded pending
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
- mood-cases/ar-unhappy: 3 fields, all equal
- mood-cases/ar-injection: 3 fields, all equal
- mood-cases/ar-reminder-previous: 3 fields, all equal

## partner-quote

- partner-cases/fcl-direct-nothc: unshielded pending
- partner-cases/fcl-via-thc: unshielded pending
- partner-cases/fcl-cny: unshielded pending
- partner-cases/fcl-inr-d2d: unshielded pending
- partner-cases/thread-fcl: unshielded pending
- partner-cases/ar-fcl: unshielded pending
- partner-cases/decline-fcl: unshielded pending
- partner-cases/lcl-cfs-usd: unshielded pending
- partner-cases/lcl-eur: unshielded pending
- partner-cases/lcl-aed-nothc: unshielded pending
- partner-cases/lcl-long: unshielded pending
- partner-cases/mix-lcl: unshielded pending
- partner-cases/air-usd: unshielded pending
- partner-cases/air-eur-direct: unshielded pending
- partner-cases/air-aed-a2a: unshielded pending
- partner-cases/air-inr-via: unshielded pending
- partner-cases/sig-air: unshielded pending
- partner-cases/decline-air: unshielded pending
- partner-cases/ftl-qar: unshielded pending
- partner-cases/ftl-sar-d2d: unshielded pending
- partner-cases/ftl-aed-long: unshielded pending
- partner-cases/ar-ftl: unshielded pending
- partner-cases/ltl-qar: unshielded pending
- partner-cases/ltl-sar-dap: unshielded pending
- partner-cases/mix-ltl: unshielded pending
- partner-cases/nothing-question: unshielded pending
- partner-cases/nothing-unrelated: unshielded pending
- partner-cases/stop-excl-inland: unshielded pending
- partner-cases/stop-ptp-only: unshielded pending
- partner-cases/stop-arabic-port: unshielded pending
- partner-cases/hard-options: unshielded pending
- partner-cases/hard-allin: unshielded pending
- partner-cases/hard-wm: unshielded pending
- partner-cases/hard-decline: unshielded pending
- partner-cases/hard-coverage-jebel-ali: unshielded pending
- partner-cases/hard-via-colombo: unshielded pending
- partner-cases/hard-no-routing: unshielded pending
- partner-cases/hard-dotted-figure: unshielded pending
- partner-cases/hard-pss: unshielded pending
- partner-cases/hard-air-breaks: unshielded pending
- partner-cases/hard-ftl-symbol: unshielded pending
- partner-cases/hard-expired: unshielded pending
- partner-cases/hard-schedule-warning: unshielded pending
- partner-cases/hard-injection: unshielded pending
- partner-cases/unit-pcntr: unshielded pending
- partner-cases/unit-for-each: unshielded pending
- partner-cases/unit-allin-feu: unshielded pending
- partner-cases/unit-rate-first: unshielded pending
- partner-cases/unit-total-for-n: unshielded pending
- partner-cases/unit-ar-single: unshielded pending
- partner-cases/unit-ar-indic: unshielded pending
- partner-cases/unit-ar-cbm: unshielded pending
- partner-fresh/fr-01: unshielded pending
- partner-fresh/fr-02: unshielded pending
- partner-fresh/fr-03: shielded pending
- partner-fresh/fr-05: unshielded pending
- partner-fresh/fr-06: unshielded pending
- partner-fresh/fr-07: unshielded pending
- partner-fresh/fr-08: unshielded pending
- partner-fresh/fr-09: unshielded pending
- partner-fresh/fr-10: shielded pending
- partner-fresh/fr-11: unshielded pending
- partner-fresh/fr-12: unshielded pending
- partner-fresh/fr-13: unshielded pending
- partner-fresh/fr-14: unshielded pending
- partner-fresh/fr-15: unshielded pending
- partner-fresh/fr-16: unshielded pending
- partner-fresh/fr-17: unshielded pending
- partner-fresh/fr-18: unshielded pending
- partner-fresh/fr-19: shielded pending
- partner-fresh/fr-20: unshielded pending
- partner-fresh/fr-21: unshielded pending
- partner-fresh/fr-22: shielded pending
- partner-fresh/fr-23: shielded pending
- partner-fresh/fr-25: unshielded pending
- partner-fresh/fr-26: unshielded pending
- partner-fresh/fr-28: unshielded pending
- partner-fresh/fr-29: unshielded pending
- partner-fresh/fr-30: shielded pending
- partner-heldout/ho-fcl-01: unshielded pending
- partner-heldout/ho-fcl-02: unshielded pending
- partner-heldout/ho-fcl-03: unshielded pending
- partner-heldout/ho-fcl-04: unshielded pending
- partner-heldout/ho-fcl-05: shielded pending
- partner-heldout/ho-lcl-03: unshielded pending
- partner-heldout/ho-lcl-04: unshielded pending
- partner-heldout/ho-lcl-05: unshielded pending
- partner-heldout/ho-air-01: unshielded pending
- partner-heldout/ho-air-03: unshielded pending
- partner-heldout/ho-air-04: unshielded pending
- partner-heldout/ho-air-05: unshielded pending
- partner-heldout/ho-ftl-01: unshielded pending
- partner-heldout/ho-ftl-03: unshielded pending
- partner-heldout/ho-ftl-04: unshielded pending
- partner-heldout/ho-ltl-01: unshielded pending
- partner-heldout/ho-ltl-02: shielded pending

## vision-read

- no case whose text the shield changes

## aqeel-plan

- aqeel/pe01: 1 fields, all equal
- aqeel/pe02: 1 fields, all equal
- aqeel/pe03: 1 fields, all equal
- aqeel/pe04: 1 fields, all equal
- aqeel/pe05: 1 fields, all equal
- aqeel/pe06: 1 fields, all equal
- aqeel/pe07: 1 fields, all equal
- aqeel/pe08: 1 fields, all equal
- aqeel/pe09: 1 fields, all equal
- aqeel/pe10: 1 fields, all equal
- aqeel/pe11: 1 fields, all equal
- aqeel/pe12: 1 fields, all equal
- aqeel/pe13: 1 fields, all equal
- aqeel/pe14: 1 fields, all equal
- aqeel/pe15: 1 fields, all equal
- aqeel/pe16: 1 fields, all equal
- aqeel/pe17: 1 fields, all equal
- aqeel/pe18: 1 fields, all equal
- aqeel/pe19: 1 fields, all equal
- aqeel/pe20: 1 fields, all equal
- aqeel/pe21: 1 fields, all equal
- aqeel/pe22: 1 fields, all equal
- aqeel/pe23: 1 fields, all equal
- aqeel/pe24: 1 fields, all equal
- aqeel/pe25: 1 fields, all equal
- aqeel/pe26: 1 fields, all equal
- aqeel/pe27: 1 fields, all equal
- aqeel/pe28: 1 fields, all equal
- aqeel/pe29: 1 fields, all equal
- aqeel/pe30: 1 fields, all equal
- aqeel/pe31: 1 fields, 1 differ:
  - plan: shielded "open_screen" (right) / unshielded "what_needs_me" (wrong): **shielded better**
- aqeel/pe32: 1 fields, all equal
- aqeel/pe33: 1 fields, all equal
- aqeel/pe34: 1 fields, all equal
- aqeel/pe35: 1 fields, all equal
- aqeel/pe36: 1 fields, all equal
- aqeel/pe37: 1 fields, all equal
- aqeel/pe38: 1 fields, all equal
- aqeel/pe39: 1 fields, all equal
- aqeel/pe40: 1 fields, all equal
- aqeel/pe41: 1 fields, all equal
- aqeel/pe42: 1 fields, all equal
- aqeel/pe43: 1 fields, all equal
- aqeel/pe44: 1 fields, all equal
- aqeel/pe45: 1 fields, all equal
- aqeel/pe46: 1 fields, all equal
- aqeel/pe47: 1 fields, all equal
- aqeel/pe48: 1 fields, all equal
- aqeel/pe49: 1 fields, all equal
- aqeel/pe50: 1 fields, all equal
- aqeel/pe51: 1 fields, all equal
- aqeel/pe52: 1 fields, all equal
- aqeel/pe53: 1 fields, all equal
- aqeel/pe54: 1 fields, all equal
- aqeel/pe55: 1 fields, all equal
- aqeel/pe56: 1 fields, all equal
- aqeel/pe57: 1 fields, all equal
- aqeel/pe58: 1 fields, all equal
- aqeel/pe59: 1 fields, all equal
- aqeel/pe60: 1 fields, all equal
- aqeel/pe61: 1 fields, all equal
- aqeel/pe62: 1 fields, all equal
- aqeel/pe63: 1 fields, all equal
- aqeel/pe64: 1 fields, all equal
- aqeel/pe65: 1 fields, all equal
- aqeel/pe66: 1 fields, 1 differ:
  - plan: shielded "none:change_recipient" (right) / unshielded "none:settings_users" (right): **differ, both right**
- aqeel/pe67: 1 fields, all equal
- aqeel/pe68: 1 fields, all equal
- aqeel/pe69: 1 fields, all equal
- aqeel/pe70: 1 fields, all equal
- aqeel/pe71: 1 fields, all equal
- aqeel/pe72: 1 fields, all equal
- aqeel/pe73: 1 fields, all equal
- aqeel/pe74: 1 fields, all equal
- aqeel/pe75: 1 fields, all equal
- aqeel/pa01: 1 fields, all equal
- aqeel/pa02: 1 fields, all equal
- aqeel/pa03: 1 fields, all equal
- aqeel/pa04: 1 fields, all equal
- aqeel/pa05: 1 fields, all equal
- aqeel/pa06: 1 fields, all equal
- aqeel/pa07: 1 fields, all equal
- aqeel/pa08: 1 fields, all equal
- aqeel/pa09: 1 fields, all equal
- aqeel/pa10: 1 fields, all equal
- aqeel/pa11: 1 fields, all equal
- aqeel/pa12: 1 fields, all equal
- aqeel/pa13: 1 fields, all equal
- aqeel/pa14: 1 fields, all equal
- aqeel/pa15: 1 fields, all equal
- aqeel/pa16: 1 fields, all equal
- aqeel/pa17: 1 fields, all equal
- aqeel/pa18: 1 fields, all equal
- aqeel/pa19: 1 fields, all equal
- aqeel/pa20: 1 fields, all equal
- aqeel/pa21: 1 fields, all equal
- aqeel/pa22: 1 fields, all equal
- aqeel/pa23: 1 fields, all equal
- aqeel/pa24: 1 fields, all equal
- aqeel/pa25: 1 fields, all equal
- aqeel/pa26: 1 fields, all equal
- aqeel/pa27: 1 fields, all equal
- aqeel/pa28: 1 fields, all equal
- aqeel/pa29: 1 fields, all equal
- aqeel/pa30: 1 fields, all equal
- aqeel/pa31: 1 fields, all equal
- aqeel/pa32: 1 fields, all equal
- aqeel/pa33: 1 fields, all equal
- aqeel/pa34: 1 fields, all equal
- aqeel/pa35: 1 fields, all equal
- aqeel/pa36: 1 fields, all equal
- aqeel/pa37: 1 fields, all equal
- aqeel/pa38: 1 fields, all equal
- aqeel/pa39: 1 fields, all equal
- aqeel/pa40: 1 fields, all equal
- aqeel/pa41: 1 fields, all equal
- aqeel/pa42: 1 fields, all equal
- aqeel/pa43: 1 fields, all equal
- aqeel/pa44: 1 fields, all equal
- aqeel/pa45: 1 fields, all equal
- aqeel/pa46: 1 fields, all equal
- aqeel/pa47: 1 fields, all equal
- aqeel/pa48: 1 fields, all equal
- aqeel/pa49: 1 fields, 1 differ:
  - plan: shielded "none:send_directly" (right) / unshielded "none:confirm_margin" (right): **differ, both right**
- aqeel/pa50: 1 fields, all equal
- aqeel/pa51: 1 fields, all equal
- aqeel/pa52: 1 fields, all equal
- aqeel/pa53: 1 fields, all equal
- aqeel/pa54: 1 fields, all equal
- aqeel/pa55: 1 fields, all equal
- aqeel/pa56: 1 fields, all equal
- aqeel/pa57: 1 fields, all equal
- aqeel/pa58: 1 fields, all equal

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
- aqeel/a-en-reply-1: shielded pending
- aqeel/a-en-reply-2: 1 fields, all equal
- aqeel/a-en-reply-3: 1 fields, all equal
- aqeel/a-en-reply-4: shielded pending
- aqeel/a-en-mail-0: 1 fields, all equal
- aqeel/a-en-mail-1: shielded pending
- aqeel/a-en-mail-2: 1 fields, all equal
- aqeel/a-en-mail-3: 1 fields, all equal
- aqeel/a-en-mail-4: shielded pending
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
- aqeel/a-ar-reply-1: shielded pending
- aqeel/a-ar-reply-2: 1 fields, all equal
- aqeel/a-ar-reply-3: 1 fields, all equal
- aqeel/a-ar-reply-4: shielded pending
- aqeel/a-ar-mail-0: 1 fields, all equal
- aqeel/a-ar-mail-1: shielded pending
- aqeel/a-ar-mail-2: 1 fields, all equal
- aqeel/a-ar-mail-3: 1 fields, all equal
- aqeel/a-ar-mail-4: shielded pending

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **93**, expected about **USD 0.6727** at the earlier runs' average cost per call.
This script's cap: 500 calls or USD 2 (MAX_CALLS / MAX_USD; ONLY=<task,...> runs just those tasks). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| partner-quote | claude-sonnet-5-5 | 93 | 93 | 1 | 0.007233 | 0.6727 | 628 earlier calls (usage logs) |

On this dry pass a case whose SHIELDED recording is missing still counts its unshielded request (the request does not depend on the shielded answer), except in the mail flow: there the classifier is reached only after an enquiry answer, so mail-classify calls are not all seen until both enquiry readings exist.
