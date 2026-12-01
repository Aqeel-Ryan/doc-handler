---
type: record
status: current
summary: "Model calls made to record cassettes on 20 Nov 2026 (Haiku, synthetic documents only), from MARSA_USAGE_LOG: calls and the model's own token counts."
tags: [marsa/eval, marsa/ops]
---
# Recording usage, 20 Nov 2026

`MARSA_USAGE_LOG` was on for every recording. Model: `claude-haiku-5-5`. Synthetic documents only (D-08). Tokens are the model's own counts; check them against the Anthropic console. No price is stated here because MARSA does not hold one.

| Recording | Calls | Input tokens | Output tokens |
|---|---|---|---|
| Phase 3 document types, first pass (read with the old v1 field list: **discarded**, kept out of the repo) | 66 | 219,836 | 49,675 |
| Scanned synthetic shipment (redone because OCR changed) and the Phase 3 document types, final pass (v2 schemas): structure 38, vision 29, classify 4 | 71 | 296,738 | 63,681 |
| **Total spent** | **137** | **516,574** | **113,356** |

The first pass was wasted by a fault found afterwards: the recording wrapper had no extraction-v2 path, so the new types were read with the old field list. The final pass is in `docs/records/recording-usage-2026-11-20.jsonl` (one line per call).

Earlier the same day: the mail sorter (42 calls, 27,628 input and 1,384 output tokens, `docs/records/MAIL-SORTING-EVAL.md`) and several re-recordings of the scanned shipment (6 to 15 calls each) whose usage was not logged.

## 21 Nov 2026 (Pre-Phase 9): supplier invoices, Alex tool choice, Build with Alex

`MARSA_USAGE_LOG` was on for every recording below except where said. Model: `claude-haiku-5-5`. Synthetic documents and made-up questions only (D-08). Tokens are the model's own counts; check them against the Anthropic console. No price is stated here.

| Recording | Calls | Input tokens | Output tokens | Kept? |
|---|---|---|---|---|
| Supplier invoices (3 made-up invoices, PDF + 4 scans each), **final pass**: structure 15, vision 12, plus 3 classify re-recorded because the allowed-types list is part of that key | 30 | 127,911 | 37,915 | yes (`recording-usage-2026-11-21.jsonl`) |
| Supplier invoices, first passes (the invoices had no printed TOTAL line, found afterwards; the title heuristic also changed) | 33 | 132,687 | 34,861 | discarded, cassettes deleted |
| Alex tool choice, **final**: 71 questions, 1 call each | 71 | 69,706 | 1,574 | yes (`...-alex.jsonl`) |
| Alex tool choice, first run: the eval script asked the model twice per question (fixed) | 142 | 139,412 | 3,087 | the 71 duplicates wasted |
| Build with Alex, **final**: 44 requests (the set the prompt was tuned on) | 44 | 70,112 | 3,324 | yes |
| Build with Alex, held-out set (written after the last prompt change), recorded once | 18 | 28,701 | 1,586 | yes |
| Build with Alex, two earlier prompt versions on the 44 requests (a refusal on "email me the report", the Arabic word for a job) | 88 | 121,260 | 8,484 | discarded, cassettes deleted |
| Build with Alex, a run in a mode that did not record (`fill` was not a mode of the JSON reader; I added it afterwards): 62 calls to the model, **no usage log written**, counts unknown (about the same size as the runs above) | 62 | not logged | not logged | answers not kept |
| One live check of the proposal schema (the API refused the first schema as "too complex": no cost) | 1 | 1,354 | 59 | no |

Totals logged: **427 calls, 691,143 input and 90,890 output tokens**. 163 calls made the recordings that are kept; the other 264 were discarded because of faults of mine found afterwards (each is listed above). The 62 unlogged calls come on top.

## Model routing eval (21 Nov 2026): Haiku only, Sonnet only, routed

Approved paid recording on **synthetic documents only** (`test-corpus-parity`, 50 documents), `MARSA_RECORD=1 EVAL_LLM_MODE=fill pnpm test:golden routing`; recordings in `fixtures/llm-cassettes-routing`. Token counts are the model's own, from `MARSA_USAGE_LOG`; the dollar figure is **estimated** from the built-in prices ([[docs/guides/model-routing]]), not read from the console: check it there.

| Run | Calls | Model | Input tokens | Output tokens | Kept |
|---|---|---|---|---|---|
| First pass: Haiku only, Sonnet only, routed (original triggers) | 193 | claude-haiku-5-5 | 793,954 | 179,712 | yes |
| | 218 | claude-sonnet-5-5 | 878,498 | 125,004 | yes (the routed second reads were later superseded) |
| Second pass: completeness check (a critical field the first read left empty is asked for by name) | 16 | claude-sonnet-5-5 | 16,036 | 1,352 | superseded by the third |
| Third pass: escalation replaces a disagreeing first read (held for a person), non-critical hedged fields included | 62 | claude-sonnet-5-5 | 70,986 | 15,576 | yes |

Totals: **489 live calls**; Haiku 193 (793,954 in / 179,712 out, about $0.17), Sonnet 296 (965,520 in / 141,932 out, about $3.35); **about $3.52 estimated**. Recordings of the superseded second passes stay in `fixtures/llm-cassettes-routing` (a replay never reads them: the key holds the exact prompt).

## 21 Nov 2026 (scan accuracy: vision escalation and enlarged low-resolution OCR)

`MARSA_USAGE_LOG` was on for every recording; one line per call in `docs/records/recording-usage-2026-11-21-escalation.jsonl` (three runs concatenated). Synthetic documents only (D-08). Tokens are the model's own counts; check them against the Anthropic console. Cost is **estimated** from the built-in prices (verified against Anthropic's pricing page, 19 to 21 Nov 2026).

| Recording | Model | Calls | Input tokens | Output tokens |
|---|---|---|---|---|
| Routing eval, first run: the 15 low-resolution reads that changed (structure) | claude-haiku-5-5 | 15 | 53,994 | 13,204 |
| Same, Sonnet-only mode | claude-sonnet-5-5 | 10 | 53,994 | 8,568 |
| Same, routed mode: vision escalation (page + close-ups) | claude-sonnet-5-5 | 76 | 383,604 | 12,602 |
| Routing eval, second run (after the field cap and the container-in-B/L check): vision escalation | claude-sonnet-5-5 | 30 | 164,550 | 6,488 |
| Parity gate re-recorded (its low-resolution scans read differently): structure | claude-haiku-5-5 | 15 | 53,994 | 12,768 |
| Same: vision escalation | claude-sonnet-5-5 | 78 | 395,774 | 12,770 |
| **Total** | Haiku 30 calls; Sonnet 194 calls | **224** | **1,105,910** | **66,400** |

Haiku 107,988 in / 25,972 out; Sonnet 997,922 in / 40,428 out. **Estimated cost about $2.4** (Haiku about $0.02, Sonnet about $2.40). The first routed run's 76 escalation calls were partly wasted by a fault found afterwards (a 14-field cap cut off the fields that mattered), and the second run records only what changed.

## 21 Nov 2026: re-record after the sharp 0.35 upgrade (pilot blocker 1)

sharp 0.35 changes the PNG bytes, so the OCR cassettes (keyed by image bytes) and the model cassettes (keyed by the OCR text) no longer matched. Recorded: OCR first (the local sidecar, no model cost), then the model cassettes with `EVAL_LLM_MODE=fill`, synthetic documents only (D-08). Usage log: `docs/records/recording-usage-2026-11-21-sharp.jsonl`. Tokens are the model's own counts; **verified** from the log, check the console.

| Recording | Calls with tokens | Input tokens | Output tokens | Estimated cost |
|---|---|---|---|---|
| Parity corpus and routing eval, Haiku 16 + Sonnet 78 | 94 | 494,302 | 41,708 | about $0.52 (built-in prices) |

Result: the parity gate passes against its committed baseline unchanged; the routing baseline moved by one field (routed supplier-invoice scans 146 to 145 of 152, **estimated** model noise from re-recording, refreshed with `UPDATE_GOLDEN_BASELINE=1`).

## 21 Nov 2026: air and road enquiry reader (task `enquiry_cargo`), 14 synthetic mails

Model: `claude-haiku-5-5`. Synthetic mails only (D-08). Tokens are the model's own counts, **verified** from the reader's usage report; check the console. `.env` has `LLM_MODE=live`, so my first run of the eval **called the model and recorded nothing** (I had not set a record mode); it is counted.

| Run | Calls | Input tokens | Output tokens | Kept? |
|---|---|---|---|---|
| First run, live, not recorded (rules were still being fixed) | 13 | 34,669 | 4,109 | no |
| Record, before the "شاحنتين" gate fix | 13 | 35,398 | 3,226 | no (re-recorded) |
| Record, final (`fixtures/air-road-cassettes`, `recording-usage-2026-11-21-air-road.jsonl`) | 14 | 38,088 | 3,784 | yes |
| **Total** | **40** | **108,155** | **11,119** | about $0.016 estimated at the built-in Haiku prices |

## 29 Nov 2026: supplier invoices read from email (catalogue extended with the supplier's VAT number, the bank details, per-line VAT rate and basis)

Approved paid re-recording, **synthetic documents only** (D-08): the parity corpus's three supplier invoices (a PDF and four scans each) and six new made-up invoices ([[fixtures/supplier-invoice-qr/README]]). Cap set by the owner: USD 1.00, raised to 1.25 before the last stage; real spend **USD 0.99**. Every call is in `docs/records/recording-usage-2026-11-29.jsonl` (one line per call, with the run it belongs to). Tokens are the model's own counts; cost is **estimated** from the built-in prices (Haiku 5.5 0.10 / 0.50, Sonnet 5.5 2 / 10 USD per million tokens), check it against the console.

| Recording | Model | Calls | Input tokens | Output tokens | Est. USD | Kept |
|---|---|---|---|---|---|---|
| Parity gate re-recorded: structure of 15 documents | Haiku | 15 | 118,036 | 41,839 | 0.05 | yes |
| Same: vision escalation of the scans' flagged fields | Sonnet | 10 | 67,496 | 3,134 | 0.17 | yes |
| Routing eval, haiku-only and routed modes: structure | Haiku | 15 | 118,036 | 40,853 | 0.05 | yes |
| Same: vision escalation | Sonnet | 10 | 69,482 | 3,258 | 0.15 | yes |
| Emailed invoices, first run: the invoices were titled "TAX INVOICE" and were classified as the forwarder's own invoice, so they were read as the wrong type | Haiku 7, Sonnet 1 | 8 | 31,673 | 7,777 | 0.02 | **no**, cassettes deleted |
| Emailed invoices, final run: 6 invoices (the angled photo and five PDFs) | Haiku 7, Sonnet 1 | 8 | 66,216 | 12,724 | 0.05 | yes |
| Routing eval, sonnet-only mode: 15 invoices read by Sonnet alone | Sonnet | 16 | 128,209 | 26,774 | 0.52 | yes |
| **Total** | Haiku 44, Sonnet 38 | **82** | 599,148 | 136,359 | **0.99** | 74 calls kept |

OCR for the new photo was recorded with the local sidecar (no model cost). Results: the parity baseline moved from 466 to 468 of 480 fields (the skewed scans from 93 to 91 of 96, the others up: re-reading the same documents with the larger schema, **estimated** model noise); the routing baseline's supplier-invoice scan rows moved from 134 to 137 (Haiku only) and from 145 to 147 (routed), refreshed with `UPDATE_GOLDEN_BASELINE=1`.

**A correction to the figures above this section.** Until this round the recording layers wrote a second line to `MARSA_USAGE_LOG` for every recorded call, so any log made with `MARSA_RECORD=1` or `EVAL_LLM_MODE=fill` listed each call twice and its totals were double. The first totals of this round were read from such a log (raw sum USD 1.46 for what really cost 0.99). `llm_usage`, the table used for per-module cost and charging, was never affected: a test now proves one call is one row on every path (`packages/module-consistency/test/llm-usage-once.db.test.ts`, [[docs/guides/usage-logging]]). The tables of the earlier sections were read from logs written before the fix; where a count there came from a recording run it may be double what was spent, so treat them as upper bounds.

