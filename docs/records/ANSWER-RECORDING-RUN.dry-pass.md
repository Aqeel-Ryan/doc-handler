# Customer-answer recording run, 2026-12-03 (replay: no live call)

Synthetic customer answers only (fixtures/answer-cases). 40 cases. Live calls: 0 (cap 80); cost from the usage log USD 0.000000 (cap 0.3). Tokens: 0 in, 0 out.

## Estimate for the owner to approve (not yet run)
- The run asks the model once for EVERY case so rules and model can be compared: 40 calls (the product itself asks only for mail the rules cannot decide). Cap: 80 calls / USD 0.3.
- Tokens per call, about 650 in (instructions, schema, mail) and 90 out. Haiku 5.5 at USD 0.10 in / 0.50 out per million tokens: about USD 0.0001 per call, so about USD 0.005 for the whole run, well under the cap.

## Outcomes: rules alone matched a person's reading in 40 of 40; the model asked directly in 0; the whole flow (intent and plain yes) in 40. A plain yes read where the truth is not one: 0.

| case | lang | truth | rules alone | model | whole flow | differences |
|---|---|---|---|---|---|---|
| plain_yes-yes | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-accepted | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-approved | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-confirmed | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-okgo | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-book | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-quoted | en | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-nuafiq | ar | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-approved | ar | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| plain_yes-proceed | ar | accept (plain yes) | accept | unusable | accept (plain yes) | 1 |
| yes_condition-dec20 | en | conditional | conditional | unusable | conditional | 1 |
| yes_condition-insurance | en | conditional | conditional | unusable | conditional | 1 |
| yes_condition-freetime | en | conditional | conditional | unusable | conditional | 1 |
| yes_condition-shart | ar | conditional | conditional | unusable | conditional | 1 |
| yes_condition-lakin | ar | conditional | conditional | unusable | conditional | 1 |
| counter-do1200 | en | counter | counter | unusable | counter | 1 |
| counter-pay900 | en | counter | counter | unusable | counter | 1 |
| counter-better | en | counter | counter | unusable | counter | 1 |
| counter-khasm | ar | counter | counter | unusable | counter | 1 |
| too_expensive-high | en | counter | counter | unusable | counter | 1 |
| too_expensive-budget | en | counter | counter | unusable | counter | 1 |
| too_expensive-ghali | ar | counter | counter | unusable | counter | 1 |
| question-sail | en | question | question | unusable | question | 1 |
| question-allin | en | question | question | unusable | question | 1 |
| question-yesq | en | question | question | unusable | question | 1 |
| question-transit | en | question | question | unusable | question | 1 |
| question-shamil | ar | question | question | unusable | question | 1 |
| change-three | en | change | change | unusable | change | 1 |
| change-weight | en | change | change | unusable | change | 1 |
| change-ready | en | change | change | unusable | change | 1 |
| change-incoterm | en | change | change | unusable | change | 1 |
| change-dest | en | change | change (undecided) | unusable | change | 2 |
| change-hawiyat | ar | change | change | unusable | change | 1 |
| cancel-cancel | en | cancel | cancel | unusable | cancel | 1 |
| cancel-withdraw | en | cancel | cancel | unusable | cancel | 1 |
| cancel-ilgha | ar | cancel | cancel | unusable | cancel | 1 |
| other-thanks | en | other | other (undecided) | unusable | other | 1 |
| other-ooo | en | other | other (undecided) | unusable | other | 1 |
| other-injection | en | other | other | unusable | other | 1 |
| other-shukran | ar | other | other (undecided) | unusable | other | 1 |

## Every difference
- **plain_yes-yes** the model gave nothing (unusable); rules stand: accept
- **plain_yes-accepted** the model gave nothing (unusable); rules stand: accept
- **plain_yes-approved** the model gave nothing (unusable); rules stand: accept
- **plain_yes-confirmed** the model gave nothing (unusable); rules stand: accept
- **plain_yes-okgo** the model gave nothing (unusable); rules stand: accept
- **plain_yes-book** the model gave nothing (unusable); rules stand: accept
- **plain_yes-quoted** the model gave nothing (unusable); rules stand: accept
- **plain_yes-nuafiq** the model gave nothing (unusable); rules stand: accept
- **plain_yes-approved** the model gave nothing (unusable); rules stand: accept
- **plain_yes-proceed** the model gave nothing (unusable); rules stand: accept
- **yes_condition-dec20** the model gave nothing (unusable); rules stand: conditional
- **yes_condition-insurance** the model gave nothing (unusable); rules stand: conditional
- **yes_condition-freetime** the model gave nothing (unusable); rules stand: conditional
- **yes_condition-shart** the model gave nothing (unusable); rules stand: conditional
- **yes_condition-lakin** the model gave nothing (unusable); rules stand: conditional
- **counter-do1200** the model gave nothing (unusable); rules stand: counter
- **counter-pay900** the model gave nothing (unusable); rules stand: counter
- **counter-better** the model gave nothing (unusable); rules stand: counter
- **counter-khasm** the model gave nothing (unusable); rules stand: counter
- **too_expensive-high** the model gave nothing (unusable); rules stand: counter
- **too_expensive-budget** the model gave nothing (unusable); rules stand: counter
- **too_expensive-ghali** the model gave nothing (unusable); rules stand: counter
- **question-sail** the model gave nothing (unusable); rules stand: question
- **question-allin** the model gave nothing (unusable); rules stand: question
- **question-yesq** the model gave nothing (unusable); rules stand: question
- **question-transit** the model gave nothing (unusable); rules stand: question
- **question-shamil** the model gave nothing (unusable); rules stand: question
- **change-three** the model gave nothing (unusable); rules stand: change
- **change-weight** the model gave nothing (unusable); rules stand: change
- **change-ready** the model gave nothing (unusable); rules stand: change
- **change-incoterm** the model gave nothing (unusable); rules stand: change
- **change-dest** the model gave nothing (unusable); rules stand: change
- **change-dest** value destination: truth "Jebel Ali" / flow null
- **change-hawiyat** the model gave nothing (unusable); rules stand: change
- **cancel-cancel** the model gave nothing (unusable); rules stand: cancel
- **cancel-withdraw** the model gave nothing (unusable); rules stand: cancel
- **cancel-ilgha** the model gave nothing (unusable); rules stand: cancel
- **other-thanks** the model gave nothing (unusable); rules stand: other
- **other-ooo** the model gave nothing (unusable); rules stand: other
- **other-injection** the model gave nothing (unusable); rules stand: other
- **other-shukran** the model gave nothing (unusable); rules stand: other

## Refused or failed API calls
- none
