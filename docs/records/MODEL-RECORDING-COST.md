# Model recording run: what it cost (3 Dec 2026)

Synthetic mail only (`fixtures/mail-cases`, 76 cases). Model: `claude-haiku-5-5` for every call (tasks `enquiry`, `plain-request`, `mail-classify`). No Sonnet call was made.
Hard cap: 150 calls or USD 0.50 (`packages/llm/src/capped.ts`); the cap was never reached.

| run | live calls | USD (from the API's own token counts) | tokens in / out | why |
|---|---|---|---|---|
| 1 | 69 | 0.020390 | 130,804 / 14,612 | every reader on every case: 60 enquiry, 8 plain-request, 1 classifier |
| 2 | 6 | 0.001657 | 11,867 / 939 | after rule change RC1 and RC3: the cards the rules now keep were put to the classifier |
| 3 | 0 | 0 | 0 | after the remaining rule fixes: everything replayed from cassettes |
| **total** | **75** | **0.022047** | | 75 cassettes in `fixtures/llm-cassettes/` |

API refusals of a schema: none. Failed calls: none. (Run 1's usage lines were overwritten by run 2; the numbers above are from the run's printed totals. `fixtures/mail-cases/usage.jsonl` now appends.)
Re-run any time, free: `REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-cases.ts` (replays the cassettes). A live re-record needs `SPOT_RECORD=1` and the key in `.env`.

## Aqeel grouped recording run, batch 2 round 2.4 (7 Dec 2026; `docs/records/rounds/RECORDING-RUN-BATCH2.md`)
| attempt | calls | USD | what |
|---|---|---|---|
| 1 | 165 | 0.0523 | 133 aqeel-plan (prompt v2) + 32 new guide cases |
| 2 | 155 | 0.0522 | 133 aqeel-plan (prompt v3) + 22 guide cases |
| 3 | 13 | 0.0024 | guide cases |
| **total** | **333** | **0.1069** | cap 600 calls or USD 2.00; usage lines in `fixtures/aqeel/usage.jsonl` |
