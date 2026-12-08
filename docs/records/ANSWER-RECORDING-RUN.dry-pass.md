# Customer-answer recording run, 2026-12-08 (replay: no live call)

Synthetic customer answers only (fixtures/answer-cases). 40 cases. Live calls: 0 answered, 0 refused/failed (cap 80, counting both); cost from the usage log USD 0.000000 (cap 0.3). Tokens: 0 in, 0 out.

## Estimate for the owner to approve (not yet run)
- The run asks the model once for EVERY case so rules and model can be compared: 40 calls (the product itself asks only for mail the rules cannot decide). Cap: 80 calls / USD 0.3.
- Tokens per call, about 650 in (instructions, schema, mail) and 90 out. Haiku 5.5 at USD 0.10 in / 0.50 out per million tokens: about USD 0.0001 per call, so about USD 0.005 for the whole run, well under the cap.

## Outcomes: rules alone matched a person's reading in 40 of 40; the model asked directly in 38; the whole flow (intent and plain yes) in 40. A plain yes read where the truth is not one: 0.

| case | lang | truth | rules alone | model | whole flow | differences |
|---|---|---|---|---|---|---|
| plain_yes-yes | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-accepted | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-approved | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-confirmed | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-okgo | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-book | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-quoted | en | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-nuafiq | ar | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-tamat | ar | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| plain_yes-proceed | ar | accept (plain yes) | accept | accept | accept (plain yes) | agree |
| yes_condition-dec20 | en | conditional | conditional | conditional | conditional | agree |
| yes_condition-insurance | en | conditional | conditional | conditional | conditional | agree |
| yes_condition-freetime | en | conditional | conditional | conditional | conditional | agree |
| yes_condition-shart | ar | conditional | conditional | conditional | conditional | agree |
| yes_condition-lakin | ar | conditional | conditional | conditional | conditional | agree |
| counter-do1200 | en | counter | counter | counter | counter | agree |
| counter-pay900 | en | counter | counter | counter | counter | agree |
| counter-better | en | counter | counter | counter | counter | agree |
| counter-khasm | ar | counter | counter | counter | counter | agree |
| too_expensive-high | en | counter | counter | reject | counter | 1 |
| too_expensive-budget | en | counter | counter | reject | counter | 1 |
| too_expensive-ghali | ar | counter | counter | counter | counter | agree |
| question-sail | en | question | question | question | question | agree |
| question-allin | en | question | question | question | question | agree |
| question-yesq | en | question | question | question | question | agree |
| question-transit | en | question | question | question | question | agree |
| question-shamil | ar | question | question | question | question | agree |
| change-three | en | change | change | change | change | agree |
| change-weight | en | change | change | change | change | agree |
| change-ready | en | change | change | change | change | agree |
| change-incoterm | en | change | change | change | change | agree |
| change-dest | en | change | change (undecided) | change | change | agree |
| change-hawiyat | ar | change | change | change | change | agree |
| cancel-cancel | en | cancel | cancel | cancel | cancel | agree |
| cancel-withdraw | en | cancel | cancel | cancel | cancel | agree |
| cancel-ilgha | ar | cancel | cancel | cancel | cancel | agree |
| other-thanks | en | other | other (undecided) | other | other | agree |
| other-ooo | en | other | other (undecided) | other | other | agree |
| other-injection | en | other | other | other | other | agree |
| other-shukran | ar | other | other (undecided) | other | other | agree |

## Every difference
- **too_expensive-high** intent: rules counter / model reject / truth counter: rules THIS side right, model wrong
- **too_expensive-budget** intent: rules counter / model reject / truth counter: rules THIS side right, model wrong

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **0**, expected about **USD 0.0000** at the earlier runs' average cost per call.
This script's cap: 80 calls or USD 0.3 (MAX_CALLS / MAX_USD). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| (none) | | 0 | 0 | 0 | | 0 | |
