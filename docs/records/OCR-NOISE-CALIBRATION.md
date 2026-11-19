---
type: record
status: current
summary: "SYNTHETIC ONLY. Noise level of made-up pages by condition, and where NOISY_ABOVE sits between pages that need no smoothing and pages that do."
tags: [marsa/ocr, marsa/eval]
---
# Calibrating NOISY_ABOVE (synthetic only)

> [!warning] SYNTHETIC ONLY: made-up pages with simulated damage. The real-scan evaluation ([[docs/END-CHECKLIST]], section F) can move this number.

Written by `pnpm ocr:calibrate`. The noise level is the mean absolute difference between a page and its 3x3 median, in grey levels, on a 1200 px thumbnail. Pages above `NOISY_ABOVE` get a median smoothing before OCR ('auto').

| Condition | Smoothing | Lowest level | Highest level |
|---|---|---|---|
| clean page | not needed | 0.00 | 0.00 |
| scan: simulated noise (fixtures) | harmless either way | 5.79 | 5.90 |
| scan: 3.5° skew (fixtures) | not needed | 0.00 | 0.00 |
| scan: blur (fixtures) | not needed | 0.00 | 0.00 |
| low contrast | not needed | 0.00 | 0.00 |
| light speckle (σ 10) | not needed | 2.98 | 3.03 |
| moderate speckle (σ 20) | harmless either way | 5.92 | 5.99 |
| heavy speckle (σ 45) | needed | 13.26 | 13.43 |

Highest level of a page that needs none: **3.03**. Lowest level of a page that needs it: **13.26**. Current NOISY_ABOVE: **4.5**. It sits between the two.

The labels come from [[docs/records/OCR-PREPROCESS-AB]]: heavy speckle is where today's clean-up lost values (80%) and smoothing recovered them (needed). Pages with no or light damage read fully without smoothing (not needed). "Harmless either way" pages read fully both ways (smoothing was applied to every page in the first A/B run and nothing got worse), so the threshold may fall on either side of them. The threshold must lie above the highest "not needed" level and below the lowest "needed" level.
