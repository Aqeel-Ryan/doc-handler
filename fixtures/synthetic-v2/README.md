---
type: reference
status: current
summary: "What the made-up extraction v2 fixtures are and how to regenerate them (pnpm fixtures:v2)."
aliases: ["Synthetic v2 fixtures"]
tags: [marsa/fixtures, marsa/extraction]
---
# Synthetic documents for the extraction v2 tests

Everything here is **made up**: companies (NOVA GEAR TRADING CO LTD, QATAR SAMPLE IMPORTS WLL), vessels (MSC AURORA, FEEDER ONE), numbers and containers (their check digits are computed, one is deliberately wrong). No real customer document is used.

- `stubs/*.json`: the model's expected response for each document, written by hand in `packages/module-consistency/test/v2/synthetic.ts` and dumped here. Tests run everything after the model against these (catalogue filtering, parsing, matching, totals, pairing, checks).
- `pages/*.png`: a plain rendering of each document.
- `scans/*-noisy.png`, `-skew.png`, `-blur.png`: the same pages with simulated scan noise, a 3.5 degree skew, and blur. For the image clean-up tests and for the later evaluation; nothing here calls an OCR or model service.

What the set contains: multi-line invoices (3 lines, 3 HS codes), a packing list in another order with no line numbers, a packing list whose lines do not add up and which disagrees with the invoice, a two-leg voyage with a transshipment (booking), three containers with a valid number each plus one bad check digit, a B/L with a wrong voyage, an arrival notice for the wrong vessel and port, and a packing list with an expected field missing (no invoice number).

Regenerate: `pnpm fixtures:v2`.
