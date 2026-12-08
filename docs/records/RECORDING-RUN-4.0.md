# Recording run, round 4.0 (8 Dec 2026)

Money cap: this round's recordings count against the batch's grouped cap (USD 3.00, round 4.5): the order gives round 4.0 no cap of its own, and the owner was told so before any call. Call counts are stated for information only (W6, W10, owner 8 Dec).

## Stated before any call (free dry passes)
| what | calls | expected USD |
|---|---|---|
| shield re-keys (round 4.0 name shield): partner-quote 14 (fresh 6, held-out 2, blind 6), aqeel-answer 8, enquiry 1 (cb25), plain-request 1 (plain-6) | 24 | about 0.10 |
| shielded-versus-unshielded comparison again (`shield-compare.ts`, the shielded side of the cases the shield now changes) | up to 93 | about 0.67 |
| **total now** | **up to 117** | **about 0.77** |

**Not recorded in this round:** the second reading of an image (17 calls, about USD 0.41). Round 4.1 (decision 70) changes every image before it is sent (names blacked out), so every vision request is re-keyed by round 4.1; recording the second reading on the raw images now would be spent twice. It is recorded in round 4.1 on the blacked-out images; until then the new eval `vision-second-read` is pending (a new eval, not in the baseline: no score falls).

Pre-flight first (`tools/scripts/preflight.ts`); stop if refused.

## What was spent
Pre-flight OK (1 call, USD 0.000026). Re-keyed requests: partner fresh 6 (USD 0.048), held-out 2 (0.014), blind 6 (0.044), Aqeel 8 (0.001), cargo blind 1 (0.001), mail cases 1 (0.0004): **24 answered, USD 0.108**. Shield comparison: **93 answered, USD 0.524** (the unshielded side; the shielded side replays the recordings above). **Round 4.0 total: 118 calls, about USD 0.63**, 0 refused. Batch 4 spent so far: USD 0.63 (counted against the grouped USD 3.00 cap of round 4.5).

## Shielded against unshielded (`docs/records/SHIELD-COMPARE.md`)
About 2,800 fields compared on the cases the shield changes. Shielded worse on 11 fields in 4 cases: mail-classify fwd-no-details (label), mood en-reminder-previous (unhappy), partner ar-ftl (coverage not read), and **held-out ho-air-03 (8 fields)**. **No money figure is WRONG in either reading.** ho-air-03 is the one case whose money fields differ: shielded, the reader leaves the price to a person ("options": nothing taken, the currency, amount and total blank); unshielded it reads EUR 1,450 lump sum. Its shielded reading is unchanged since round 3.4 (the model returned 1.45 for 1,450 and the code's check refused the figure); the unshielded side was re-recorded today with the current prompt. Shielded better on 7 fields.

## W10 check (per case, against the last commit `544be0a`; `tools/scripts/eval-cases.ts`)
No case that passed before fails now. Gained: cargo-facts-product 18 facts (cb12, cb13, cb15, cb17, cb24, cb28), partner-quote-fresh fr-01. Not gained although the cargo gates now read it: cb25 (its three facts go to the person after its shielded re-recording). fr-17 (failed before too): no longer takes its own destination as the stop place (the first W3 review's fix); read "limited, no place", the safe direction.
