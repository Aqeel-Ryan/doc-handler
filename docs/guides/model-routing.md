---
type: guide
status: current
summary: "Which model reads what: one routing table (task, primary, escalation, triggers), per-field escalation, price defaults and overrides. No Opus in the live pipeline."
known-issues:
  - "HS suggestion, declaration draft and invoice-line match are in the table but have NO model call site yet (HS comes from the tariff database, the declaration pack is text and CSV, line matching is rules); the Sonnet primary applies the day one is built"
  - "Triggers failed_check (candidate-level) and arabic_handwriting are not detected: the first runs later as verifiers on stored rows, the second has no classifier. They take effect when a caller passes them"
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

**Per field, not per document.** After the first read and, for a scan, the vision cross-check, each critical field is checked for triggers (`extract/escalate.ts`). Only the fields with one are sent to the escalation model, through the existing second read (D-43): the stronger model must read the same normalised value and cite it verbatim, else the field stays held. `extracted_field.read_model` records the model the stored value rests on, `escalated_because` the triggers (migration 0092). A noisy page (`LayoutDoc.noisyPages`, from the OCR clean-up) only adds `noisy_scan` to a field that already has another trigger.

**Overrides.** `LLM_ROUTING` (JSON, merged over the table) and the older per-task variables (`LLM_EXTRACT_MODEL`, `LLM_CLASSIFY_MODEL`, `LLM_VISION_MODEL`, `LLM_SORT_MODEL`, `LLM_STATUS_MODEL`, `LLM_ALEX_MODEL`, `LLM_QUOTE_MODEL`, `LLM_SECOND_READ_MODEL`). `LLM_SECOND_READ_MODEL` now sets the escalation of the scan tasks; unset, it is Sonnet. In cassette mode an escalation with no recording is skipped (the field stays held as before).

## Prices

USD per million tokens, from Anthropic's pricing page as given by the owner on 19 to 21 Nov 2026 (not re-checked against the page by me: **unverified by me**). Haiku 5.5: 0.10 in / 0.50 out for prompts up to 100,000 tokens, 0.50 / 2.50 above. Sonnet 5.5: 2 / 10. Batch API: half of both (`LLM_BATCH_DISCOUNT`, default 0.5). `LLM_PRICES` replaces the entry of any model it names (`{"claude-haiku-5-5":{"in":..,"out":..,"longIn":..,"longOut":..,"longAbove":100000,"currency":"USD"}}`), so a price change is an environment change. A model with no price has cost `null`.
