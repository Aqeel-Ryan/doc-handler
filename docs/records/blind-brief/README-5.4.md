# Round 5.4: the two last blind sets (preparation)

Owner's order: last blind sets, each written by the permission-enforced blind-set writer and run once: 40 mails for the sorter (cargo-style enquiries included), 30 partner replies using the product's own mode names. A wrong money figure or a stop-short read as reaching is a hard stop.

## What each brief produces
| brief | writer's output (in `docs/records/blind-drafts/` only) | content |
|---|---|---|
| `sorter-40-final.md` | `sorter-40-final.json` | 40 English mails m01..m40, shape of the sort-heldout sets plus a `cargoFacts` truth; classes RFQ / POSSIBLE_RFQ / PARTNER_REPLY / ORDINARY, each at least 4; at least 10 cargo-style RFQs |
| `partner-30-final.md` | `partner-30-final.json` | 30 English replies pb-b01..pb-b30, shape of `fixtures/partner-blind/partner-blind-30.json` with lane modes AIR/FCL/LCL/FTL/LTL (each at least 4), `origin`/`destination` added, a truth with a three-way `coverage`; at least 6 stop-short and 4 not-stated |

## How the main session runs them (one at a time, never edited)
1. `pnpm exec tsx tools/dev/check-agent-permissions.ts` must print ok; `docs/records/blind-drafts/` must be empty.
2. Start the `blind-set-writer` subagent with a prompt naming only the brief and the output file. Nothing about the sorter or the reader.
3. Validate shape only (ids unique, counts, classes valid, no real names, no key). Do not edit a mail or a truth.
4. Sorter: move to `packages/intake/test/fixtures/sort-heldout/set-e.json` (the `cargoFacts` field is the truth for the cargo-facts check; the loader and the report script need `'e'` added, and the field allowed), run ONCE untouched, record in `docs/records/SORTER-HELDOUT.md`, pin, add to `evals/sorter.eval.ts`. Cargo facts: compare to the cargo-fit reader's output once, untouched.
5. Partner: move to `fixtures/partner-blind/partner-blind-30-final.json`. The `coverage` strings and `origin`/`destination` are new to the harness (earlier truths used `coverage {from,to,covers_to}` and `stopShort`): map them in the harness before the run, never in the file. The request text must be built the product's way (`We asked for: FTL 1 truck(s)` etc., from the lane keys), so a recording run (W6; state the call count and cost, pre-flight first, USD cap) is needed; run ONCE untouched, score with `tools/scripts/partner-fields.ts`.
6. Hard stops (the owner): a wrong money figure; a stop-short reply read as reaching. Everything else is listed (W10).
7. Delete both drafts from `docs/records/blind-drafts/` afterwards.
