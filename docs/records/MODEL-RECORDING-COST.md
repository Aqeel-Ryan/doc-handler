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

## Text PDFs, FIRST FORM (replaced; see the second form below): tokens and cost per page, today's text against the rebuilt table text against an image page (9 Dec 2026, round 5.1b)

Measured on the 15 synthetic rate sheets (17 pages) with `packages/filetext/src/pdf-plan.ts`; the repo has no tokenizer, so text is estimated at 4 characters a token (the estimate used for the earlier cost notes) and an image page at the API's own rule (long edge capped at 1,568 px: an A4 page is about 1,568 x 1,109 px, about 2,300 tokens). Input price of `claude-sonnet-5-5` (the vision reader's model): USD 2 per million tokens; its output USD 10 per million (the answer, about the same whatever the input).

| a PDF page of a rate table, sent as | input tokens a page | input USD a page |
|---|---|---|
| today's text (each printed line, pieces joined by three spaces) | about 257 | 0.0005 |
| the rebuilt table text (row names on every line, each figure with its headers) | about 405 (1.58 times today's) | 0.0008 |
| an image (rendered page, through the black-out path, the placeholder in the box) | about 2,300 | 0.0046 |

- The rebuilt text costs about 150 tokens more a page than today's text (the headers are written beside every figure): about USD 0.0003 a page. An image page costs about 5.7 times the rebuilt text and also takes the local reading step (about 7 s of server time a page).
- 13 of the 17 pages are rebuilt, 4 go as images (rotated headers: rs05, rs09; a table continued without its header: rs04 page 2; a merged name tied to its rows only by a tie: rs07), so a sheet's input tokens go up by about 13 x 150 + 4 x (2,300 - 257) = about 10,100 for the 15 sheets (about USD 0.02 in all) against sending every page as an image: 17 x 2,300 = 39,100 tokens.
- The output of a call (the transcribed cells) is the larger part of a call's cost (USD 0.0219 a call on average for the earlier image reads, mostly output): the choice of input changes a call by less than a cent.
- The same numbers once the paid check has run (`docs/records/RATE-SHEET-READ-CHECK.md`, the usage log's own token counts) replace the estimates `[unverified until that run]`.

### Second form, after the first paid check (9 Dec 2026, round 5.1b; owner's choice: option A, one form per PDF, leaf-only figure tags)

The first paid check (USD 1.9439, 81 calls) showed the rebuilt text replacing the plain text read worse than the plain text on three sheets. The form now sent for a page whose table is rebuilt with confidence is **today's plain text, then the addendum** (the rebuilt lines, each figure with its own column header, the group headers once in a legend line). A PDF with any page that needs an image is sent with every page as an image.

| a PDF page of a rate table, sent as | input tokens a page | input USD a page (Sonnet 5.5, USD 2 per million) |
|---|---|---|
| today's plain text | about 259 | 0.0005 |
| today's plain text + the addendum (the form sent now for a rebuilt page) | about 469 (1.81 times) | 0.0009 |
| an image (rendered page, black-out path) | about 2,300 | 0.0046 |

Over the 15 sheets (17 pages): 12 pages go as plain text + addendum (about 210 tokens more each than today's text: about 2,500 tokens, about USD 0.005 in all), 5 pages go as images (the 3 pages of rs05, rs07 and rs09 that cannot be rebuilt, and both pages of rs04 by the one-form rule: 5 x about 2,040 more than text: about 10,200 tokens, about USD 0.02). Estimates (4 characters a token; an image page by the API's rule); the usage log of the second paid check replaces them `[unverified until then]`.

**Real costs of the paid checks** (`docs/records/RECORDING-RUN-5.1b.md`, from the runs' usage cost): first check 81 calls USD 1.944 (USD 0.0240 a call); second 23 calls USD 0.549 (USD 0.0239 a call); third (the unseen set, 8 lanes, two ways) 16 calls USD 0.304 (USD 0.0190 a call). The per-call token counts were not kept (the harness sums cost only), so the token figures in both sections are estimates and stay labelled so (REVIEW-LATER 5.1b).
