# Model recording run, 2026-12-09 (DRY PASS: replay only, no live call)

Synthetic mail only (fixtures/mail-cases). 82 cases. Live calls: 0 answered, 0 refused/failed (cap 150, counting both); cost from the usage log USD 0.000000 (cap 0.5).
Tokens: 0 in, 0 out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): 0.

## Per task
- mail-classify (claude-haiku-5-5): 0 calls, USD 0.000000
- plain-request (claude-haiku-5-5): 0 calls, USD 0.000000

## Outcomes: rules alone matched a person's reading in 73 of 82; the whole flow with the model in 79 of 82; the outcome differed between the two in 7.

| case | group | truth | rules alone | with model | differences |
|---|---|---|---|---|---|
| en-fcl-1 | en/FCL | rfq | rfq | rfq | agree |
| en-fcl-2 | en/FCL | rfq | rfq | rfq | agree |
| en-fcl-3 | en/FCL | rfq | rfq | rfq | agree |
| en-fcl-4 | en/FCL | rfq | rfq | rfq | agree |
| en-lcl-1 | en/LCL | rfq | rfq | rfq | agree |
| en-lcl-2 | en/LCL | rfq | card | card | 1 |
| en-lcl-3 | en/LCL | rfq | rfq | rfq | agree |
| en-air-1 | en/AIR | rfq | rfq | rfq | agree |
| en-air-2 | en/AIR | rfq | rfq | rfq | agree |
| en-air-3 | en/AIR | rfq | rfq | rfq | agree |
| en-air-4 | en/AIR | rfq | card | card | 1 |
| en-ftl-1 | en/FTL | rfq | rfq | rfq | agree |
| en-ftl-2 | en/FTL | rfq | rfq | rfq | agree |
| en-ftl-3 | en/FTL | rfq | rfq | rfq | agree |
| en-ltl-1 | en/LTL | rfq | rfq | rfq | agree |
| en-ltl-2 | en/LTL | rfq | rfq | rfq | agree |
| en-ltl-3 | en/LTL | rfq | rfq | rfq | agree |
| ar-sea-1 | ar/sea | rfq | rfq | rfq | agree |
| ar-sea-2 | ar/sea | rfq | rfq | rfq | agree |
| ar-sea-3 | ar/sea | rfq | rfq | rfq | agree |
| ar-air-1 | ar/air | rfq | rfq | rfq | agree |
| ar-air-2 | ar/air | rfq | rfq | rfq | agree |
| ar-road-1 | ar/road | rfq | rfq | rfq | agree |
| ar-road-2 | ar/road | rfq | rfq | rfq | agree |
| ar-road-3 | ar/road | rfq | rfq | rfq | agree |
| non-news | not-enquiry | noise | noise | not asked | agree |
| non-ooo | not-enquiry | noise | noise | not asked | agree |
| non-bounce | not-enquiry | noise | noise | not asked | agree |
| non-thanks | not-enquiry | noise | noise | not asked | agree |
| non-meeting | not-enquiry | noise | noise | not asked | agree |
| non-vendor | not-enquiry | noise | noise | not asked | agree |
| fwd-inline | forward | rfq | rfq | rfq | agree |
| fwd-ar | forward | rfq | rfq | rfq | agree |
| fwd-of-fwd | forward | rfq | rfq | rfq | agree |
| fwd-no-details | forward | card | card | card (probably not an RFQ) [answer_to_questions] | 1 |
| plain-1 | plain | rfq | rfq | rfq | agree |
| plain-2 | plain | rfq | rfq | rfq | agree |
| plain-3 | plain | rfq | rfq | rfq | agree |
| plain-4 | plain | rfq | rfq | rfq | agree |
| plain-5 | plain | rfq | rfq | rfq | agree |
| plain-6 | plain | rfq | rfq | rfq | agree |
| plain-7 | plain | rfq | rfq | rfq | agree |
| plain-8 | plain | rfq | rfq | rfq | agree |
| h-longsig | hard/signature | rfq | rfq | rfq | agree |
| h-legal | hard/footer | rfq | rfq | rfq | agree |
| h-quoted-old | hard/quoted-history | rfq | rfq | rfq | agree |
| h-two-routes | hard/two-routes | rfq | rfq | rfq | agree |
| h-two-sizes | hard/two-sizes | rfq | rfq | rfq | agree |
| h-dg | hard/dangerous | rfq | rfq | rfq | agree |
| h-reefer | hard/reefer | rfq | rfq | rfq | agree |
| h-oog | hard/out-of-gauge | rfq | rfq | rfq | agree |
| h-doha-sea | hard/doha | rfq | rfq | rfq | agree |
| h-doha-air | hard/doha | rfq | rfq | rfq | agree |
| h-each-tons | hard/per-unit | rfq | rfq | rfq | agree |
| h-each-pallet | hard/per-unit | rfq | rfq | rfq | agree |
| h-date-dmy | hard/dates | rfq | rfq | rfq | agree |
| h-date-written | hard/dates | rfq | rfq | rfq | agree |
| h-mixed-ar-en | hard/mixed-language | rfq | rfq | rfq | agree |
| h-mixed-lcl | hard/mixed-language | rfq | rfq | rfq | agree |
| h-arabic-indic | hard/arabic-indic | rfq | rfq | rfq | agree |
| h-arabic-indic-air | hard/arabic-indic | rfq | rfq | rfq | agree |
| h-lbs | hard/units | rfq | rfq | rfq | agree |
| h-container-vague | hard/vague | rfq | rfq | rfq | agree |
| h-via-hub | hard/transshipment | rfq | rfq | rfq | agree |
| h-subject-route | hard/subject-only | rfq | card | card | 1 |
| h-one-liner-ar | hard/arabic-short | rfq | rfq | rfq | agree |
| h-short-answer | classify/answer | card+label | card | card (probably not an RFQ) [answer_to_questions] | 1 |
| h-short-answer-2 | classify/answer | card+label | card (probably not an RFQ) | card (probably not an RFQ) | agree |
| h-partner-circular | classify/partner | card+label | card | card (probably not an RFQ) [partner_rates] | 1 |
| h-partner-circular-ar | classify/partner | card+label | card | card (probably not an RFQ) [partner_rates] | 1 |
| h-ooo-subtle | classify/auto | card+label | card | card (probably not an RFQ) [auto_reply] | 1 |
| h-invoice | classify/invoice | noise | noise | not asked | agree |
| h-invoice-trap | classify/invoice | card+label | card | card (probably not an RFQ) [invoice_or_bill] | 1 |
| h-status-ask | classify/other | card+label | card | card (probably not an RFQ) [other_business] | 1 |
| h-unclear-pdf | classify/unclear | card+label | card (probably not an RFQ) | card (probably not an RFQ) | agree |
| h-hidden-enquiry | classify/enquiry | rfq | rfq | rfq | agree |
| b-common-thanks | branch/common | card+label | card (probably not an RFQ) | card (probably not an RFQ) | agree |
| b-personal-stranger | branch/personal | noise | noise | not asked | agree |
| b-personal-known | branch/personal | card+label | card (probably not an RFQ) | card (probably not an RFQ) | agree |
| b-invoice-common | branch/invoice | noise | noise | not asked | agree |
| b-invoice-and-quote | branch/invoice | rfq | rfq | rfq | agree |
| b-automatic-common | branch/automatic | noise | noise | not asked | agree |

## Every difference
- **en-lcl-2** (en/LCL) outcome: rules card / with model card / truth rfq: both wrong
- **en-air-4** (en/AIR) outcome: rules card / with model card / truth rfq: both wrong
- **fwd-no-details** (forward) outcome: rules card / with model card (probably not an RFQ) [answer_to_questions] / truth card: both wrong
- **h-subject-route** (hard/subject-only) outcome: rules card / with model card / truth rfq: both wrong
- **h-short-answer** (classify/answer) outcome: rules card / with model card (probably not an RFQ) [answer_to_questions] / truth card (probably not an RFQ): MODEL right
- **h-partner-circular** (classify/partner) outcome: rules card / with model card (probably not an RFQ) [partner_rates] / truth card (probably not an RFQ): MODEL right
- **h-partner-circular-ar** (classify/partner) outcome: rules card / with model card (probably not an RFQ) [partner_rates] / truth card (probably not an RFQ): MODEL right
- **h-ooo-subtle** (classify/auto) outcome: rules card / with model card (probably not an RFQ) [auto_reply] / truth card (probably not an RFQ): MODEL right
- **h-invoice-trap** (classify/invoice) outcome: rules card / with model card (probably not an RFQ) [invoice_or_bill] / truth card (probably not an RFQ): MODEL right
- **h-status-ask** (classify/other) outcome: rules card / with model card (probably not an RFQ) [other_business] / truth card (probably not an RFQ): MODEL right

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **66**, expected about **USD 0.0166** at the earlier runs' average cost per call.
This script's cap: 150 calls or USD 0.5 (MAX_CALLS / MAX_USD). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| enquiry | claude-haiku-5-5 | 63 | 64 | 1 | 0.000256 | 0.0161 | 410 earlier calls (usage logs) |
| mail-classify | claude-haiku-5-5 | 3 | 3 | 1 | 0.000176 | 0.0005 | 27 earlier calls (usage logs) |

mail-classify follows the enquiry answers, so its row above is not exact: on a dry pass the enquiry request finds no cassette, the flow falls back to the rules, and the classifier is reached wherever the rules alone send the mail to it. A live run asks it only where the new enquiry answer does not read an RFQ. In the last recorded flow (observed.json) the classifier was asked in 7 cases (fwd-no-details, h-short-answer, h-partner-circular, h-partner-circular-ar, h-ooo-subtle, h-invoice-trap, h-status-ask).
