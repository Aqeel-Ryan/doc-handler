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
