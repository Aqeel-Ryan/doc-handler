---
type: guide
status: current
summary: "Which model reads what: one routing table (task, primary, escalation, triggers), per-field escalation, price defaults and overrides. No Opus in the live pipeline."
known-issues:
  - "Supplier-invoice scans: 10/190 misses on the parity gate and 6/152 in the routing eval (target 18/190), on SYNTHETIC scans. The six left are a container number read as the B/L number on a photo, three line descriptions, a supplier name and one reference on the lowest-resolution scan; none of this is measured on real scans"
  - "Per-task Haiku / Sonnet / routed evals exist for the document tasks only (classify, structure digital and scan, supplier-invoice scan, vision read). Mail sort, status mail, Alex tool choice and Build with Alex have their own Haiku evals but no Sonnet or routed run"
  - "HS suggestion, declaration draft and invoice-line match are in the table but have NO model call site yet (HS comes from the tariff database, the declaration pack is text and CSV, line matching is rules); the Sonnet primary applies the day one is built"
  - "The trigger arabic_handwriting is not detected (no classifier); it takes effect when a caller passes it. failed_check is now wired to the format validators and the same-value-in-two-fields check"
  - "The higher-resolution PDF read is built but not exercised by the synthetic corpus: its PDFs have a text layer and its scans are PNG files, so only the 2x enlargement of low-resolution images ran (5 of the 10 low-resolution scans kept the enlarged reading; path log of the recording run)"
  - "Thresholds and trigger rules are uncalibrated: synthetic. Calibrate on real scans (END-CHECKLIST F14)"
aliases: ["Model routing"]
tags: [marsa/extraction, marsa/ops]
---
# Model routing

`packages/platform/src/llm/routing.ts`, decision D-54. Every call site asks `primaryModel(task)`; extraction asks `planEscalation`.

| Task | Primary | Escalation | Triggers |
|---|---|---|---|
| classify, status-mail, alex-tool-choice, build-with-alex | Haiku 5.5 | none | none |
| mail-sort | Haiku 5.5 | Sonnet 5.5 | hard forwarded thread |
| structure-digital | Haiku 5.5 | none | none |
| structure-scan | Haiku 5.5 | Sonnet 5.5 | low confidence, failed check, noisy scan, OCR vs vision conflict, Arabic handwriting |
| vision-read | Haiku 5.5 | Sonnet 5.5 | low confidence, noisy scan, OCR vs vision conflict, Arabic handwriting |
| supplier-invoice-scan | Haiku 5.5 | Sonnet 5.5 | as structure-scan |
| invoice-line-match | Haiku 5.5 | Sonnet 5.5 | ambiguous match |
| hs-suggestion, declaration-draft | Sonnet 5.5 | none | none |
| partner-quote (existing) | Sonnet 5.5 | none | none |

**No Opus.** A route that resolves to an Opus model throws `RoutingConfigError` unless `LLM_ALLOW_OPUS=1` (an eval). The server-side refusal fallback to Opus that `claude.ts` used to add for Sonnet is removed: a refusal is `status: refused` and goes to a person.

**Per field, not per document.** (A scan's escalation now reads the page image; see Scan accuracy below.) After the first read and, for a scan, the vision cross-check, each critical field is checked for triggers (`extract/escalate.ts`). Only the fields with one are sent to the escalation model, through the existing second read (D-43): the stronger model must read the same normalised value and cite it verbatim, else the field stays held. `extracted_field.read_model` records the model the stored value rests on, `escalated_because` the triggers (migration 0092). A noisy page (`LayoutDoc.noisyPages`, from the OCR clean-up) only adds `noisy_scan` to a field that already has another trigger.

**What escalation does with the answer.** It agrees: the field is confirmed (confidence 0.96, as D-43). It disagrees and its value is verbatim in the blocks it cites and parses: **it replaces the first read's value, held for a person** (confidence capped at 0.9, the first read's value kept in the reasons), because a first read that is wrong can only be fixed this way (D-54 changes D-43 here: D-43 kept the first value on a disagreement). A critical single-value field the first read left empty on a scan is asked for by name (the completeness check, trigger `failed_check`); a value only the stronger model read is held for a person too. Nothing the stronger model alone read is ever auto-applied.

**Measured before the vision escalation (synthetic, uncalibrated):** [[docs/EVAL_REPORT]]. On the 12 supplier-invoice scans (152 values): Haiku only 133, Sonnet only 138, routed 134. Routing costs about 2x Haiku alone on scans ($0.0075 against $0.0018 per scan), Sonnet alone about 17x. **The 18/190 target is NOT met:** routing recovers 1 of the 19 misses of that run (the 18 of PARITY-EVAL plus one), Sonnet alone 5. What the rest are: text the OCR got wrong on the low-resolution scans (a stronger model reading the same OCR text cannot fix those), and a wrong value Haiku was *certain* about (a container number in the B/L field) that nothing flags. Both point at the next step, which is **not built**: send the page image, not the OCR text, to the stronger model for the fields a trigger names (a vision escalation), and a same-value-in-two-fields consistency check.

## Scan accuracy: validators, vision escalation, better OCR input (21 Nov 2026)

1. **Format validators** (`extract/validators.ts`; verified by unit tests). Per critical field: container (ISO 6346 shape, category letter and check digit), B/L and booking (length, characters, a digit, not one repeated character, **not a valid container number**), dates (parse, year 2000 to 2060), amounts (number, 3 decimals at most), weights and volumes (positive, inside a sanity bound), package counts, currency (a code one character from a common one, such as `USO`, fails; an unlisted code does not). A failure is the `failed_check` trigger, adds a `check failed:` reason and caps the field at 0.9 so it is never auto-applied, even if the stronger model confirms the same value. **The same value in two different fields** (a container number in the B/L field, a booking number copied into B/L) flags both. Checked again after escalation: a corrected value that passes is released. The bounds are **estimated**, wide on purpose, and say nothing about what may be shipped or priced; no customs rule or tariff is involved.
2. **Vision escalation** (`extract/vision-escalate.ts`). For a scan, the fields a trigger names go to the escalation model (Sonnet) as **images**: the full page for context, then an enlarged close-up of each field's region (rendered at about 290 dpi for a PDF), not the OCR text. It cannot be fooled by the OCR error a text reader is handed. Agreement confirms (0.96, unless a check still fails); a different value that parses replaces the first read and is **held for a person** (0.9 cap, the first read kept in the reasons, D-54); an unreadable or unparseable answer leaves the field held; a field the first read left empty is added, held, with no box. At most 20 fields per call, failed checks and vision disagreements first. If the images cannot be rendered or no recording exists, the text second read runs as before. Page images go to the model API: synthetic documents only until D-08 is closed.
3. **Better OCR input** (`ocr/image-ocr.ts`). Chosen **per page by mean OCR confidence**, like the clean-up, ties keeping the standard reading: a PDF page is also rendered at 3200 px on its long side, and an image with a long side under 1200 px is also enlarged 2x. Recordings made before this stay valid (the standard reading's cassette key is unchanged; in cassette mode a page with no alternative recording keeps its standard one). `OCR_MODE=record` now keeps what is recorded and records what is missing (`OCR_RERECORD=1` redoes it).

**Measured (SYNTHETIC ONLY, uncalibrated; [[docs/EVAL_REPORT]], [[docs/records/PARITY-EVAL]]):**

| | Before | After |
|---|---|---|
| Supplier-invoice scans, routing eval (152 values): Haiku only / Sonnet only / routed | 133 / 138 / 134 | 134 / 139 / **146** |
| Same, misses | 19 | **6** |
| Supplier invoices, parity gate (190 values, PDF and scans) | 172 (18 missed) | **180 (10 missed)** |
| Parity gate overall (480 values) | 449 (94%) | **466 (97%)** |
| Low-resolution scans, parity gate | 83% | **93%** |
| Routed cost per supplier-invoice scan | $0.0075 | $0.0174 (about 2.3x; Haiku alone $0.0018, Sonnet alone $0.0317) |

The 18/190 target is met on both measures (10/190 on the parity gate, 6/152 in the routing eval). Where the gain came from is not separated: the three changes shipped together and the eval was run on the same 50 files each time (the first escalation run, 142/152, exposed a 14-field cap that cut off the flagged fields and a missing check for a container number in the B/L field; both were fixed and the eval re-run: tuning on the corpus it is scored on, so read the final numbers as an upper bound for real scans).

**Overrides.** `LLM_ROUTING` (JSON, merged over the table) and the older per-task variables (`LLM_EXTRACT_MODEL`, `LLM_CLASSIFY_MODEL`, `LLM_VISION_MODEL`, `LLM_SORT_MODEL`, `LLM_STATUS_MODEL`, `LLM_ALEX_MODEL`, `LLM_QUOTE_MODEL`, `LLM_SECOND_READ_MODEL`). `LLM_SECOND_READ_MODEL` now sets the escalation of the scan tasks; unset, it is Sonnet. In cassette mode an escalation with no recording is skipped (the field stays held as before).

## Prices

USD per million tokens, **verified** against Anthropic's pricing page on 19 to 21 Nov 2026 (checked by the owner). Haiku 5.5: 0.10 in / 0.50 out for prompts up to 100,000 tokens, 0.50 / 2.50 above. Sonnet 5.5: 2 / 10. Batch API: half of both (`LLM_BATCH_DISCOUNT`, default 0.5). `LLM_PRICES` replaces the entry of any model it names (`{"claude-haiku-5-5":{"in":..,"out":..,"longIn":..,"longOut":..,"longAbove":100000,"currency":"USD"}}`), so a price change is an environment change. A model with no price has cost `null`.

## Batch API

`packages/platform/src/llm/batch.ts` (`runBatch`, `JsonReaderPort.readMany`): half price, results within a day, for work nobody is waiting on (re-scoring, scheduled reports, eval runs, backfills); never the live pipeline. It sits inside the LLM port, so it is refused with no usage sink installed, and each result's own tokens are recorded with `batch = true` at the batch price against its own company. **Wired today:** the mail-sorter eval (`LLM_BATCH=on LLM_MODE=record pnpm sorter:eval`). **Not yet switched over:** the other eval scripts, the backfill scripts and scheduled reports (reports are not model calls today); each uses `readMany` where it builds its tasks up front. The batch path is tested with a fake client (poll until ended, per-tenant records, errored items, replay of what is recorded); it has **not been run against the live API** (unverified).

## Ops dashboard and cost alert

Operator console, **Model cost** (`/operator/llm-cost`, `GET /operator/llm-cost?days=30`): per company, task and model from `llm_usage`, and per request (the billing meter's counted requests). A call with no price is shown as unpriced, never as zero, and currencies are never added together. **Alert:** set `LLM_COST_CEILING_PER_REQUEST` (in the price currency); the screen marks every company over it, and the worker (hourly, `LLM_COST_CHECK_SECONDS`) logs it and writes one `llm_cost.over_ceiling` row per company per day to the operator audit trail. Unset: no alert. **Delivery:** the alert is also sent to the operator by email (`OPERATOR_ALERT_EMAIL`, through the notice mailer) and Telegram (`OPERATOR_ALERT_TELEGRAM_CHAT`, the operator's own chat, through the Telegram adapter): once a day per company, retried hourly until one channel accepts it, every attempt an `llm_cost.alert_delivery` audit row. The addresses come from server configuration only, never from data. A channel that is not set is skipped and the row says so; with neither set the alert is a log line and an audit row (END-CHECKLIST F14).
