---
type: record
status: current
summary: "28 Oct 2026 playground test of TypeSafe System One (Jev) for document classification; recommends not adopting it yet."
aliases: ["Jev evaluation"]
tags: [marsa/eval]
---
# TypeSafe System One (Jev) evaluation

Status: first-pass playground benchmark, 2026-10-28. Classification only. Nothing is wired into the app.

Sources: https://docs.typesafe.ai/concepts/system-one, https://docs.typesafe.ai/primitives/box. Model tested: `jev-1.14.0` in the TypeSafe playground.

## Question

Can System One replace the LLM calls in the document pipeline?

## What the LLM does today

Three narrow jobs behind `LlmProvider` / `VisionReader` (`packages/kernel/src/ports.ts`, adapters in `packages/platform/src/llm/`):

| Job | Where | What it does |
|---|---|---|
| Classification | `claude.ts` `classify`, called from `extract/classify.ts` | Picks the document type from the closed list of 15, ranks up to 3 candidates, returns verbatim cue phrases |
| Field extraction | `claude.ts` `structure` | Copies each catalogue field verbatim from OCR text and cites block ids |
| Vision cross-check | `claude-vision.ts` | Second read of scanned page images for critical fields; compared and discarded |

Guardrails: strict JSON Schema and Zod validation (generated from `kernel/src/fields.ts`), one repair attempt then human, grounding checks in code, a content-hash cache, and cassette mode in CI. Values are typed afterwards by deterministic code (`kernel/src/normalise`, `verify.ts`). Reconciliation is rule-based.

## What System One is (from the docs)

- Fast model family that returns typed answers with probabilities. It does not write text, code or explanations.
- Primitives: `choice`, `score`, `noul` (yes/no), `box` (locate in an image).
- Text-only input, except Box, which needs an image.
- Box is labelled "Dreamer-ready": send header `TypeSafe-Danger-Zone-Images: true`; format, limits and accuracy may change between releases.
- Box facts: one box per question, edges as 0 to 1 fractions, a `confidence`, no "not found" answer (pair it with a `noul`), no threshold guidance.
- Not stated: pricing, hosting or residency, size limits.

## Fit against the current jobs

| Job | Replaceable? | Why |
|---|---|---|
| Classification | Probably | It is a closed-set `choice`, and Jev returns a probability per option |
| Field extraction | No | Jev cannot produce free-form verbatim strings or cite blocks |
| Vision cross-check | Partly, differently | `box` can locate a field on the page image; the value would then come from the OCR blocks overlapping the box (see below) |

If adopted it is another `LlmProvider` implementation of `classify` only. The interface would need splitting or per-method routing, since `structure` stays on a general model. This keeps to the provider-neutral rule (see the `marsa-standalone-product` memory).

## Benchmark: classification

One `choice` question, `document_type`, with the 15 `DocType` values plus `none`, each with a one-line description. Hand-written states (the first page as `{"lines":[...]}`). 18 states, run in the playground.

| States | Intent | Result |
|---|---|---|
| 1 to 10 | Clean states with the usual cues (invoice, draft B/L, final B/L, shipping instruction, booking confirmation, forwarder invoice, arrival notice, delivery order, packing list, off-topic email) | 10/10 correct, probability 1.0 each. `none` correctly won the email |
| 11 | B/L with no title or stamp | `draft_bill_of_lading` 0.41, `shipping_instruction` 0.39, `none` 0.16, final 0.03. Correctly uncertain |
| 12 | OCR-noise title (`C0MMERC1AL INV0ICE`) | `commercial_invoice` 0.98 |
| 13 | Forwarder invoice that mentions the cargo | `forwarder_invoice` 1.0 |
| 14 | Arrival notice that mentions a delivery order | `arrival_notice` 1.0 |
| 15 | VGM with almost no text | `vgm_declaration` 1.0 |
| 16 | Customs declaration | `customs_declaration` 1.0 |
| 17 | Mixed email, invoice plus packing list (ideal: `none` or low) | `packing_list` 0.53, invoice 0.27, `none` 0.20. Low, so uncertain |
| 18 | Arabic commercial invoice | `commercial_invoice` 0.97 |

Totals: 16 correct and confident (0.97 or above); 2 deliberately ambiguous and low (0.41, 0.53); 0 confident wrong. Latency 26 to 53 ms per call (one 155 ms outlier, likely warm-up). About 1,000 to 1,140 input tokens, mostly the fixed criteria block.

`classify.ts` already routes anything below `CLASSIFY_THRESHOLD = 0.8` to triage. That would catch both ambiguous states and pass every correct one.

## What this does not show

- The states are hand-written, in our wording, with strong cues. Real scans lose titles and have reading-order errors.
- n = 18. No confident wrong answer was seen, so calibration at 0.97 is unproven. A larger set may find a confident miss.
- Multi-page documents, unseen carriers and non-English documents beyond one Arabic invoice were not tested.
- Jev gives no `cues` (verbatim phrases). `SubtypeChoice.tsx` shows draft and final cues, and `classify.ts` uses cues in the B/L member heuristics. Those come partly from regex and would remain, but the model-supplied cues would go.
- State 11 suggests a two-step question for the B/L family: ask the family first, then draft or final. That matches the family-then-member rule (D-25). Not tested.

## Box as a locator (idea, untested)

Box returns a region of an image, not text. Use:

1. Ask Box for a critical field on the page image, paired with a `noul` presence check.
2. Take the OCR blocks (`LayoutBlock.bbox`) overlapping the returned box and use their text as the value.

The value is then verbatim by construction. It could serve as an independent check against the value the extraction model cited, in place of the Claude vision read, and Jev would never produce a value of its own.

Risks: one question per field per page; one box per answer; unstable preview; images leave the machine (D-08 residency applies, as for the current vision call); fractional boxes need a tolerance rule against block bboxes.

## Recommendation

Do not adopt yet; it has earned a real benchmark.

1. Run the 40 to 50 real first pages from `fixtures/ocr-cassettes` and `fixtures/corpora/argus` as Jev states, with golden labels from `fixtures/golden/argus.expected.json`, and compare with the Claude classifier on the same pages.
2. Add the two-step B/L family question and re-test state 11.
3. Test Box on one scanned page: B/L number, container number, gross weight, consignee, vessel, plus a deliberate miss (`noul` for a VGM declaration that is not on the page). Score hits by eye, check tightness, and look at whether `confidence` separates hits from misses.
4. If 1 holds, spike a `classify`-only adapter behind `LlmProvider`. Keep extraction and the vision check on a general model.
5. Confirm pricing, hosting and residency with TypeSafe before any real data is sent.

## Playground syntax used

```json
{
  "document_type": {
    "type": "choice",
    "instructions": "Which kind of freight or trade document is this? Judge from the title, form labels, stamps and who issued it. If it is none of the listed types, choose none.",
    "criteria": { "<doc_type>": "<one-line description>", "none": "None of the above." }
  }
}
```

Box plus presence check, per field:

```json
{
  "bl_number_box": { "type": "box", "instructions": "the bill of lading number in `page`" },
  "bl_number_present": { "type": "noul", "instructions": "Is a bill of lading number printed in `page`?", "criteria": { "true": "A B/L number is visible", "false": "No B/L number is visible" } }
}
```
