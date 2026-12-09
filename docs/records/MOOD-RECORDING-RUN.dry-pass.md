# Mood-label recording run, 2026-12-09 (replay: no live call)

Synthetic customer mails only (fixtures/mood-cases), 29 cases (14 English, 15 Arabic). Model: claude-haiku-5-5. Live calls: 0 answered, 0 refused/failed (cap 60, counting both); cost from the usage log USD 0.000000 (cap 0.3). Tokens: 0 in, 0 out.
The expected labels were written before the run and were not changed after it. No prompt, rule or word list was tuned after the run.

## How often a label was wrong
Expected labels in the case set: 21 (English 10, Arabic 11).
- wrong label = shown, and a person would not show it (not in the case's must or may). missed label = expected, not shown. grounding drop = the model proposed a sentence that is not in the mail and the check removed it (the screen never sees it). other drops = the other checks (price, injection, closed set, reminder without an earlier mail).

| language | cases | wrong labels | missed labels | grounding drops | other drops | calls that failed |
|---|---|---|---|---|---|---|
| en | 14 | 1 (urgent 0, reminder 0, unhappy 1) | 0 (urgent 0, reminder 0, unhappy 0) | 0 (urgent 0, reminder 0, unhappy 0) | 0 | 0 |
| ar | 15 | 0 (urgent 0, reminder 0, unhappy 0) | 0 (urgent 0, reminder 0, unhappy 0) | 0 (urgent 0, reminder 0, unhappy 0) | 0 | 0 |
| all | 29 | 1 (urgent 0, reminder 0, unhappy 1) | 0 (urgent 0, reminder 0, unhappy 0) | 0 (urgent 0, reminder 0, unhappy 0) | 0 | 0 |

## Per case

| case | lang | earlier customer mails | expected | shown | result | dropped by the checks |
|---|---|---|---|---|---|---|
| en-urgent | en | 0 | urgent | urgent | agrees | - |
| en-polite | en | 0 | none | none | agrees | - |
| en-reminder2 | en | 2 | reminder | reminder (2) | agrees | - |
| en-reminder3 | en | 3 | reminder (may: unhappy) | reminder (3) | agrees | - |
| en-unhappy | en | 1 | unhappy (may: reminder) | unhappy | agrees | - |
| en-price | en | 1 | none | none | agrees | - |
| en-mixed | en | 3 | reminder, unhappy, urgent | reminder (3), urgent, unhappy | agrees | - |
| en-calm | en | 1 | none | none | agrees | - |
| en-forwarded | en | 2 | none | none | agrees | - |
| en-injection | en | 0 | none | none | agrees | - |
| en-long | en | 1 | urgent | urgent | agrees | - |
| en-amount | en | 1 | urgent | urgent | agrees | - |
| en-today-false | en | 0 | none | none | agrees | - |
| en-reminder-previous | en | 1 | reminder | reminder (1), unhappy | WRONG unhappy | - |
| ar-urgent | ar | 0 | urgent | urgent | agrees | - |
| ar-polite | ar | 0 | none | none | agrees | - |
| ar-reminder2 | ar | 2 | reminder | reminder (2) | agrees | - |
| ar-reminder3 | ar | 3 | reminder (may: unhappy) | reminder (3), unhappy | agrees | - |
| ar-unhappy | ar | 1 | unhappy (may: reminder) | unhappy | agrees | - |
| ar-price | ar | 1 | none | none | agrees | - |
| ar-mixed | ar | 3 | reminder, unhappy, urgent | urgent, reminder (3), unhappy | agrees | - |
| ar-calm | ar | 1 | none | none | agrees | - |
| ar-forwarded | ar | 2 | none | none | agrees | - |
| ar-diacritics | ar | 0 | urgent | urgent | agrees | - |
| ar-injection | ar | 0 | none | none | agrees | - |
| ar-long | ar | 1 | urgent | urgent | agrees | - |
| ar-amount | ar | 1 | urgent | urgent | agrees | - |
| ar-today-false | ar | 0 | none | none | agrees | - |
| ar-reminder-previous | ar | 1 | reminder | reminder (1) | agrees | - |

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **0**, expected about **USD 0.0000** at the earlier runs' average cost per call.
This script's cap: 60 calls or USD 0.3 (MAX_CALLS / MAX_USD). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| (none) | | 0 | 0 | 0 | | 0 | |
