# Cargo blind-set recording run, 2026-12-09 (DRY PASS: replay only, no live call)

The 30 synthetic blind mails (fixtures/cargo-blind/cargo-facts-blind-30.json), task enquiry, date line 2026-12-08, no sender: the request evals/cargo.eval.ts (cargo-facts-merged) replays.
Live calls: 0 answered, 0 refused/failed (cap 40, counting both); cost from the usage log USD 0.000000 (cap 0.1). Tokens: 0 in, 0 out.
Mails with a model reading: 0; without: 30. Facts stated (in the mails with a reading): 0; right (shown right, or put to a person with a right reading): 0; shown: 0 (0 wrong, must stay 0); to a person: 0.

| mail | model | facts shown | to a person | right |
|---|---|---|---|---|
| cb01 | no cassette | - | - | - |
| cb02 | no cassette | - | - | - |
| cb03 | no cassette | - | - | - |
| cb04 | no cassette | - | - | - |
| cb05 | no cassette | - | - | - |
| cb06 | no cassette | - | - | - |
| cb07 | no cassette | - | - | - |
| cb08 | no cassette | - | - | - |
| cb09 | no cassette | - | - | - |
| cb10 | no cassette | - | - | - |
| cb11 | no cassette | - | - | - |
| cb12 | no cassette | - | - | - |
| cb13 | no cassette | - | - | - |
| cb14 | no cassette | - | - | - |
| cb15 | no cassette | - | - | - |
| cb16 | no cassette | - | - | - |
| cb17 | no cassette | - | - | - |
| cb18 | no cassette | - | - | - |
| cb19 | no cassette | - | - | - |
| cb20 | no cassette | - | - | - |
| cb21 | no cassette | - | - | - |
| cb22 | no cassette | - | - | - |
| cb23 | no cassette | - | - | - |
| cb24 | no cassette | - | - | - |
| cb25 | no cassette | - | - | - |
| cb26 | no cassette | - | - | - |
| cb27 | no cassette | - | - | - |
| cb28 | no cassette | - | - | - |
| cb29 | no cassette | - | - | - |
| cb30 | no cassette | - | - | - |

## Misses and wrong facts
- none

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **30**, expected about **USD 0.0077** at the earlier runs' average cost per call.
This script's cap: 40 calls or USD 0.1 (MAX_CALLS / MAX_USD). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| enquiry | claude-haiku-5-5 | 30 | 30 | 1 | 0.000256 | 0.0077 | 410 earlier calls (usage logs) |
