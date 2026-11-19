---
type: record
status: current
summary: "SYNTHETIC ONLY. What image clean-up before OCR is worth: before and after on made-up scans, local OCR only."
tags: [marsa/ocr, marsa/eval]
---
# OCR pre-processing: before and after (synthetic only)

> [!warning] SYNTHETIC ONLY: made-up pages and one made-up scanned shipment, read by the local OCR with no model. This does not say how real phone photos behave; run `pnpm real:eval` on real scans for that ([[docs/END-CHECKLIST]], section F).

Written by `pnpm ocr:ab`. Score = share of the printed values found in what the OCR read.

## The made-up pages, four conditions

| Clean-up | clean | noisy | tilted | blurred |
|---|---|---|---|---|
| as it arrived | 100% (65/65) | 100% (65/65) | 100% (65/65) | 100% (65/65) |
| today's clean-up | 100% (65/65) | 100% (65/65) | 100% (65/65) | 100% (65/65) |
| + flatten light, auto-denoise | 100% (65/65) | 100% (65/65) | 100% (65/65) | 100% (65/65) |

## The same pages made much harder on purpose (5 pages)

| Clean-up | tilt 8° | shadow | heavy speckle | low contrast | tilt+shadow+speckle |
|---|---|---|---|---|---|
| as it arrived | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 96% (43/45) |
| today's clean-up | 100% (45/45) | 100% (45/45) | 80% (36/45) | 100% (45/45) | 96% (43/45) |
| + flatten light, auto-denoise | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) |

## The scanned synthetic shipment (MRS-4476, 14 pages)

| Clean-up | Facts found |
|---|---|
| as it arrived | 100% (15/15) |
| today's clean-up | 100% (15/15) |
| + flatten light, auto-denoise | 100% (15/15) |
