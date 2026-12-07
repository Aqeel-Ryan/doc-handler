# Cargo blind-set recording run, 2026-12-07

The 30 synthetic blind mails (fixtures/cargo-blind/cargo-facts-blind-30.json), task enquiry, date line 2026-12-08, no sender: the request evals/cargo.eval.ts (cargo-facts-merged) replays.
Live calls: 30 answered, 0 refused/failed (cap 80, counting both); cost from the usage log USD 0.009056 (cap 0.05). Tokens: 4128 in, 13987 out.
Mails with a model reading: 30; without: 0. Facts stated (in the mails with a reading): 81; right (shown right, or put to a person with a right reading): 77; shown: 55 (0 wrong, must stay 0); to a person: 22.

| mail | model | facts shown | to a person | right |
|---|---|---|---|---|
| cb01 | read | 0 (0 wrong) | 0 | 0 |
| cb02 | read | 1 (0 wrong) | 0 | 1 |
| cb03 | read | 1 (0 wrong) | 0 | 1 |
| cb04 | read | 1 (0 wrong) | 0 | 1 |
| cb05 | read | 1 (0 wrong) | 0 | 1 |
| cb06 | read | 0 (0 wrong) | 0 | 0 |
| cb07 | read | 1 (0 wrong) | 1 | 2 |
| cb08 | read | 1 (0 wrong) | 1 | 2 |
| cb09 | read | 2 (0 wrong) | 0 | 2 |
| cb10 | read | 1 (0 wrong) | 1 | 2 |
| cb11 | read | 1 (0 wrong) | 1 | 2 |
| cb12 | read | 2 (0 wrong) | 0 | 2 |
| cb13 | read | 1 (0 wrong) | 1 | 2 |
| cb14 | read | 2 (0 wrong) | 0 | 2 |
| cb15 | read | 2 (0 wrong) | 1 | 3 |
| cb16 | read | 2 (0 wrong) | 1 | 3 |
| cb17 | read | 3 (0 wrong) | 1 | 4 |
| cb18 | read | 1 (0 wrong) | 1 | 2 |
| cb19 | read | 4 (0 wrong) | 0 | 4 |
| cb20 | read | 3 (0 wrong) | 0 | 3 |
| cb21 | read | 3 (0 wrong) | 1 | 4 |
| cb22 | read | 3 (0 wrong) | 1 | 4 |
| cb23 | read | 2 (0 wrong) | 2 | 4 |
| cb24 | read | 3 (0 wrong) | 1 | 4 |
| cb25 | read | 1 (0 wrong) | 2 | 3 |
| cb26 | read | 3 (0 wrong) | 0 | 3 |
| cb27 | read | 1 (0 wrong) | 3 | 4 |
| cb28 | read | 4 (0 wrong) | 1 | 5 |
| cb29 | read | 3 (0 wrong) | 0 | 3 |
| cb30 | read | 2 (0 wrong) | 2 | 4 |

## Misses and wrong facts
- **cb18** piece_weight: MISSED (expected {"value":200,"unit":"kg"})
- **cb18** temperature: MISSED (expected {"min":null,"max":null,"unit":null,"mode":"ambient"})
- **cb20** stackable: MISSED (expected false)
- **cb26** temperature: MISSED (expected {"min":null,"max":null,"unit":null,"mode":"ambient"})

## Refused or failed API calls
- none
