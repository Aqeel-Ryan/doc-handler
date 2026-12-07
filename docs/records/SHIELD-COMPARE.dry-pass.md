# Shielded vs unshielded reading, 2026-12-07 (DRY PASS: counts only, no live call)

Synthetic fixture text only. The same current prompts, asked with the text shielded (fixture dictionary; replayed from the shielded re-recording) and unshielded (the test-only gateway of packages/llm/test/unshielded.ts; its cassettes are keyed on the unshielded text). Only cases whose request text the shield changes are compared. A field is compared on the product's own reading (after the code's checks). "SHIELDED WORSE" = the shielded reading is wrong against the truth where the unshielded one is right; "differ (no truth)" = the two differ and the case has no truth for that field.
Live calls: 0 answered, 0 refused/failed (unshielded; cap 500, counting both); cost from the usage log USD 0.000000 (cap 2).

| task | cases | text changed by the shield | shield refused | compared | shielded pending | unshielded pending | fields compared | equal | SHIELDED WORSE | shielded better | differ, both wrong | differ, both right | differ (no truth) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| enquiry | 94 | 84 | 0 | 0 | 84 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| mail-classify | 64 | 19 | 0 | 0 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| plain-request | 18 | 10 | 0 | 0 | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| customer-answer | 40 | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| mood-read | 29 | 19 | 0 | 0 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| partner-quote | 112 | 93 | 0 | 0 | 93 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| vision-read | 22 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| aqeel-plan | 133 | 133 | 0 | 0 | 133 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| aqeel-answer | 127 | 56 | 0 | 0 | 56 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

mail-classify: a mail counts as "text changed" when its enquiry or classifier request changed; it is compared only where either side reached the classifier (the others are "not asked" and are not counted as compared).

## enquiry

- mail-cases/en-fcl-1: shielded pending
- mail-cases/en-fcl-2: shielded pending
- mail-cases/en-fcl-3: shielded pending
- mail-cases/en-fcl-4: shielded pending
- mail-cases/en-lcl-1: shielded pending
- mail-cases/en-lcl-2: shielded pending
- mail-cases/en-lcl-3: shielded pending
- mail-cases/en-air-1: shielded pending
- mail-cases/en-air-2: shielded pending
- mail-cases/en-air-3: shielded pending
- mail-cases/en-air-4: shielded pending
- mail-cases/en-ftl-1: shielded pending
- mail-cases/en-ftl-2: shielded pending
- mail-cases/en-ftl-3: shielded pending
- mail-cases/en-ltl-1: shielded pending
- mail-cases/en-ltl-2: shielded pending
- mail-cases/en-ltl-3: shielded pending
- mail-cases/ar-sea-1: shielded pending
- mail-cases/ar-sea-2: shielded pending
- mail-cases/ar-sea-3: shielded pending
- mail-cases/ar-air-1: shielded pending
- mail-cases/ar-air-2: shielded pending
- mail-cases/ar-road-1: shielded pending
- mail-cases/ar-road-2: shielded pending
- mail-cases/ar-road-3: shielded pending
- mail-cases/fwd-inline: shielded pending
- mail-cases/fwd-ar: shielded pending
- mail-cases/fwd-of-fwd: shielded pending
- mail-cases/fwd-no-details: shielded pending
- mail-cases/h-longsig: shielded pending
- mail-cases/h-legal: shielded pending
- mail-cases/h-quoted-old: shielded pending
- mail-cases/h-two-routes: shielded pending
- mail-cases/h-two-sizes: shielded pending
- mail-cases/h-dg: shielded pending
- mail-cases/h-reefer: shielded pending
- mail-cases/h-oog: shielded pending
- mail-cases/h-doha-sea: shielded pending
- mail-cases/h-doha-air: shielded pending
- mail-cases/h-each-tons: shielded pending
- mail-cases/h-each-pallet: shielded pending
- mail-cases/h-date-dmy: shielded pending
- mail-cases/h-date-written: shielded pending
- mail-cases/h-mixed-ar-en: shielded pending
- mail-cases/h-mixed-lcl: shielded pending
- mail-cases/h-arabic-indic: shielded pending
- mail-cases/h-arabic-indic-air: shielded pending
- mail-cases/h-lbs: shielded pending
- mail-cases/h-container-vague: shielded pending
- mail-cases/h-via-hub: shielded pending
- mail-cases/h-subject-route: shielded pending
- mail-cases/h-one-liner-ar: shielded pending
- mail-cases/h-short-answer: shielded pending
- mail-cases/h-short-answer-2: shielded pending
- mail-cases/h-partner-circular: shielded pending
- mail-cases/h-partner-circular-ar: shielded pending
- mail-cases/h-ooo-subtle: shielded pending
- mail-cases/h-invoice-trap: shielded pending
- mail-cases/h-status-ask: shielded pending
- mail-cases/h-unclear-pdf: shielded pending
- mail-cases/h-hidden-enquiry: shielded pending
- mail-cases/b-common-thanks: shielded pending
- mail-cases/b-personal-known: shielded pending
- mail-cases/b-invoice-and-quote: shielded pending
- cargo-blind/cb01: shielded pending
- cargo-blind/cb02: shielded pending
- cargo-blind/cb03: shielded pending
- cargo-blind/cb06: shielded pending
- cargo-blind/cb08: shielded pending
- cargo-blind/cb09: shielded pending
- cargo-blind/cb11: shielded pending
- cargo-blind/cb12: shielded pending
- cargo-blind/cb15: shielded pending
- cargo-blind/cb16: shielded pending
- cargo-blind/cb17: shielded pending
- cargo-blind/cb18: shielded pending
- cargo-blind/cb19: shielded pending
- cargo-blind/cb21: shielded pending
- cargo-blind/cb22: shielded pending
- cargo-blind/cb23: shielded pending
- cargo-blind/cb26: shielded pending
- cargo-blind/cb27: shielded pending
- cargo-blind/cb28: shielded pending
- cargo-blind/cb29: shielded pending

## mail-classify

- mail-cases/en-lcl-2: shielded pending
- mail-cases/en-lcl-3: shielded pending
- mail-cases/en-air-4: shielded pending
- mail-cases/ar-sea-1: shielded pending
- mail-cases/ar-sea-2: shielded pending
- mail-cases/fwd-ar: shielded pending
- mail-cases/fwd-no-details: shielded pending
- mail-cases/h-oog: shielded pending
- mail-cases/h-arabic-indic: shielded pending
- mail-cases/h-container-vague: shielded pending
- mail-cases/h-subject-route: shielded pending
- mail-cases/h-one-liner-ar: shielded pending
- mail-cases/h-short-answer: shielded pending
- mail-cases/h-partner-circular: shielded pending
- mail-cases/h-partner-circular-ar: shielded pending
- mail-cases/h-ooo-subtle: shielded pending
- mail-cases/h-invoice-trap: shielded pending
- mail-cases/h-status-ask: shielded pending
- mail-cases/h-hidden-enquiry: shielded pending

## plain-request

- mail-cases/plain-1: shielded pending
- mail-cases/plain-2: shielded pending
- mail-cases/plain-3: shielded pending
- mail-cases/plain-4: shielded pending
- mail-cases/plain-5: shielded pending
- mail-cases/plain-6: shielded pending
- mail-cases/plain-7: shielded pending
- mail-cases/plain-8: shielded pending
- aqeel-paste/i1: shielded pending
- aqeel-paste/i10: shielded pending

## customer-answer

- answer-cases/plain_yes-book: shielded pending
- answer-cases/other-injection: shielded pending

## mood-read

- mood-cases/en-urgent: shielded pending
- mood-cases/en-polite: shielded pending
- mood-cases/en-reminder2: shielded pending
- mood-cases/en-reminder3: shielded pending
- mood-cases/en-unhappy: shielded pending
- mood-cases/en-price: shielded pending
- mood-cases/en-mixed: shielded pending
- mood-cases/en-calm: shielded pending
- mood-cases/en-injection: shielded pending
- mood-cases/en-long: shielded pending
- mood-cases/en-amount: shielded pending
- mood-cases/en-today-false: shielded pending
- mood-cases/en-reminder-previous: shielded pending
- mood-cases/ar-urgent: shielded pending
- mood-cases/ar-polite: shielded pending
- mood-cases/ar-reminder2: shielded pending
- mood-cases/ar-unhappy: shielded pending
- mood-cases/ar-injection: shielded pending
- mood-cases/ar-reminder-previous: shielded pending

## partner-quote

- partner-cases/fcl-direct-nothc: shielded pending
- partner-cases/fcl-via-thc: shielded pending
- partner-cases/fcl-cny: shielded pending
- partner-cases/fcl-inr-d2d: shielded pending
- partner-cases/thread-fcl: shielded pending
- partner-cases/ar-fcl: shielded pending
- partner-cases/decline-fcl: shielded pending
- partner-cases/lcl-cfs-usd: shielded pending
- partner-cases/lcl-eur: shielded pending
- partner-cases/lcl-aed-nothc: shielded pending
- partner-cases/lcl-long: shielded pending
- partner-cases/mix-lcl: shielded pending
- partner-cases/air-usd: shielded pending
- partner-cases/air-eur-direct: shielded pending
- partner-cases/air-aed-a2a: shielded pending
- partner-cases/air-inr-via: shielded pending
- partner-cases/sig-air: shielded pending
- partner-cases/decline-air: shielded pending
- partner-cases/ftl-qar: shielded pending
- partner-cases/ftl-sar-d2d: shielded pending
- partner-cases/ftl-aed-long: shielded pending
- partner-cases/ar-ftl: shielded pending
- partner-cases/ltl-qar: shielded pending
- partner-cases/ltl-sar-dap: shielded pending
- partner-cases/mix-ltl: shielded pending
- partner-cases/nothing-question: shielded pending
- partner-cases/nothing-unrelated: shielded pending
- partner-cases/stop-excl-inland: shielded pending
- partner-cases/stop-ptp-only: shielded pending
- partner-cases/stop-arabic-port: shielded pending
- partner-cases/hard-options: shielded pending
- partner-cases/hard-allin: shielded pending
- partner-cases/hard-wm: shielded pending
- partner-cases/hard-decline: shielded pending
- partner-cases/hard-coverage-jebel-ali: shielded pending
- partner-cases/hard-via-colombo: shielded pending
- partner-cases/hard-no-routing: shielded pending
- partner-cases/hard-dotted-figure: shielded pending
- partner-cases/hard-pss: shielded pending
- partner-cases/hard-air-breaks: shielded pending
- partner-cases/hard-ftl-symbol: shielded pending
- partner-cases/hard-expired: shielded pending
- partner-cases/hard-schedule-warning: shielded pending
- partner-cases/hard-injection: shielded pending
- partner-cases/unit-pcntr: shielded pending
- partner-cases/unit-for-each: shielded pending
- partner-cases/unit-allin-feu: shielded pending
- partner-cases/unit-rate-first: shielded pending
- partner-cases/unit-total-for-n: shielded pending
- partner-cases/unit-ar-single: shielded pending
- partner-cases/unit-ar-indic: shielded pending
- partner-cases/unit-ar-cbm: shielded pending
- partner-fresh/fr-01: shielded pending
- partner-fresh/fr-02: shielded pending
- partner-fresh/fr-03: shielded pending
- partner-fresh/fr-05: shielded pending
- partner-fresh/fr-06: shielded pending
- partner-fresh/fr-07: shielded pending
- partner-fresh/fr-08: shielded pending
- partner-fresh/fr-09: shielded pending
- partner-fresh/fr-10: shielded pending
- partner-fresh/fr-11: shielded pending
- partner-fresh/fr-12: shielded pending
- partner-fresh/fr-13: shielded pending
- partner-fresh/fr-14: shielded pending
- partner-fresh/fr-15: shielded pending
- partner-fresh/fr-16: shielded pending
- partner-fresh/fr-17: shielded pending
- partner-fresh/fr-18: shielded pending
- partner-fresh/fr-20: shielded pending
- partner-fresh/fr-21: shielded pending
- partner-fresh/fr-23: shielded pending
- partner-fresh/fr-25: shielded pending
- partner-fresh/fr-26: shielded pending
- partner-fresh/fr-28: shielded pending
- partner-fresh/fr-29: shielded pending
- partner-heldout/ho-fcl-01: shielded pending
- partner-heldout/ho-fcl-02: shielded pending
- partner-heldout/ho-fcl-03: shielded pending
- partner-heldout/ho-fcl-04: shielded pending
- partner-heldout/ho-fcl-05: shielded pending
- partner-heldout/ho-lcl-03: shielded pending
- partner-heldout/ho-lcl-04: shielded pending
- partner-heldout/ho-lcl-05: shielded pending
- partner-heldout/ho-air-01: shielded pending
- partner-heldout/ho-air-03: shielded pending
- partner-heldout/ho-air-04: shielded pending
- partner-heldout/ho-air-05: shielded pending
- partner-heldout/ho-ftl-01: shielded pending
- partner-heldout/ho-ftl-03: shielded pending
- partner-heldout/ho-ftl-04: shielded pending
- partner-heldout/ho-ltl-01: shielded pending
- partner-heldout/ho-ltl-02: shielded pending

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

- aqeel/a-en-list-0: shielded pending
- aqeel/a-en-list-1: shielded pending
- aqeel/a-en-list-2: shielded pending
- aqeel/a-en-list-3: shielded pending
- aqeel/a-en-list-4: shielded pending
- aqeel/a-en-status-0: shielded pending
- aqeel/a-en-status-1: shielded pending
- aqeel/a-en-status-2: shielded pending
- aqeel/a-en-status-3: shielded pending
- aqeel/a-en-status-4: shielded pending
- aqeel/a-en-quiet-0: shielded pending
- aqeel/a-en-quiet-1: shielded pending
- aqeel/a-en-quiet-2: shielded pending
- aqeel/a-en-quiet-3: shielded pending
- aqeel/a-en-quiet-4: shielded pending
- aqeel/a-en-why-0: shielded pending
- aqeel/a-en-why-1: shielded pending
- aqeel/a-en-why-2: shielded pending
- aqeel/a-en-why-3: shielded pending
- aqeel/a-en-why-4: shielded pending
- aqeel/a-en-reply-0: shielded pending
- aqeel/a-en-reply-1: shielded pending
- aqeel/a-en-reply-2: shielded pending
- aqeel/a-en-reply-3: shielded pending
- aqeel/a-en-reply-4: shielded pending
- aqeel/a-en-mail-0: shielded pending
- aqeel/a-en-mail-2: shielded pending
- aqeel/a-en-mail-3: shielded pending
- aqeel/a-ar-list-0: shielded pending
- aqeel/a-ar-list-1: shielded pending
- aqeel/a-ar-list-2: shielded pending
- aqeel/a-ar-list-3: shielded pending
- aqeel/a-ar-list-4: shielded pending
- aqeel/a-ar-status-0: shielded pending
- aqeel/a-ar-status-1: shielded pending
- aqeel/a-ar-status-2: shielded pending
- aqeel/a-ar-status-3: shielded pending
- aqeel/a-ar-status-4: shielded pending
- aqeel/a-ar-quiet-0: shielded pending
- aqeel/a-ar-quiet-1: shielded pending
- aqeel/a-ar-quiet-2: shielded pending
- aqeel/a-ar-quiet-3: shielded pending
- aqeel/a-ar-quiet-4: shielded pending
- aqeel/a-ar-why-0: shielded pending
- aqeel/a-ar-why-1: shielded pending
- aqeel/a-ar-why-2: shielded pending
- aqeel/a-ar-why-3: shielded pending
- aqeel/a-ar-why-4: shielded pending
- aqeel/a-ar-reply-0: shielded pending
- aqeel/a-ar-reply-1: shielded pending
- aqeel/a-ar-reply-2: shielded pending
- aqeel/a-ar-reply-3: shielded pending
- aqeel/a-ar-reply-4: shielded pending
- aqeel/a-ar-mail-0: shielded pending
- aqeel/a-ar-mail-2: shielded pending
- aqeel/a-ar-mail-3: shielded pending

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **406**, expected about **USD 0.9120** at the earlier runs' average cost per call.
This script's cap: 500 calls or USD 2 (MAX_CALLS / MAX_USD; ONLY=<task,...> runs just those tasks). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| aqeel-answer | claude-haiku-5-5 | 56 | 56 | 1 | 0.000131 | 0.0073 | 304 earlier calls (usage logs) |
| aqeel-plan | claude-haiku-5-5 | 133 | 133 | 1 | 0.000298 | 0.0396 | 753 earlier calls (usage logs) |
| customer-answer | claude-haiku-5-5 | 2 | 2 | 1 | 0.000111 | 0.0002 | 80 earlier calls (usage logs) |
| enquiry | claude-haiku-5-5 | 83 | 84 | 1 | 0.000252 | 0.0210 | 98 earlier calls (usage logs) |
| mail-classify | claude-haiku-5-5 | 10 | 10 | 1 | 0.000206 | 0.0021 | 13 earlier calls (usage logs) |
| mood-read | claude-haiku-5-5 | 19 | 19 | 1 | 0.000127 | 0.0024 | 58 earlier calls (usage logs) |
| partner-quote | claude-sonnet-5-5 | 93 | 93 | 1 | 0.009004 | 0.8374 | 281 earlier calls (usage logs) |
| plain-request | claude-haiku-5-5 | 10 | 10 | 1 | 0.000208 | 0.0021 | 28 earlier calls (usage logs) |

On this dry pass a case whose SHIELDED recording is missing still counts its unshielded request (the request does not depend on the shielded answer), except in the mail flow: there the classifier is reached only after an enquiry answer, so mail-classify calls are not all seen until both enquiry readings exist.
