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
| scan: simulated noise (fixtures) | needed | 6.87 | 7.03 |
| scan: 3.5° skew (fixtures) | not needed | 0.00 | 0.00 |
| scan: blur (fixtures) | not needed | 0.00 | 0.00 |
| low contrast | not needed | 0.00 | 0.00 |
| light speckle (σ 10) | not needed | 4.90 | 4.97 |
| moderate speckle (σ 20) | needed | 9.81 | 9.94 |
| heavy speckle (σ 45) | needed | 22.08 | 22.34 |

Highest level of a page that needs none: **4.97**. Lowest level of a page that needs it: **6.87**. Current NOISY_ABOVE: **6**. It sits between the two.

The labels come from [[docs/records/OCR-PREPROCESS-AB]]: moderate and heavy speckle are where the earlier clean-up lost values (69% and 76%) and smoothing recovered them (needed). Pages with no or light damage read fully without smoothing (not needed). The fixtures' simulated noise is "needed": flatten alone read 178 of 181 values (98%) on those pages and flatten after smoothing read all 181. The threshold must lie above the highest "not needed" level and below the lowest "needed" level.
